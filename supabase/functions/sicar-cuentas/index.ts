const origin = "https://joyeriamor.github.io";
const usernamePattern = /^[a-z][a-z0-9._-]{2,31}$/;
const setupPattern = /^[a-f0-9]{48}$/;
const accountIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const cors = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-region",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (data: object, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: {...cors,"Content-Type":"application/json; charset=utf-8"},
});

async function sha256(code: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,"0")).join("");
}

async function payload(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("Falta la solicitud.");
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        throw new Error("La solicitud supera el tamaño permitido.");
      }
      text += decoder.decode(value,{stream:true});
    }
    const result = JSON.parse(text + decoder.decode());
    if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("Solicitud inválida.");
    return result;
  } finally {reader.releaseLock();}
}

async function backend(path: string, init: RequestInit = {}, token = serviceKey): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("apikey", serviceKey!);
  headers.set("Authorization", "Bearer "+token);
  if (init.body) headers.set("Content-Type","application/json");
  return await fetch(url+path,{...init,headers,signal:AbortSignal.timeout(8000)});
}

Deno.serve(async request => {
  const requestOrigin = request.headers.get("Origin");
  if (requestOrigin && requestOrigin !== origin) return reply({error:"Origen no permitido."},403);
  if (request.method === "OPTIONS") return new Response(null,{status:204,headers:cors});
  if (request.method !== "POST") return reply({error:"Método no permitido."},405);
  if (!url || !serviceKey) return reply({error:"Servicio de cuentas no disponible."},503);

  let data: Record<string, unknown>;
  try {data = await payload(request);}
  catch {return reply({error:"Datos de cuenta inválidos."},400);}

  const action = data.action;
  if (action !== "bootstrap" && action !== "create" && action !== "resetPassword") return reply({error:"Acción no disponible."},400);
  const username = typeof data.username === "string" ? data.username.trim().toLowerCase() : "";
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const password = typeof data.password === "string" ? data.password : "";
  const passwordBytes = new TextEncoder().encode(password).length;
  if ((action !== "resetPassword" && (!usernamePattern.test(username) || name.length < 1 || name.length > 100))
      || password.length < 8 || passwordBytes > 72) {
    return reply({error:"Revisa el nombre, el usuario y la contraseña (mínimo 8 caracteres y máximo 72 bytes)."},400);
  }

  try {
    let actor: string | null = null;
    let digest: string | null = null;
    let role = data.role;

    if (action === "bootstrap") {
      const code = typeof data.code === "string" ? data.code.trim().toLowerCase() : "";
      if (!setupPattern.test(code)) return reply({error:"Código de instalación incorrecto o vencido."},403);
      digest = await sha256(code);
      const check = await backend("/rest/v1/rpc/sicar_codigo_activo",{
        method:"POST",body:JSON.stringify({codigo:digest}),
      });
      if (!check.ok) return reply({error:"No se pudo verificar el código de instalación."},503);
      if (await check.json() !== true) return reply({error:"Código de instalación incorrecto o vencido."},403);
      role = "admin";
    } else {
      const bearer = /^Bearer (\S+)$/i.exec(request.headers.get("Authorization") || "");
      if (!bearer) return reply({error:"Inicia sesión como administrador."},401);
      const auth = await backend("/auth/v1/user",{},bearer[1]);
      if (!auth.ok) return reply({error:"Inicia sesión como administrador."},401);
      const user = await auth.json();
      if (typeof user.id !== "string" || !accountIdPattern.test(user.id)) {
        return reply({error:"Inicia sesión como administrador."},401);
      }
      actor = user.id;
      const profile = await backend("/rest/v1/perfiles?select=id&id=eq."+encodeURIComponent(user.id)+"&activo=eq.true&rol=eq.admin",{},bearer[1]);
      if (!profile.ok) return reply({error:"No se pudo verificar el acceso administrativo."},503);
      if ((await profile.json()).length !== 1) return reply({error:"Solo administradores pueden gestionar cuentas."},403);
      if (action === "resetPassword") {
        const target = typeof data.user === "string" ? data.user : "";
        if (!accountIdPattern.test(target) || target === actor) return reply({error:"Selecciona otra cuenta activa de SICAR."},400);
        const lookup = await backend("/rest/v1/perfiles?select=usuario&id=eq."+target+"&activo=eq.true",{},bearer[1]);
        if (!lookup.ok) return reply({error:"No se pudo verificar la cuenta."},503);
        const users = await lookup.json();
        if (users.length!==1 || typeof users[0]?.usuario!=="string" || !usernamePattern.test(users[0].usuario)) {
          return reply({error:"Selecciona una cuenta activa de SICAR."},400);
        }
        const updated = await backend("/auth/v1/admin/users/"+target,{method:"PUT",body:JSON.stringify({password})});
        if (!updated.ok) return reply({error:"No se pudo restablecer la contraseña."},updated.status>=500?503:400);
        return reply({username:users[0].usuario});
      }
      if (role !== "usuario" && role !== "admin") return reply({error:"Selecciona un nivel de privilegios válido."},400);
    }

    const created = await backend("/auth/v1/admin/users",{method:"POST",body:JSON.stringify({
      email:username+"@cuentas-sicar.invalid",password,email_confirm:true,
      app_metadata:{sicar_administrada:"v1",sicar_usuario:username,sicar_nombre:name,sicar_rol:role,
        sicar_actor:actor,sicar_codigo_sha256:digest},
    })});
    if (!created.ok) {
      const error = await created.json().catch(() => ({}));
      if (error.error_code === "email_exists" || error.code === "email_exists") {
        return reply({error:"Ese usuario ya existe. Elige otro."},409);
      }
      if (error.error_code === "weak_password" || error.code === "weak_password") {
        return reply({error:"Esa contraseña no cumple la política de seguridad."},400);
      }
      return reply({error:"No se pudo completar el alta. Revisa el acceso o intenta con otro usuario."},created.status >= 500 ? 503 : 400);
    }
    return reply({username,role},201);
  } catch {
    return reply({error:"No se pudo contactar el servicio de cuentas. Inténtalo de nuevo."},503);
  }
});
