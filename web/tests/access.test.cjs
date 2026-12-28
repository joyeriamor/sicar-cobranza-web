'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function authHarness({profile={nombre:'Ana',usuario:'ana',rol:'admin',activo:true},invalid=false,offline=false,setup=false}={}){
 const nodes=new Map(),store=new Map(),handlers={},requests=[],logins=[],passwords=[];
 function node(id){if(!nodes.has(id))nodes.set(id,{hidden:true,value:'',dataset:{},textContent:'',handlers:{},addEventListener(type,fn){this.handlers[type]=fn;}});return nodes.get(id);}
 node('auth-user').value='ana';
 let authCallback,reads=0;
 const user={id:'verified-user'};
 const client={auth:{getUser:async()=>({data:{user},error:null}),onAuthStateChange:fn=>{authCallback=fn;},
  getSession:async()=>({data:{session:{access_token:'verified-token'}}}),
  signInWithPassword:async args=>{logins.push(args);return invalid?{data:{},error:{message:'Invalid login'}}:{data:{user,session:{user}},error:null};},
  updateUser:async args=>{passwords.push(args);return {data:{user},error:null};},signOut:async()=>({error:null})},
  from:()=>{reads++;return {select:()=>({eq:()=>({maybeSingle:async()=>({data:profile,error:null})})})};}};
 const context=vm.createContext({document:{getElementById:node,addEventListener(type,fn){handlers[type]=fn;}},
   window:{location:{hash:setup?'#activar':''},AmorRemote:{live:true,admin:profile?.rol==='admin',activate:async()=>true,leave(){}},
     AMOR_CONFIG:{supabaseUrl:'https://example.supabase.co',supabaseKey:'public-key'},supabase:offline?undefined:{createClient:()=>client}},
   sessionStorage:{setItem:(k,v)=>store.set(k,v)},FormData:class{constructor(form){this.values=form.values;}get(key){return this.values[key];}},
   fetch:async(url,init)=>{requests.push({url,headers:init.headers,body:JSON.parse(init.body)});return {ok:true,json:async()=>({username:'ana'})};},
   TextEncoder,setTimeout,console});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../auth.js'),'utf8'),context);
 return {node,store,client,requests,logins,passwords,create:context.window.AmorAccounts.create,
   get signIns(){return logins.length},get reads(){return reads},event:(e,s)=>authCallback(e,s),
   submit:()=>node('auth-form').handlers.submit({preventDefault(){}}),
   passwordChange:values=>{
     const feedback={},button={};
     return handlers.submit({preventDefault(){},target:{id:'change-password',values,querySelector:s=>s==='button'?button:feedback,reset(){}}}).then(()=>feedback);
   }};
}
test('Sin sesión se muestra login y se oculta aplicación',()=>{const a=authHarness();assert.equal(a.node('application').hidden,true);assert.equal(a.node('auth-screen').hidden,false);});
test('El pie de página no muestra el proveedor de datos al iniciar sesión',async()=>{
 const a=authHarness();await a.submit();
 assert.equal(a.node('session-footer').textContent,'SICAR Cobranza');
 assert.match(fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),/id="session-footer">SICAR Cobranza<\/span>/);
});
test('Un error técnico del proveedor en el acceso no se muestra al usuario',async()=>{
 const a=authHarness();a.client.auth.getUser=async()=>{throw new Error('Supabase connection error');};await a.submit();
 assert.doesNotMatch(a.node('auth-status').textContent,/supabase/i);
 assert.match(a.node('auth-status').textContent,/No se pudo completar/);
});
test('Login válido verifica usuario y perfil activo',async()=>{const a=authHarness();a.node('auth-user').value='ANA';a.node('auth-password').value='Secret-input';await a.submit();assert.equal(a.signIns,1);assert.equal(a.logins[0].email,'ana@cuentas-sicar.invalid');assert.equal(a.reads,1);assert.equal(a.node('application').hidden,false);assert.equal(a.node('session-name').textContent,'Ana');assert.equal(a.node('auth-password').value,'');assert.equal(a.store.size,0);});
test('Credenciales inválidas no abren aplicación',async()=>{const a=authHarness({invalid:true});a.node('auth-password').value='invalid';await a.submit();assert.equal(a.node('application').hidden,true);assert.equal(a.reads,0);assert.equal(a.node('auth-password').value,'');assert.match(a.node('auth-status').textContent,/No se pudo iniciar/);});
for(const profile of [null,{nombre:'Ana',rol:'admin',activo:false},{nombre:'Ana',rol:'otro',activo:true}])test('Cuenta sin permiso activo no entra: '+JSON.stringify(profile),async()=>{const a=authHarness({profile});await a.submit();assert.equal(a.node('application').hidden,true);assert.match(a.node('auth-status').textContent,/no tiene acceso/);});
test('Sin Supabase se mantiene cerrado el acceso y no se ofrece demostración',()=>{
 const a=authHarness({offline:true});
 assert.equal(a.node('application').hidden,true);
 assert.equal(a.node('auth-demo').handlers.click,undefined);
 assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'../index.html'),'utf8'),/id="auth-demo"/);
 assert.match(a.node('auth-status').textContent,/Conexión no disponible/);
});
test('Salir oculta aplicación y borra contraseña del formulario',async()=>{const a=authHarness();await a.submit();await a.node('sign-out').handlers.click();assert.equal(a.node('application').hidden,true);assert.equal(a.node('auth-password').value,'');});
test('La página normal no permite autorregistro',()=>{
 const a=authHarness();
 assert.equal(a.node('auth-code-field').hidden,true);
 assert.equal(a.node('auth-switch').hidden,true);
 assert.equal(a.requests.length,0);
});
test('Perfil sin verificar en servidor no entra',async()=>{const a=authHarness();a.client.auth.getUser=async()=>({data:{user:null},error:{message:'offline'}});await a.submit();assert.equal(a.node('application').hidden,true);assert.equal(a.reads,0);});
test('SIGNED_OUT bloquea una comprobación de acceso que está en curso',async()=>{const a=authHarness();let resolve;a.client.auth.getUser=()=>new Promise(r=>resolve=r);const task=a.submit();await tick();a.event('SIGNED_OUT',null);resolve({data:{user:{id:'verified-user'}},error:null});await task;assert.equal(a.node('application').hidden,true);});
test('Tema guarda preferencia, sincroniza selectores y rechaza valores ajenos',()=>{const data=new Map([['amor-theme','oscuro']]),controls=[{},{}],doc={documentElement:{dataset:{},style:{setProperty(){}}},querySelectorAll:()=>controls,addEventListener(){}};const context=vm.createContext({document:doc,window:{},localStorage:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}});vm.runInContext(fs.readFileSync(path.join(__dirname,'../theme.js'),'utf8'),context);assert.equal(doc.documentElement.dataset.theme,'oscuro');assert.equal(controls[0].value,'oscuro');vm.runInContext("window.AmorTheme.apply('arena')",context);assert.equal(doc.documentElement.dataset.theme,'arena');vm.runInContext("window.AmorTheme.apply('verde-inventado')",context);assert.equal(doc.documentElement.dataset.theme,'claro');});

test('El código activa al primer administrador sin correo y todavía exige iniciar sesión',async()=>{
 const a=authHarness({setup:true});
 assert.equal(a.node('auth-code-field').hidden,false);
 assert.equal(a.node('auth-password').minLength,8);
 a.node('auth-code').value='b'.repeat(48);
 a.node('auth-name').value='Ana Admin';
 a.node('auth-password').value='C0bre!82';
 await a.submit();
 assert.equal(a.requests[0].body.action,'bootstrap');
 assert.equal(a.requests[0].body.username,'ana');
 assert.equal(a.signIns,0);
 assert.equal(a.node('auth-code-field').hidden,true);
 assert.match(a.node('auth-status').textContent,/Administrador activado/);
 assert.equal(a.node('auth-password').value,'');
});
test('El alta administrativa envía el rol y un token de sesión, sin registro público',async()=>{
 const a=authHarness();await a.submit();
 await a.create({username:'operadora',name:'Operadora',password:'C0bre!82',role:'usuario'});
 assert.equal(a.requests[0].headers.Authorization,'Bearer verified-token');
 assert.equal(a.requests[0].body.role,'usuario');
 assert.equal(a.requests[0].body.action,'create');
});
test('Una cuenta cambia únicamente su contraseña tras comprobar la actual',async()=>{
 const a=authHarness();await a.submit();
 const feedback=await a.passwordChange({current:'old-pass',newPassword:'C0bre!82',confirm:'C0bre!82'});
 assert.equal(a.logins.at(-1).password,'old-pass');
 assert.equal(a.passwords[0].password,'C0bre!82');
 assert.equal(a.passwords[0].current_password,'old-pass');
 assert.match(feedback.textContent,/Contraseña actualizada/);
});
test('La sesión operativa se identifica en el menú',async()=>{
 const a=authHarness();
 await a.submit();
 assert.equal(a.node('session-sidebar').textContent,'Operación de SICAR Cobranza');
});

test('Activación rechaza una contraseña de siete caracteres antes de enviarla',async()=>{
 const a=authHarness({setup:true});
 a.node('auth-password').value='C0bre!8';
 await a.submit();
 assert.equal(a.requests.length,0);
 assert.match(a.node('auth-status').textContent,/al menos 8 caracteres/);
});
