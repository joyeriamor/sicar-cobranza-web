'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
let handler;
const nativeFetch=globalThis.fetch;
const domain='https://example.supabase.co';
const origin='https://joyeriamor.github.io';
const token='session-token';
const actor='a0000000-0000-4000-8000-000000000001';
const seed={username:'OPERADORA',name:'Operadora',password:'C0bre!82',role:'usuario'};
const json=(value,status=200)=>Response.json(value,{status});
const post=(data,bearer,source=origin)=>handler(new Request(domain+'/functions/v1/sicar-cuentas',{
 method:'POST',headers:{Origin:source,'Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+bearer}:{})},
 body:JSON.stringify(data)
}));
before(async()=>{
 globalThis.Deno={env:{get:key=>key==='SUPABASE_URL'?domain:'opaque-server-key'},serve:fn=>{handler=fn;}};
 await import(pathToFileURL(path.join(__dirname,'../../supabase/functions/sicar-cuentas/index.ts')));
});
after(()=>{globalThis.fetch=nativeFetch;delete globalThis.Deno;});

test('Origen ajeno y creación sin sesión no alcanzan Auth',async()=>{
 globalThis.fetch=async()=>assert.fail('No debe llamar a Supabase');
 assert.equal((await post({...seed,action:'create'},null,'https://otro.example')).status,403);
 assert.equal((await post({...seed,action:'create'})).status,401);
});

test('Un usuario autenticado sin rol administrador no puede dar de alta',async()=>{
 globalThis.fetch=async(url,options)=>{
  if(url.endsWith('/auth/v1/user'))return json({id:actor});
  assert.match(url,/\/rest\/v1\/perfiles/);
  assert.equal(options.headers.get('Authorization'),'Bearer '+token);
  return json([]);
 };
 assert.equal((await post({...seed,action:'create'},token)).status,403);
});

test('El administrador asigna usuario, clave y rol sin devolver contraseñas',async()=>{
 globalThis.fetch=async(url,options)=>{
  if(url.endsWith('/auth/v1/user'))return json({id:actor});
  if(url.includes('/rest/v1/perfiles'))return json([{id:actor}]);
  assert.match(url,/\/auth\/v1\/admin\/users$/);
  assert.equal(options.headers.get('Authorization'),'Bearer opaque-server-key');
  const body=JSON.parse(options.body);
  assert.equal(body.email,'operadora@cuentas-sicar.invalid');
  assert.equal(body.password,seed.password);
  assert.equal(body.email_confirm,true);
  assert.equal(body.app_metadata.sicar_actor,actor);
  assert.equal(body.app_metadata.sicar_rol,'usuario');
  return json({id:'auth-user'});
 };
 const result=await post({...seed,action:'create'},token);
 assert.equal(result.status,201);
 assert.deepEqual(await result.json(),{username:'operadora',role:'usuario'});
});

test('El arranque exige un código válido y guarda solo su huella',async()=>{
 let allowed=false,created=false;
 globalThis.fetch=async(url,options)=>{
  const body=JSON.parse(options.body);
  if(url.endsWith('/sicar_codigo_activo')){
   assert.match(body.codigo,/^[a-f0-9]{64}$/);
   return json(allowed);
  }
  created=true;
  assert.equal(body.app_metadata.sicar_rol,'admin');
  assert.equal(body.app_metadata.sicar_actor,null);
  assert.match(body.app_metadata.sicar_codigo_sha256,/^[a-f0-9]{64}$/);
  assert.ok(!options.body.includes('a'.repeat(48)));
  return json({id:'auth-user'});
 };
 const data={...seed,action:'bootstrap',code:'a'.repeat(48)};
 assert.equal((await post(data)).status,403);
 assert.equal(created,false);
 allowed=true;
 assert.equal((await post(data)).status,201);
 assert.equal(created,true);
});

test('El servicio rechaza una contraseña de siete caracteres',async()=>{
 globalThis.fetch=async()=>assert.fail('La solicitud no debe alcanzar Auth');
 const response=await post({...seed,action:'create',password:'C0bre!8'},token);
 assert.equal(response.status,400);
 assert.match((await response.json()).error,/mínimo 8 caracteres/);
});

test('Solo un administrador puede restablecer la contraseña de otra cuenta activa',async()=>{
 const target='a0000000-0000-4000-8000-000000000002';
 let allowed=false,updated=false;
 globalThis.fetch=async(url,options)=>{
  if(url.endsWith('/auth/v1/user'))return json({id:actor});
  if(url.includes('rol=eq.admin'))return json(allowed?[{id:actor}]:[]);
  if(url.includes('/rest/v1/perfiles')){
   assert.match(url,new RegExp(target));
   assert.match(url,/activo=eq.true/);
   return json([{usuario:'operadora'}]);
  }
  assert.equal(url,domain+'/auth/v1/admin/users/'+target);
  assert.equal(options.method,'PUT');
  assert.deepEqual(JSON.parse(options.body),{password:seed.password});
  updated=true;
  return json({id:target});
 };
 const data={action:'resetPassword',user:target,password:seed.password};
 assert.equal((await post(data,token)).status,403);
 assert.equal(updated,false);
 allowed=true;
 assert.equal((await post({...data,user:actor},token)).status,400);
 assert.deepEqual(await (await post(data,token)).json(),{username:'operadora'});
 assert.equal(updated,true);
});
