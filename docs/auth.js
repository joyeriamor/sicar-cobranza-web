'use strict';
(function(){
  const usernamePattern=/^[a-z][a-z0-9._-]{2,31}$/;
  const byId=id=>document.getElementById(id);
  const auth=byId('auth-screen'),app=byId('application'),status=byId('auth-status'),form=byId('auth-form'),submit=byId('auth-submit');
  let client=null,sequence=0,sessionUser=null,changingPassword=false;
  let mode=window.location?.hash==='#activar'?'setup':'login';
  const userMessage=(message,fallback='No se pudo completar la operación. Intenta de nuevo.')=>!message||/supabase/i.test(message)?fallback:message;

  function setStatus(message,error=false){
    status.textContent=error?userMessage(message):message;
    status.dataset.error=String(error);
  }

  function showLogin(){
    const setup=mode==='setup',password=byId('auth-password');
    app.hidden=true;
    auth.hidden=false;
    password.value='';
    password.autocomplete=setup?'new-password':'current-password';
    password.minLength=setup?8:1;
    byId('auth-title').textContent=setup?'Activa el primer administrador':'Bienvenido a SICAR Cobranza';
    byId('auth-help').textContent=setup
      ?'Elige tu usuario y una contraseña de al menos 8 caracteres. Usa el código de activación de un solo uso.'
      :'Ingresa con el usuario y la contraseña que te asignó tu administrador.';
    byId('auth-name-field').hidden=!setup;
    byId('auth-code-field').hidden=!setup;
    byId('auth-name').required=setup;
    byId('auth-code').required=setup;
    if(!setup)byId('auth-code').value='';
    byId('auth-switch').hidden=!setup;
    submit.textContent=setup?'Activar administrador':'Iniciar sesión';
  }

  function enter(name,role){
    auth.hidden=true;
    app.hidden=false;
    byId('session-name').textContent=name;
    byId('session-role').textContent=role==='admin'?'Administrador':'Usuario';
    byId('session-avatar').textContent=name.trim().slice(0,2).toUpperCase();
    byId('session-sidebar').textContent='Operación de SICAR Cobranza';
    byId('session-footer').textContent='SICAR Cobranza';
    if(typeof requireWorkspace==='function')requireWorkspace(role);
  }

  async function authorize(session){
    const request=++sequence;
    if(!session?.user){
      sessionUser=null;
      window.AmorRemote?.leave();
      showLogin();
      return;
    }
    if(sessionUser?.id!==session.user.id){
      setStatus('Verificando tu acceso…');
      app.hidden=true;
      auth.hidden=false;
      if(sessionUser)window.AmorRemote?.leave();
    }
    try{
      const {data:{user},error:userError}=await client.auth.getUser();
      if(request!==sequence)return;
      if(userError||!user)throw new Error('No se pudo verificar la sesión. Inicia sesión de nuevo.');
      const {data:profile,error}=await client.from('perfiles').select('nombre,usuario,rol,activo').eq('id',user.id).maybeSingle();
      if(request!==sequence)return;
      if(error)throw new Error('No se pudo consultar tu acceso. Intenta de nuevo.');
      if(!profile?.activo||!['admin','usuario'].includes(profile.rol))throw new Error('Tu cuenta no tiene acceso habilitado.');
      if(!window.AmorRemote)throw new Error('No se cargó la conexión de operación. Recarga la página.');
      if(!await window.AmorRemote.activate(client,profile.rol,()=>request===sequence))return;
      if(request!==sequence)return;
      sessionUser={id:user.id,username:profile.usuario};
      enter(profile.nombre,profile.rol);
      setStatus('');
    }catch(error){
      if(request!==sequence)return;
      sessionUser=null;
      window.AmorRemote?.leave();
      showLogin();
      setStatus(error.message,true);
    }
  }

  function usernameOf(value){
    const username=String(value??'').trim().toLowerCase();
    if(!usernamePattern.test(username))throw new Error('Escribe un usuario válido, de 3 a 32 caracteres.');
    return username;
  }
  const internalEmail=username=>username+'@cuentas-sicar.invalid';

  function validatePassword(password){
    if(password.length<8||new TextEncoder().encode(password).length>72){
      throw new Error('La contraseña nueva debe tener al menos 8 caracteres y hasta 72 bytes.');
    }
  }

  async function provision(data,accessToken){
    const config=window.AMOR_CONFIG;
    const headers={apikey:config.supabaseKey,'Content-Type':'application/json'};
    if(accessToken)headers.Authorization='Bearer '+accessToken;
    let response;
    try{
      response=await fetch(config.supabaseUrl+'/functions/v1/sicar-cuentas',{
        method:'POST',headers,body:JSON.stringify(data),cache:'no-store'
      });
    }catch{throw new Error('No se pudo conectar al servicio de cuentas. Intenta de nuevo.');}
    const result=await response.json().catch(()=>null);
    if(!response.ok||!result?.username)throw new Error(userMessage(result?.error,'No se pudo completar la operación de la cuenta.'));
    return result;
  }

  async function create(data){
    if(!sessionUser||!window.AmorRemote?.admin)throw new Error('Inicia sesión como administrador.');
    const username=usernameOf(data.username);
    validatePassword(data.password);
    const {data:current}=await client.auth.getSession();
    if(!current?.session?.access_token)throw new Error('Inicia sesión de nuevo para crear cuentas.');
    return provision({action:'create',username,name:data.name,password:data.password,role:data.role},current.session.access_token);
  }
  async function resetPassword(data){
    if(!sessionUser||!window.AmorRemote?.admin)throw new Error('Inicia sesión como administrador.');
    validatePassword(data.password);
    const {data:current}=await client.auth.getSession();
    if(!current?.session?.access_token)throw new Error('Inicia sesión de nuevo para restablecer la contraseña.');
    return provision({action:'resetPassword',user:data.user,password:data.password},current.session.access_token);
  }

  function finishSetup(){
    mode='login';
    if(window.location?.hash==='#activar'&&window.history){
      window.history.replaceState(null,'',window.location.pathname+window.location.search);
    }
    showLogin();
  }

  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(!client){setStatus('No se pudo cargar la conexión. Revisa internet y recarga la página.',true);return;}
    submit.disabled=true;
    setStatus(mode==='setup'?'Activando administrador…':'Comprobando tus datos…');
    try{
      const username=usernameOf(byId('auth-user').value);
      const password=byId('auth-password').value;
      if(mode==='setup'){
        validatePassword(password);
        await provision({action:'bootstrap',username,name:byId('auth-name').value.trim(),password,code:byId('auth-code').value.trim()});
        finishSetup();
        byId('auth-user').value=username;
        setStatus('Administrador activado. Ahora inicia sesión con tu usuario y contraseña.');
      }else{
        const {data,error}=await client.auth.signInWithPassword({email:internalEmail(username),password});
        byId('auth-password').value='';
        if(error)throw new Error('No se pudo iniciar sesión. Revisa tu usuario y contraseña.');
        await authorize(data.session);
      }
    }catch(error){setStatus(error.message,true);}
    finally{submit.disabled=false;}
  });

  byId('auth-switch').addEventListener('click',()=>{finishSetup();setStatus('');});
  byId('sign-out').addEventListener('click',async()=>{
    ++sequence;
    sessionUser=null;
    window.AmorRemote?.leave();
    showLogin();
    setStatus('');
    if(client){
      const {error}=await client.auth.signOut({scope:'local'});
      if(error)setStatus('No se pudo cerrar la sesión guardada. Intenta de nuevo.',true);
    }
  });

  document.addEventListener('submit',async event=>{
    if(event.target.id!=='change-password')return;
    event.preventDefault();
    if(changingPassword)return;
    const passwordForm=event.target;
    const feedback=passwordForm.querySelector('[role="status"]');
    const button=passwordForm.querySelector('button');
    const values=new FormData(passwordForm);
    const oldPassword=String(values.get('current')||'');
    const newPassword=String(values.get('newPassword')||'');
    const currentUser=sessionUser;
    const request=sequence;
    try{
      if(!currentUser?.username||!window.AmorRemote?.live)throw new Error('Inicia sesión para cambiar tu contraseña.');
      validatePassword(newPassword);
      if(newPassword!==values.get('confirm'))throw new Error('Las contraseñas nuevas no coinciden.');
      if(newPassword===oldPassword)throw new Error('Elige una contraseña distinta de la actual.');
      changingPassword=true;
      button.disabled=true;
      feedback.textContent='Verificando la contraseña actual…';
      const checked=await client.auth.signInWithPassword({email:internalEmail(currentUser.username),password:oldPassword});
      if(checked.error||checked.data?.user?.id!==currentUser.id)throw new Error('La contraseña actual no es correcta.');
      if(request!==sequence)throw new Error('La sesión cambió. Vuelve a iniciar sesión.');
      const {error}=await client.auth.updateUser({password:newPassword,current_password:oldPassword});
      if(error)throw new Error('No se pudo cambiar la contraseña. Inicia sesión de nuevo y vuelve a intentarlo.');
      passwordForm.reset();
      feedback.textContent='Contraseña actualizada.';
    }catch(error){feedback.textContent=userMessage(error.message);}
    finally{changingPassword=false;button.disabled=false;}
  });

  window.AmorAccounts={create,resetPassword,get userId(){return sessionUser?.id;}};
  async function initialize(){
    showLogin();
    const config=window.AMOR_CONFIG;
    if(!window.supabase?.createClient||!config?.supabaseKey){
      setStatus('Conexión no disponible. Recarga la página para volver a intentarlo.',true);
      return;
    }
    client=window.supabase.createClient(config.supabaseUrl,config.supabaseKey,{
      auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,storage:sessionStorage,storageKey:'amor-sicar-auth'}
    });
    client.auth.onAuthStateChange((event,session)=>{
      if(event==='SIGNED_OUT'){++sequence;sessionUser=null;window.AmorRemote?.leave();showLogin();}
      else if(['SIGNED_IN','TOKEN_REFRESHED','INITIAL_SESSION'].includes(event)&&!changingPassword)setTimeout(()=>authorize(session),0);
    });
  }
  initialize().catch(()=>setStatus('No se pudo iniciar la conexión. Recarga la página para volver a intentarlo.',true));
})();
