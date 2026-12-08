'use strict';
(function(){
 let client=null,mode='login',sequence=0,sessionUser=null;
 const auth=document.getElementById('auth-screen'),app=document.getElementById('application');
 const status=document.getElementById('auth-status'),form=document.getElementById('auth-form'),submit=document.getElementById('auth-submit');
 const setStatus=(message,error=false)=>{status.textContent=message;status.dataset.error=String(error);};
 function showLogin(){
  const registering=mode==='register',password=document.getElementById('auth-password');
  app.hidden=true;
  auth.hidden=false;
  password.value='';
  password.autocomplete=registering?'new-password':'current-password';
  password.minLength=registering?12:1;
  document.getElementById('auth-title').textContent=registering?'Crea tu cuenta de SICAR Cobranza':'Bienvenido a AMOR';
  document.getElementById('auth-help').textContent=registering
   ?'Usa una contraseña de al menos 12 caracteres. Confirma el correo para que puedan habilitar tu acceso.'
   :'Ingresa con tu cuenta para continuar.';
  submit.textContent=registering?'Crear cuenta':'Iniciar sesión';
  document.getElementById('auth-switch').textContent=registering?'Ya tengo cuenta':'Crear mi cuenta';
 }
 function enter(name,role,demo){
  auth.hidden=true;app.hidden=false;document.getElementById('session-name').textContent=name;document.getElementById('session-role').textContent=demo?'Vista de prueba':role==='admin'?'Administrador':'Usuario';
  document.getElementById('session-avatar').textContent=name.trim().slice(0,2).toUpperCase();
  document.getElementById('session-banner').textContent=demo?'Vista de prueba · Los movimientos se guardan solo en este navegador.':'Operación en Supabase · Los movimientos confirmados están disponibles en otros dispositivos.';
  document.getElementById('session-sidebar').textContent=demo?'Entorno de demostración':'Operación de SICAR Cobranza';
  document.getElementById('session-footer').textContent=demo?'Datos de ejemplo':'SICAR Cobranza · Supabase';
 }
 async function authorize(session){
  const request=++sequence;if(!session?.user){sessionUser=null;window.AmorRemote?.leave();showLogin();return;}
  setStatus('Verificando tu acceso…');app.hidden=true;auth.hidden=false;
  try{
   const {data:{user},error:userError}=await client.auth.getUser();
   if(request!==sequence)return;
   if(userError||!user)throw new Error('No se pudo verificar la sesión. Inicia sesión de nuevo.');
   const {data:profile,error}=await client.from('perfiles').select('nombre,rol,activo').eq('id',user.id).maybeSingle();
   if(request!==sequence)return;
   if(error)throw new Error('No se pudo consultar tu acceso. Intenta de nuevo.');
   if(!profile?.activo||!['admin','usuario'].includes(profile.rol))throw new Error('Tu cuenta aún no tiene acceso habilitado. Solicita al administrador la activación.');
   if(window.AmorRemote && !await window.AmorRemote.activate(client,profile.rol,()=>request===sequence))return;
   if(request!==sequence)return;
   sessionUser=user;enter(profile.nombre,profile.rol,false);setStatus('');
  }catch(e){if(request===sequence){sessionUser=null;window.AmorRemote?.leave();showLogin();setStatus(e.message,true);}}
 }
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(!client){setStatus('No se pudo cargar la conexión. Revisa tu conexión a internet y recarga.',true);return;}
  submit.disabled=true;setStatus(mode==='register'?'Creando tu cuenta…':'Comprobando tus datos…');
  try{
   const email=document.getElementById('auth-email').value.trim(),password=document.getElementById('auth-password').value;
   if(mode==='register'){
    const {data,error}=await client.auth.signUp({email,password});
    if(error)throw new Error('No se pudo crear la cuenta. Verifica el correo y usa una contraseña de al menos 12 caracteres.');
    document.getElementById('auth-password').value='';
    if(data.session)await authorize(data.session);
    else setStatus('Cuenta solicitada. Revisa tu correo para confirmarla; el administrador deberá habilitar tu acceso.');
   }else{
    const {data,error}=await client.auth.signInWithPassword({email,password});
    document.getElementById('auth-password').value='';
    if(error)throw new Error('No se pudo iniciar sesión. Revisa tu correo y contraseña.');
    await authorize(data.session);
   }
  }catch(e){setStatus(e.message,true);}finally{submit.disabled=false;}
 });
 document.getElementById('auth-switch').addEventListener('click',()=>{mode=mode==='login'?'register':'login';setStatus('');showLogin();});
 document.getElementById('auth-demo').addEventListener('click',()=>{++sequence;sessionUser=null;window.AmorRemote?.leave();enter('Demostración','demo',true);});
 document.getElementById('sign-out').addEventListener('click',async()=>{
  ++sequence;sessionUser=null;window.AmorRemote?.leave();showLogin();setStatus('');
  if(client){const {error}=await client.auth.signOut({scope:'local'});if(error)setStatus('No se pudo cerrar la sesión guardada. Comprueba la conexión e inténtalo de nuevo.',true);}
 });
 // Optional SDK: demo/theme remain usable if the CDN is unavailable.
 async function initialize(){
  showLogin();const config=window.AMOR_CONFIG;
  if(!window.supabase?.createClient||!config?.supabaseKey){setStatus('Conexión no disponible. Puedes revisar la vista de prueba.',true);return;}
  client=window.supabase.createClient(config.supabaseUrl,config.supabaseKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storage:sessionStorage,storageKey:'amor-sicar-auth'}});
  client.auth.onAuthStateChange((event,session)=>{
   if(event==='SIGNED_OUT'){++sequence;sessionUser=null;window.AmorRemote?.leave();showLogin();}
   else if(['SIGNED_IN','TOKEN_REFRESHED','INITIAL_SESSION'].includes(event))setTimeout(()=>authorize(session),0);
  });
 }
 initialize().catch(()=>setStatus('No se pudo iniciar la conexión. Puedes revisar la vista de prueba.',true));
})();
