'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function authHarness({profile={nombre:'Ana',rol:'admin',activo:true},invalid=false,offline=false}={}){
 const nodes=new Map(),store=new Map();
 function node(id){if(!nodes.has(id))nodes.set(id,{hidden:true,value:'',dataset:{},textContent:'',handlers:{},addEventListener(type,fn){this.handlers[type]=fn;}});return nodes.get(id);}
 let authCallback,signIns=0,reads=0;
 const client={auth:{getUser:async()=>({data:{user:{id:'verified-user'}},error:null}),onAuthStateChange:fn=>{authCallback=fn;},signInWithPassword:async()=>{signIns++;return invalid?{data:{},error:{message:'Invalid login'}}:{data:{session:{user:{id:'verified-user'}}},error:null};},signUp:async()=>({data:{session:null},error:null}),signOut:async()=>({error:null})},from:()=>{reads++;return {select:()=>({eq:()=>({maybeSingle:async()=>({data:profile,error:null})})})};}};
 const context=vm.createContext({document:{getElementById:node},window:{AMOR_CONFIG:{supabaseUrl:'https://example.supabase.co',supabaseKey:'public-key'},supabase:offline?undefined:{createClient:()=>client}},sessionStorage:{setItem:(k,v)=>store.set(k,v)},setTimeout,console});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../auth.js'),'utf8'),context);
 return {node,store,client,get signIns(){return signIns},get reads(){return reads},event:(e,s)=>authCallback(e,s),submit:()=>node('auth-form').handlers.submit({preventDefault(){}})};
}
test('Sin sesión se muestra login y se oculta aplicación',()=>{const a=authHarness();assert.equal(a.node('application').hidden,true);assert.equal(a.node('auth-screen').hidden,false);});
test('Login válido verifica usuario y perfil activo',async()=>{const a=authHarness();a.node('auth-email').value='ana@example.com';a.node('auth-password').value='Secret-input';await a.submit();assert.equal(a.signIns,1);assert.equal(a.reads,1);assert.equal(a.node('application').hidden,false);assert.equal(a.node('session-name').textContent,'Ana');assert.equal(a.node('auth-password').value,'');assert.equal(a.store.size,0);});
test('Credenciales inválidas no abren aplicación',async()=>{const a=authHarness({invalid:true});a.node('auth-password').value='invalid';await a.submit();assert.equal(a.node('application').hidden,true);assert.equal(a.reads,0);assert.equal(a.node('auth-password').value,'');assert.match(a.node('auth-status').textContent,/No se pudo iniciar/);});
for(const profile of [null,{nombre:'Ana',rol:'admin',activo:false},{nombre:'Ana',rol:'otro',activo:true}])test('Cuenta sin permiso activo no entra: '+JSON.stringify(profile),async()=>{const a=authHarness({profile});await a.submit();assert.equal(a.node('application').hidden,true);assert.match(a.node('auth-status').textContent,/no tiene acceso/);});
test('Demo disponible sin SDK, sin consultas a datos reales',()=>{const a=authHarness({offline:true});a.node('auth-demo').handlers.click();assert.equal(a.node('application').hidden,false);assert.equal(a.reads,0);assert.match(a.node('session-banner').textContent,/Vista de prueba/);});
test('Salir oculta aplicación y borra contraseña del formulario',async()=>{const a=authHarness();await a.submit();await a.node('sign-out').handlers.click();assert.equal(a.node('application').hidden,true);assert.equal(a.node('auth-password').value,'');});
test('Registro no concede rol ni acceso automático',async()=>{const a=authHarness();a.node('auth-switch').handlers.click();a.node('auth-password').value='test-only-12345';await a.submit();assert.equal(a.node('application').hidden,true);assert.match(a.node('auth-status').textContent,/administrador deberá habilitar/);assert.equal(a.node('auth-password').value,'');});
test('Perfil sin verificar en servidor no entra',async()=>{const a=authHarness();a.client.auth.getUser=async()=>({data:{user:null},error:{message:'offline'}});await a.submit();assert.equal(a.node('application').hidden,true);assert.equal(a.reads,0);});
test('SIGNED_OUT bloquea una comprobación de acceso que está en curso',async()=>{const a=authHarness();let resolve;a.client.auth.getUser=()=>new Promise(r=>resolve=r);const task=a.submit();await tick();a.event('SIGNED_OUT',null);resolve({data:{user:{id:'verified-user'}},error:null});await task;assert.equal(a.node('application').hidden,true);});
test('Tema guarda preferencia, sincroniza selectores y rechaza valores ajenos',()=>{const data=new Map([['amor-theme','oscuro']]),controls=[{},{}],doc={documentElement:{dataset:{},style:{setProperty(){}}},querySelectorAll:()=>controls,addEventListener(){}};const context=vm.createContext({document:doc,window:{},localStorage:{getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}});vm.runInContext(fs.readFileSync(path.join(__dirname,'../theme.js'),'utf8'),context);assert.equal(doc.documentElement.dataset.theme,'oscuro');assert.equal(controls[0].value,'oscuro');vm.runInContext("window.AmorTheme.apply('arena')",context);assert.equal(doc.documentElement.dataset.theme,'arena');vm.runInContext("window.AmorTheme.apply('verde-inventado')",context);assert.equal(doc.documentElement.dataset.theme,'claro');});

test('El registro explica la confirmación de correo y la activación del acceso',()=>{
 const a=authHarness();
 a.node('auth-switch').handlers.click();
 assert.equal(a.node('auth-password').minLength,12);
 assert.match(a.node('auth-title').textContent,/SICAR Cobranza/);
 assert.match(a.node('auth-help').textContent,/Confirma el correo/);
 a.node('auth-switch').handlers.click();
 assert.equal(a.node('auth-password').minLength,1);
 assert.doesNotMatch(a.node('auth-help').textContent,/Confirma el correo/);
});
test('La sesión operativa se distingue de la demostración en el menú',async()=>{
 const a=authHarness();
 await a.submit();
 assert.equal(a.node('session-sidebar').textContent,'Operación de SICAR Cobranza');
 a.node('auth-demo').handlers.click();
 assert.equal(a.node('session-sidebar').textContent,'Entorno de demostración');
});
