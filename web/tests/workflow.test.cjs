'use strict';
// Integration tests of actual application scripts, using an in-memory DOM adapter.
// These tests do not replace a real browser visual/accessibility test.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function start(storage=new Map()){
 const nodes=new Map(),handlers={},timers=[];
 const node=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',textContent:'',innerHTML:'',style:{},dataset:{},classList:{toggle(){},remove(){}},addEventListener(){},querySelector:s=>node(s==='form'?'work-form':s),reset(){},focus(){},showModal(){this.open=true},close(){this.open=false}});return nodes.get(id)};
 const document={getElementById:node,addEventListener(type,fn){(handlers[type]??=[]).push(fn)},querySelector:node,querySelectorAll(){return []},body:{classList:{remove(){},toggle(){}},insertAdjacentHTML(){},append(){}}};
 const context=vm.createContext({document,localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},location:{hash:''},window:{addEventListener(){},scrollTo(){}},setTimeout:fn=>{timers.push(fn);return timers.length},clearTimeout(){},console,Intl,Date,crypto:{randomUUID:()=>String(Math.random())},confirm:()=>true});
 for(const file of ['business-rules.js','workflow.js','management.js','operations.js','reports.js','app.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context,{filename:file});
 return {run:s=>vm.runInContext(s,context),node,storage,handlers};
}
function capture(a,sale,type,payment,applied='1200'){
 a.run(`activeSale=sales.find(s=>s.id===${sale}); activeOperation=operationFor(activeSale);`);
 for(const [id,value] of Object.entries({'op-type':type,'op-note':'0','op-applied':applied,'op-exchange':'0','op-consigna':'0','op-special':'0','op-payment':payment,'op-method':'Efectivo','op-notes':'Prueba'}))a.node(id).value=value;
 a.run('submitOperation({preventDefault(){}})');
}
test('Una cancelación conserva la venta existente, deja saldo cero y bloquea el cobro',()=>{
 const a=start();
 a.run("commitCommand('sale.create',{group:1,folio:'31646',name:'Cliente de prueba',date:'2026-11-05',amount:10400});");
 const id=a.run('sales.at(-1).id');
 a.run("commitCommand('sale.import',{group:1,folio:'31646',name:'Cliente de prueba',date:'2026-11-05',amount:10400,cancellation:{date:'2026-11-06',amount:-10400}});");
 assert.equal(a.run("sales.filter(s=>s.folio==='31646').length"),1);
 assert.equal(a.run('sales.at(-1).id'),id);
 assert.equal(a.run('balance(sales.at(-1))'),0);
 assert.match(a.run('rows([sales.at(-1)])'),/pill cancelled[^>]*>Cancelado/);
 assert.doesNotMatch(a.run('rows([sales.at(-1)])'),/data-pay/);
 capture(a,id,'Especial','500','10400');
 assert.match(a.node('op-error').textContent,/cancelado/);
 assert.equal(a.run('ledger.payments.length'),0);
});
test('Application renders all sections without runtime errors',()=>{
 const a=start();for(const section of ['resumen','rutas','grupos','nuevaVenta','movimientos','ventas','cobranza','abonos','comisiones','bonos','arqueos','reportes','auditoria','configuracion']){a.run(`page='${section}';render()`);assert.ok(a.node('main').innerHTML.length>100,section);}
});
test('La botonera sigue el orden del escritorio y sus permisos',()=>{
 const a=start();
 const labels=()=>Array.from(a.node('nav').innerHTML.matchAll(/>([^<>]+)<\/(?:a|button)>/g),m=>m[1]);
 a.run("window.AmorRemote={live:true,admin:false};render()");
 assert.deepEqual(labels(),['Importar Excel','Cobros','Cierres','Cerrar corte','Seleccionar']);
 assert.match(a.node('main').innerHTML,/Búsqueda de clientes/);
 a.run("setWorkspace('demo-advisor',2)");
 assert.deepEqual(labels(),['Importar Excel','Operaciones','Bonos','Cobros','Cierres','Cerrar corte','Seleccionar']);
 a.run("window.AmorRemote.admin=true;render()");
 assert.equal(labels().at(-1),'Admin');
});

test('Cobros y Cierres son consultas, y Cerrar corte usa el grupo activo',()=>{
 const a=start();
 a.run("setWorkspace('demo-advisor',3); page='cobros';render()");
 assert.match(a.node('main').innerHTML,/Consulta de cobros/);
 a.run("page='cierres';render()");
 assert.match(a.node('main').innerHTML,/Consulta de cierres/);
 assert.doesNotMatch(a.node('main').innerHTML,/data-command="group.close"/);
 a.run("cutGroup=2;page='cerrar-corte';render()");
 assert.match(a.node('main').innerHTML,/data-command="group.close"/);
 assert.match(a.node('main').innerHTML,/name="group" value="3"/);
});
test('Partial Especial, reload, settlement, commission, no duplicate',()=>{
 const a=start();capture(a,1,'Especial','500');assert.equal(a.run('ledger.payments.length'),1);assert.equal(a.run('ledger.commissions.length'),0);assert.equal(a.run('balance(sales[0])'),700);
 const b=start(a.storage);capture(b,1,'Especial','700');assert.equal(b.run('ledger.payments.length'),2);assert.equal(b.run('paid(sales[0])'),1200);assert.equal(b.run('balance(sales[0])'),0);assert.equal(b.run('ledger.commissions.length'),1);assert.equal(b.run('ledger.commissions[0].amount'),120);
 capture(b,1,'Especial','0');assert.equal(b.run('ledger.payments.length'),2);assert.equal(b.run('ledger.commissions.length'),1);assert.match(b.node('op-error').textContent,/positivo/);
});
test('Consigna partial payments upsert same commission',()=>{
 const a=start();capture(a,1,'Consigna','100');capture(a,1,'Consigna','200');assert.equal(a.run('ledger.commissions.length'),1);assert.equal(a.run('ledger.payments.length'),2);assert.equal(a.run('ledger.operations.length'),1);assert.equal(a.run('paid(sales[0])'),300);
});
test('Abono exacto and commissions survive reload; stale tabs cannot overwrite',()=>{
 const storage=new Map(),a=start(storage),b=start(storage);capture(a,1,'Especial','500');capture(b,2,'Especial','300');assert.match(b.node('op-error').textContent,/otra pestaña/);const fresh=start(storage);assert.equal(fresh.run('ledger.payments.length'),1);assert.equal(fresh.run('paid(sales[0])'),500);
});
test('Corrupt local state is not overwritten',()=>{const storage=new Map([['amor-operaciones-v2','broken']]),a=start(storage);capture(a,1,'Especial','500');assert.equal(storage.get('amor-operaciones-v2'),'broken');assert.match(a.node('op-error').textContent,/sobrescribir/);});
test('Storage failure leaves in-memory ledger unchanged',()=>{const a=start();a.run("localStorage.setItem=()=>{throw new Error('Sin espacio')} ");capture(a,1,'Especial','500');assert.equal(a.run('ledger.operations.length'),0);assert.equal(a.run('ledger.payments.length'),0);assert.match(a.node('op-error').textContent,/Sin espacio/);});
test('Regalo confirma sin escribir registro financiero, como el original',()=>{const a=start();capture(a,1,'Regalo','');assert.equal(a.run('ledger.operations.length'),0);assert.equal(a.run('ledger.payments.length'),0);assert.equal(a.run('ledger.commissions.length'),0);});
test('Contado no ingresa en historial de abonos ni genera comisión',()=>{const a=start();capture(a,1,'Contado','', '1200');assert.equal(a.run('ledger.operations.length'),1);assert.equal(a.run('ledger.payments.length'),0);assert.equal(a.run('ledger.commissions.length'),0);});
test('Doble envío del formulario no duplica el cobro',()=>{const a=start();capture(a,1,'Especial','500');a.run('submitOperation({preventDefault(){}})');assert.equal(a.run('ledger.payments.length'),1);assert.match(a.node('op-error').textContent,/ya cambió/);});
test('Cierre bloquea cobros existentes y nuevos en el grupo real',()=>{const a=start();capture(a,1,'Especial','500');a.run("commitCommand('group.close',{group:1,cash:500,deposit:0})");capture(a,1,'Especial','700');assert.match(a.node('op-error').textContent,/cerrado/);assert.equal(a.run('ledger.payments.length'),1);assert.equal(a.run('ledger.closings.length'),1);});
test('Alta de grupo, venta y auxiliares persiste al recargar y renderiza',()=>{const a=start();a.run("commitCommand('group.create',{name:'Ruta Nueva',advisor:'demo-advisor'})");a.run("commitCommand('sale.create',{group:11,name:'Cliente Nuevo',folio:'NUEVO',date:'2026-12-08',amount:1000})");a.run("commitCommand('enrollment.create',{group:11,name:'Cliente Nuevo',amount:100})");const b=start(a.storage);assert.equal(b.run('routeNames[10]'),'Ruta Nueva');assert.equal(b.run('sales.at(-1).name'),'Cliente Nuevo');assert.equal(b.run('AmorWorkflow.summary(ledger,11).total'),100);b.run("cutGroup=11;page='arqueos';render()");assert.match(b.node('main').innerHTML,/Ruta Nueva/);});

test('El alta de grupo solo presenta nombre y asesor',()=>{
 const a=start();
 a.run("page='grupos';render()");
 assert.match(a.node('main').innerHTML,/Nombre del grupo/);
 assert.match(a.node('main').innerHTML,/name="advisor"/);
 assert.doesNotMatch(a.node('main').innerHTML,/Comisión especial|name="special"/);
 a.run("commitCommand('group.create',{name:'Grupo nuevo',advisor:'demo-advisor'})");
 assert.equal(a.run('ledger.groups.at(-1).special'),false);
});

test('El inicio del operador pide asesor y solo ofrece sus grupos abiertos',()=>{
 const a=start();
 a.run(`window.AmorRemote={live:true,admin:false};
  ledger.advisors.push({id:'otro',name:'Otro asesor'});
  ledger.groups[1].advisor='otro';ledger.groups[0].open=false;
  page='grupos';render();requireWorkspace('usuario');`);
 assert.equal(a.node('work-dialog').open,true);
 assert.match(a.node('work-form').innerHTML,/Con qué asesor/);
 assert.doesNotMatch(a.node('main').innerHTML,/Nuevo asesor|Nuevo grupo|Usar grupo/);
 a.run("renderWorkspaceStep(document.getElementById('work-form'),'group','demo-advisor')");
 assert.match(a.node('work-form').innerHTML,/Cosoleacaque/);
 assert.match(a.node('work-form').innerHTML,/Usar grupo|Agregar grupo|Entrar sin grupo/);
 assert.doesNotMatch(a.node('work-form').innerHTML,/Coatzacoalcos|Minatitlán/);
 assert.throws(()=>a.run("setWorkspace('demo-advisor',2)"),/ya pertenece a Otro asesor/);
 assert.throws(()=>a.run("setWorkspace('demo-advisor',1)"),/ya no está disponible/);
 a.run("setWorkspace('demo-advisor',3);page='nuevaVenta';render()");
 assert.equal(a.node('work-dialog').open,false);
 assert.match(a.node('work-context').innerHTML,/Cosoleacaque/);
 assert.match(a.node('main').innerHTML,/name="group" value="3"/);
});

test('Entrar sin grupo conserva el asesor y permite consultar cortes',()=>{
 const a=start();
 a.run("window.AmorRemote={live:true,admin:false};requireWorkspace('usuario');setWorkspace('demo-advisor');");
 assert.equal(a.run('activeGroupId'),null);
 assert.equal(a.run('workAdvisorId'),'demo-advisor');
 assert.match(a.node('work-context').innerHTML,/Asesor de demostración.*Sin grupo activo/);
 a.run("requireWorkspace('usuario');page='arqueos';render()");
 assert.equal(a.node('work-dialog').open,false);
 assert.match(a.node('main').innerHTML,/Exportar corte/);
 assert.doesNotMatch(a.node('main').innerHTML,/Cerrar corte/);
 assert.equal(a.run('canWriteInGroup(1)'),false);
 a.run("resetWorkspace();requireWorkspace('usuario');");
 assert.equal(a.node('work-dialog').open,true);
});
