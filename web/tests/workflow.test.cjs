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
 for(const file of ['business-rules.js','workflow.js','management.js','operations.js','import.js','reports.js','cut-export.js','commissions.js','admin.js','pending.js','app.js'])vm.runInContext(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),context,{filename:file});
 return {run:s=>vm.runInContext(s,context),node,storage,handlers};
}
function capture(a,sale,type,payment,applied='1200',folio='NC-004'){
 a.run(`activeSale=sales.find(s=>s.id===${sale}); activeOperation=operationFor(activeSale);`);
 for(const [id,value] of Object.entries({'op-type':type,'op-note':'0','op-credit-folio':folio,'op-applied':applied,'op-exchange':'0','op-consigna':'0','op-special':'0','op-payment':payment,'op-method':'Efectivo','op-notes':'Prueba'}))a.node(id).value=value;
 return a.run('submitOperation({preventDefault(){}})');
}
test('La cobranza en producción no muestra la marca del proveedor en indicadores ni captura',()=>{
 const a=start();a.node('op-sale').value='1';
 a.run("window.AmorRemote={live:true,admin:true};loadOperation();");
 assert.doesNotMatch(a.run('stats()'),/supabase/i);
 assert.equal(a.node('op-context').textContent,'');
 assert.equal(a.node('op-context').hidden,true);
});
test('Autoajuste actualiza nota y abono del formulario y guarda el importe real',()=>{
 const a=start();
 a.run("activeSale=sales[0];activeSale.amount=5000;activeOperation=undefined;");
 for(const [id,value] of Object.entries({'op-type':'Consigna','op-note':'4100','op-payment':'1000','op-credit-folio':'NC-004','op-method':'Efectivo'}))a.node(id).value=value;
 a.run('previewOperation()');
 assert.match(a.node('op-result').innerHTML,/Nota de crédito ajustada/);
 a.run('applyOperationAutoAdjustment()');
 assert.equal(a.node('op-note').value,'4000');assert.equal(a.node('op-payment').value,'650');
 assert.equal(a.run('operationInput().pago'),'1000');
 a.run('submitOperation({preventDefault(){}})');
 assert.equal(a.run('ledger.operations[0].nota'),4000);
 assert.equal(a.run('ledger.operations[0].pagoCliente'),650);
 assert.equal(a.run('ledger.payments[0].amount'),650);
 assert.equal(a.run('ledger.commissions[0].amount'),150);
});
test('Autoajuste de nota cero conserva la base hasta que se modifica el pago visible',()=>{
 const a=start();
 a.run("activeSale=sales[0];activeSale.amount=990;activeOperation=undefined;");
 for(const [id,value] of Object.entries({'op-type':'Consigna','op-note':'0','op-payment':'1000','op-credit-folio':'NC-004','op-method':'Efectivo'}))a.node(id).value=value;
 a.run('applyOperationAutoAdjustment()');
 assert.equal(a.node('op-payment').value,'650');
 assert.equal(a.run('AmorRules.calcular(operationInput()).montoNeto'),1000);
 a.node('op-payment').value='400';
 assert.equal(a.run('AmorRules.calcular(operationInput()).montoNeto'),990);
 assert.equal(a.run('AmorRules.calcular(operationInput()).pagoCliente'),400);
});
test('En un pendiente el autoajuste envía el múltiplo original y muestra solo el abono restante',async()=>{
 const a=start();
 a.run("activeSale=sales[0];activeSale.amount=5000;activeOperation=undefined;");
 for(const [id,value] of Object.entries({'op-type':'Consigna','op-note':'4100','op-payment':'100','op-method':'Efectivo'}))a.node(id).value=value;
 a.run('submitOperation({preventDefault(){}})');
 a.node('op-sale').value='1';
 a.run(`var requests=[];
  ledger.operations[0].revision=3;
  window.AmorRemote={live:true,admin:false,async command(action,data){requests.push({action,data});return {id:1};}};
  setWorkspace('demo-advisor',1);loadOperation();`);
 a.node('op-group').value='1';
 a.node('op-payment').value='1000';
 a.node('op-credit-folio').value='NC-004';
 a.run('applyOperationAutoAdjustment()');
 assert.equal(a.node('op-note').value,'4000');
 assert.equal(a.node('op-payment').value,'550');
 await a.run('submitRemoteOperation()');
 assert.equal(a.run('requests[0].action'),'cobro.guardar');
 assert.equal(a.run('requests[0].data.pago'),'1000');
 assert.equal(a.run('requests[0].data.nota'),4100);
 assert.equal(a.run('requests[0].data.version'),3);
});
for(const type of ['Especial','Consigna'])test(`Marca automáticamente la comisión de ${type} al liquidar`,()=>{
 const a=start();
 a.run("var avisos=[];confirm=mensaje=>{avisos.push(mensaje);return true;};");
 capture(a,1,type,'500');
 assert.equal(a.run('avisos.length'),0);
 capture(a,1,type,String(a.run('balance(sales[0])')));
 assert.equal(a.run('avisos.length'),0);
 assert.equal(a.run('ledger.commissions[0].selected'),true);
 assert.equal(a.run('ledger.commissions[0].paid'),false);
});
test('Liquidar no consulta y marca sin pagar',()=>{
 const a=start();
 a.run('confirm=()=>false');
 capture(a,1,'Especial','1200');
 assert.equal(a.run('balance(sales[0])'),0);
 assert.equal(a.run('ledger.commissions[0].selected'),true);
 assert.equal(a.run('ledger.commissions[0].paid'),false);
});
test('Especial usa el folio de la venta desde el primer abono y en el reporte del corte',()=>{
 const a=start();
 a.run(`ledger.absences.push({group:1,sale:sales[1].id,balance:sales[1].amount});
  ledger.groups[0].closedBy='Usuario de prueba';`);
 capture(a,1,'Especial','200','1200','');
 assert.equal(a.run('ledger.operations[0].creditNoteFolio'),'V-01042');
 capture(a,1,'Especial','1000','1200','');
 assert.equal(a.run('paid(sales[0])'),1200);
 a.run(`ledger.operations[0].creditNoteFolio='CAPTURADO-ANTES';
  Object.assign(ledger.commissions[0],{paid:true,paidAt:'2026-12-08T21:00:00Z'});
  var exportRows=buildCutExport(ledger.groups[0]);
  var details=exportRows.filter(r=>r.kind==='detail').map(r=>r.values);`);
 assert.equal(a.run('details.length'),2);
 assert.equal(a.run('details[0].B'),'V-01042');
 assert.equal(a.run('details[0].B'),a.run('details[0].C'));
 assert.equal(a.run('details[0].M'),120);
 assert.equal(a.run('details[0].J'),0);
 assert.equal(a.run('details[1].Q'),'NO LLEGÓ');
 assert.equal(a.run('details[1].R'),a.run('sales[1].amount'));
 assert.equal(a.run("exportRows.find(r=>r.values.D?.startsWith('CORTE POR')).values.D"),'CORTE POR: Usuario de prueba');
});
test('Consigna pide y conserva el folio de crédito al pasar a liquidada',()=>{
 const a=start();
 capture(a,1,'Consigna','200','1200','');
 const balance=String(a.run('balance(sales[0])'));
 capture(a,1,'Consigna',balance,'1200','');
 assert.match(a.node('op-error').textContent,/folio de la nota de crédito/);
 assert.equal(a.run('paid(sales[0])'),200);
 capture(a,1,'Consigna',balance,'1200','00174');
 assert.equal(a.run('balance(sales[0])'),0);
 assert.equal(a.run("buildCutExport(ledger.groups[0]).find(row=>row.kind==='detail').values.B"),'00174');
});
test('El servidor guarda la nota y selecciona la comisión en una misma operación',async()=>{
 const a=start();
 a.node('op-group').value='1';
 a.run(`var requests=[],avisos=[];
  confirm=mensaje=>{avisos.push(mensaje);return true;};
  window.AmorRemote={live:true,admin:true,async command(accion,datos){
   requests.push([accion,datos]);
   if(accion==='cobro.guardar'){
    ledger.operations.push({sale:1,group:1,saldo:0,pagoCliente:1200});
    ledger.commissions.push({sale:1,group:1,id:'77',amount:120,selected:true,paid:false});
    return {id:1};
   }
   return {seleccionada:true,pagada:false};
  }};`);
 await capture(a,1,'Especial','1200');
 assert.equal(a.run("requests.map(r=>r[0]).join()"),'cobro.guardar');
 assert.equal(a.run('avisos.length'),0);
 assert.equal(a.run('ledger.commissions[0].selected'),true);
 assert.equal(a.run('ledger.commissions[0].paid'),false);
 assert.equal(a.node('operation-dialog').open,false);
});
test('El operador modifica cobros de su grupo activo mientras el corte esté abierto',async()=>{
 const a=start();
 capture(a,1,'Especial','500');
 a.node('op-sale').value='1';
 a.node('op-group').value='1';
 a.run(`var requests=[];
  window.AmorRemote={live:true,admin:false,async command(action,data){requests.push({action,data});return {id:1};}};
  ledger.operations[0].revision=3;
  setWorkspace('demo-advisor',1);
  loadOperation();`);
 assert.equal(a.node('op-correct').hidden,false);
 a.run('loadOperation(true)');
 assert.equal(a.node('op-type').disabled,false);
 assert.equal(a.node('op-payment').value,'500');
 assert.equal(a.node('op-save').textContent,'Guardar corrección');
 a.node('op-payment').value='400';
 await a.run('submitRemoteOperation()');
 assert.equal(a.run('requests[0].action'),'cobro.corregir');
 assert.equal(a.run('requests[0].data.version'),3);
 assert.equal(a.run('requests[0].data.group'),1);
 assert.equal(a.run('requests[0].data.pago'),'400');
 a.run("setWorkspace('demo-advisor',2);loadOperation(true)");
 assert.equal(a.node('op-correct').hidden,true);
 assert.equal(a.run('correctingOperation'),false);
 a.run("setWorkspace('demo-advisor',1);ledger.groups[0].open=false;loadOperation(true)");
 assert.equal(a.node('op-correct').hidden,true);
 assert.equal(a.node('op-save').disabled,true);
 assert.match(a.node('op-error').textContent,/corte está cerrado/);
});
test('Modificar cobro vuelve pendiente una Consigna registrada por error al capturar cero',async()=>{
 const a=start();
 a.run("Object.assign(sales[0],{amount:6962,folio:'AND31684',advisor:'demo-advisor'});");
 capture(a,1,'Consigna','679','0','NC-PRUEBA');
 a.run(`var requests=[],prompts=[];
  confirm=message=>{prompts.push(message);return true;};
  Object.assign(ledger.operations[0],{pagoCliente:679,nota:5917,saldo:0,revision:4});
  window.AmorRemote={live:true,admin:false,async command(action,data){
   requests.push({action,data});
   Object.assign(ledger.operations[0],{pagoCliente:0,saldo:679,creditNoteFolio:null});
   return {id:1};
  }};
  setWorkspace('demo-advisor',1);page='cobranza';`);
 a.node('op-sale').value='1';
 a.node('op-group').value='1';
 assert.match(a.run('saleActions(sales[0])'),/data-edit-cobro="1">Modificar cobro/);
 a.run('openOperation(1)');
 assert.equal(a.node('op-payment-caption').textContent,'Abono de hoy');
 assert.equal(a.node('op-payment').disabled,true);
 assert.equal(a.node('op-save').disabled,true);
 a.run('openOperation(1,true)');
 assert.equal(a.node('op-title').textContent,'Modificar cobro');
 assert.equal(a.node('op-payment').disabled,false);
 assert.equal(a.node('op-payment').value,'679');
 a.node('op-payment').value='0';
 a.run('previewOperation()');
 assert.equal(a.run('AmorRules.calcular(operationInput()).saldo'),679);
 assert.equal(a.node('op-credit-folio-label').hidden,true);
 assert.equal(a.node('op-save').disabled,false);
 await a.run('submitRemoteOperation()');
 assert.equal(a.run('requests[0].action'),'cobro.corregir');
 assert.equal(a.run('requests[0].data.pago'),'0');
 assert.equal(a.run('requests[0].data.creditNoteFolio'),'');
 assert.match(a.run('prompts[0]'),/pendiente con un saldo de \$679\.00/);
 assert.equal(a.run('status(sales[0])'),'Pendiente');
 a.run('ledger.groups[0].open=false');
 assert.doesNotMatch(a.run('saleActions(sales[0])'),/data-edit-cobro/);
});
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
 const a=start();for(const section of ['resumen','rutas','grupos','importar','movimientos','cobranza','abonos','comisiones','bonos','arqueos','cortes','reportes','auditoria','configuracion']){a.run(`page='${section}';render()`);assert.ok(a.node('main').innerHTML.length>100,section);}
});
test('La vista previa forma el folio con el asesor y conserva los ceros del ticket',()=>{
 const a=start();
 a.run(`ledger.advisors[0].name='Andrea';
  commitCommand('advisor.route',{advisor:ledger.advisors[0].id,routeNumber:'007'});
  var ticket={folio:'0031646',date:'2026-11-05',name:'Cliente de prueba',amount:250};
  showImportPreview({rows:[ticket],issues:[]},ledger.advisors[0]);`);
 assert.match(a.node('import-preview').innerHTML,/>AND0031646</);
 assert.equal(a.run('importPreview[0].folio'),'0031646');
 a.run("commitCommand('sale.import',{...ticket,group:1});");
 assert.equal(a.run('sales.at(-1).folio'),'AND0031646');
 assert.equal(a.run('routeLabel(sales.at(-1))'),'');
 a.run('showImportPreview({rows:[ticket],issues:[]},ledger.advisors[0]);');
 assert.equal(a.run('importPreview.length'),0);
});
test('El reporte toma la fecha de pago y cuenta una sola vez cada comisión de un corte anterior',()=>{
 const a=start();
 a.run(`ledger.commissions=[
  {id:'1',group:2,paidGroup:1,folio:'AND0031646',name:'Cliente de prueba',amount:350.5,tipo:'Consigna',
   date:'2026-11-08T17:00:00Z',paid:true,paidAt:'2026-12-08T21:00:00Z'},
  {id:'2',group:1,amount:300,date:'2026-12-08T21:00:00Z',paid:false}
 ];
 ledger.overdue=[
  {id:'3',group:1,folio:'AND0031646',name:'Cliente de prueba',amount:350.5,date:'2026-12-08T21:00:00Z',paidAt:'2026-12-08T21:00:00Z'},
  {id:'4',group:1,folio:'Grupo manual',name:'Cliente manual',amount:50,month:'Noviembre',date:'2026-12-01T20:00:00Z',paidAt:'2026-12-09T01:00:00Z'}
 ];
 window.AmorRemote={live:true,admin:true};location.hash='#comisiones-pagadas';navigate();
 Object.assign(reportState,{from:'2026-12-08',to:'2026-12-08',group:'1'});render();`);
 assert.equal(a.run('selectReports().length'),2);
 assert.match(a.node('main').innerHTML,/>Pago desde/);
 assert.match(a.node('main').innerHTML,/Total pagado mostrado[^$]*\$400\.50/);
 assert.equal(a.run("reportState.group='2';selectReports().length"),0);
});
test('Liquidado aparece con el indicador destacado en Cobranza y el reporte',()=>{
 const a=start();
 capture(a,1,'Especial','1200');
 assert.match(a.run('table([sales[0]])'),/class="pill liquidado">Liquidado/);
 assert.match(a.run("reportState.kind='cobros';reportsTable(reportRows('cobros'))"),/class="pill liquidado">Liquidado/);
});
test('Reporte general filtra por fecha de venta, asesor y corte e incluye las canceladas',()=>{
 const a=start();
 a.run(`window.AmorRemote={live:true,admin:true};page='reportes';
  ledger.advisors=[{id:'1',name:'Andrea'},{id:'2',name:'Laura'}];
  ledger.groups[0].advisor='1';ledger.groups[0].open=false;ledger.groups[1].advisor='1';
  Object.assign(sales[0],{advisor:'1',date:'2026-11-01'});
  Object.assign(sales[1],{advisor:'1',date:'2026-11-18'});
  Object.assign(sales[2],{advisor:'1',date:'2026-11-30',cancelledOn:'2026-12-01'});
  Object.assign(sales[3],{advisor:'2',date:'2026-11-15'});
  Object.assign(sales[4],{advisor:'1',date:'2026-12-01'});
  Object.assign(sales[5],{advisor:'1',date:'2026-11-17'});
  ledger.operations=[{sale:1,group:1,tipo:'Especial',date:'2026-12-05T18:00:00Z',pagoCliente:500,saldo:0},
                     {sale:6,group:2,tipo:'Consigna',pagoCliente:100,saldo:300}];
  Object.assign(reportState,{advisor:'1',from:'2026-11-01',to:'2026-11-30'});render();`);
 assert.equal(a.run("selectReports().map(row=>row.state).join()"),'Cancelado,Pendiente,Con abonos,Liquidado');
 assert.match(a.node('main').innerHTML,/General de folios[\s\S]*1 cancelado[\s\S]*pill cancelled/);
 assert.equal(a.run("reportState.cut='pendiente';selectReports().map(row=>row.cells[3]).join()"),'Sin grupo,Sin grupo,Abierto');
 assert.equal(a.run("reportState.cut='cerrado';selectReports().map(row=>row.cells[4]).join()"),'V-01042');
});
test('Los reportes y su CSV fijan el asesor de trabajo para el operador',()=>{
 const a=start();
 a.run(`window.AmorRemote={live:true,admin:false};page='reportes';ledger.advisors[0].name='Andrea';
  ledger.advisors.push({id:'otro',name:'Laura'});
  Object.assign(sales[0],{advisor:'demo-advisor',date:'2026-11-15'});
  Object.assign(sales[1],{advisor:'otro',date:'2026-11-15',cancelledOn:'2026-11-16'});
  reportState.advisor='otro';render();`);
 assert.equal(a.run('selectReports().length'),0);
 a.run("workAdvisorId='demo-advisor';render()");
 assert.match(a.node('main').innerHTML,/Asesor de trabajo.*value="Andrea" readonly/);
 assert.doesNotMatch(a.node('main').innerHTML,/name="advisor"|V-01043/);
 a.run("var reportCsv;csv=(name,rows)=>reportCsv=rows");
 a.handlers.click.forEach(handler=>handler({target:{closest:s=>s==='[data-report-export]'?{dataset:{reportExport:'csv'}}:null}}));
 assert.equal(a.run("reportCsv.slice(1).map(row=>row[4]).join()"),'V-01042');
});
test('Descargar PDF incluye todos los registros filtrados y respeta el asesor del operador',async()=>{
 const a=start();
 a.run(`window.AmorRemote={live:true,admin:false};page='reportes';workAdvisorId='demo-advisor';
  Object.assign(sales[0],{advisor:'otro',date:'2026-11-15'});
  sales.push(...Array.from({length:121},(_,i)=>({id:100+i,advisor:'demo-advisor',folio:'PDF-'+i,date:'2026-11-15',amount:20})));
  Object.assign(reportState,{from:'2026-11-01',to:'2026-11-30',page:2});
  var pdfRequest,download;
  reportPdf=async(kind,rows,filters)=>{pdfRequest={kind,rows,filters};return 'pdf';};
  downloadSicarFile=(blob,filename)=>download={blob,filename};
  render();`);
 assert.match(a.node('main').innerHTML,/data-report-export="pdf"[^>]*>Descargar PDF/);
 assert.match(a.node('main').innerHTML,/101 a 121 de 121/);
 const button={dataset:{reportExport:'pdf'}};
 await Promise.all(a.handlers.click.map(handler=>handler({target:{closest:s=>s==='[data-report-export]'?button:null}})));
 assert.equal(a.run('download.filename'),'SICAR_general.pdf');
 assert.equal(a.run('pdfRequest.kind'),'general');
 assert.equal(a.run('pdfRequest.rows.length'),121);
 assert.equal(a.run("pdfRequest.rows.every(r=>r.advisor==='demo-advisor')"),true);
 assert.match(a.run('pdfRequest.filters'),/Asesor: Asesor de demostración.*Desde: 01\/11\/2026.*Hasta: 30\/11\/2026/);
});
test('Pendiente aparece resaltado en Cobranza y en el reporte de comisiones',()=>{
 const a=start();
 assert.match(a.run('table([sales[0]])'),/class="pill pendiente">Pendiente/);
 a.run(`ledger.commissions=[{id:'1',group:1,sale:1,tipo:'Especial',amount:120,paid:false}];reportState.kind='comisiones';`);
 assert.match(a.run("reportsTable(reportRows('comisiones'))"),/class="pill pendiente">Pendiente/);
});
test('Resumen usa fechas de movimiento y cierre en México, incluyendo cobros de ventas anteriores',()=>{
 const a=start();
 a.run(`
  sales[0].date='2026-11-30';sales[1].date='2026-12-03';sales[2].date='2026-11-20';
  ledger.groups[0].closedAt='2026-12-06T23:00:00Z';
  ledger.groups[1].closedAt='2026-12-01T05:59:00Z';
  ledger.groups[2].closedAt='2026-12-09T06:00:00Z';
  ledger.operations=[
   {sale:1,group:1,tipo:'Consigna',pagoCliente:650,date:'2026-11-30T23:00:00Z'},
   {sale:2,group:2,tipo:'Garantía',pagoCliente:25.5,date:'2026-12-05T21:00:00Z'},
   {sale:3,group:3,tipo:'Consigna/PXC',pagoCliente:75,date:'2026-12-07T20:00:00Z'}
  ];
  ledger.payments=[
   {sale:1,amount:300,date:'2026-12-01T05:59:00Z'},
   {sale:1,amount:400,date:'2026-12-01T06:00:00Z'},
   {sale:1,amount:-50,date:'2026-12-09T05:59:00Z',correction:true},
   {sale:1,amount:700,date:'2026-12-09T06:00:00Z'}
  ];
  ledger.differences=[
   {tipo:'Garantía',amount:200,paid:50,date:'2026-12-03T20:00:00Z'},
   {tipo:'Garantía',amount:900,date:'2026-11-29T20:00:00Z'}
  ];
  ledger.commissions=[
   {id:'1',group:1,folio:'NOV01',name:'Persona A',date:'2026-11-02T20:00:00Z',paid:true,paidAt:'2026-12-02T21:00:00Z',amount:180},
   {id:'2',group:1,date:'2026-12-06T20:00:00Z',paid:false,amount:250}
  ];
  var asOf=new Date('2026-12-08T22:00:00Z'),monthly=monthlyOverview(asOf);
 `);
 assert.equal(a.run('monthly.from'),'2026-12-01');
 assert.equal(a.run('monthly.to'),'2026-12-08');
 assert.equal(a.run('monthly.collected'),425);
 assert.equal(a.run('monthly.previousSales'),425);
 assert.equal(a.run('monthly.weeks.map(w=>w.cents).join()'),'40000,2500');
 assert.equal(a.run('monthly.closed.map(g=>g.id).join()'),'1');
 assert.equal(a.run('monthly.guarantees'),225.5);
 assert.equal(a.run('monthly.commissions'),180);
 const dashboard=a.run('overview(asOf)');
 assert.match(dashboard,/Del 1 al 8 de diciembre de 2026/);
 assert.match(dashboard,/Cortes cerrados/);
 assert.doesNotMatch(dashboard,/<table|id="table-container"|id="search"/);
});
test('Comisiones arranca en el corte activo y filtra atrasadas por folio, grupo y fecha de generación',()=>{
 const a=start();
 a.run(`activeGroupId=1;page='comisiones';
  ledger.commissions=[
   {id:'1',group:1,folio:'ACT-100',name:'Ana Castro',amount:300,tipo:'Consigna',paid:false,date:'2026-11-10T20:00:00Z'},
   {id:'2',group:2,folio:'ANT-200',name:'Laura Pérez',amount:200,tipo:'Consigna',paid:false,date:'2026-11-10T20:00:00Z'},
   {id:'3',group:3,folio:'ANT-300',name:'Laura Torres',amount:100,tipo:'Consigna',paid:false,date:'2026-11-11T06:00:00Z'},
   {id:'4',group:2,folio:'PAG-400',name:'Ana López',amount:150,tipo:'Contado',paid:true,date:'2026-11-10T20:00:00Z',paidAt:'2026-12-07T20:00:00Z'}
  ];render();`);
 const html=a.node('main').innerHTML;
 assert.match(html,/name="allDates" checked/);
 assert.match(html,/Grupo actual[\s\S]*name="group" disabled/);
 assert.match(html,/ACT-100/);
 assert.doesNotMatch(html,/ANT-200|PAG-400/);
 a.run("Object.assign(commissionFilters.pending,{arrears:true,group:'2',query:'ant-200',from:'2026-11-10',to:'2026-11-10',allDates:false});render()");
 assert.match(a.node('main').innerHTML,/ANT-200/);
 assert.doesNotMatch(a.node('main').innerHTML,/ACT-100|ANT-300|PAG-400/);
 a.run("commissionHistory=true;commissionFilters.history={query:'Ana',group:'2',from:'2026-11-10',to:'2026-11-10'};render()");
 assert.match(a.node('main').innerHTML,/PAG-400/);
 assert.doesNotMatch(a.node('main').innerHTML,/ANT-200/);
});
test('Los enlaces anteriores de ventas llevan a Cobranza y se puede importar el reporte',()=>{
 const a=start();
 for(const section of ['ventas','nuevaVenta']){
  a.run(`location.hash='#${section}';navigate()`);
  assert.equal(a.run('page'),'cobranza');
  assert.match(a.node('main').innerHTML,/Fecha de venta|FECHA DE VENTA/);
  assert.doesNotMatch(a.node('main').innerHTML,/data-command="sale.create"/);
 }
 assert.doesNotMatch(a.node('nav').innerHTML,/href="#(?:ventas|nuevaVenta)"/);
 assert.match(a.node('nav').innerHTML,/href="#importar"/);
 a.run("location.hash='#importar';navigate()");
 assert.match(a.node('main').innerHTML,/id="sales-import"/);
});
test('Cobranza filtra por fecha de venta con límites incluidos y exporta la vista filtrada',()=>{
 const a=start();
 a.run(`page='cobranza';
  sales[0].date='2026-11-01';sales[1].date='2026-11-30';sales[2].date='2026-12-01';
  updateCollectionDates('2026-11-01','2026-11-30');`);
 assert.equal(a.run('filtered().map(s=>s.id).join()'),'1,2');
 a.run("var exported;csv=(filename,rows)=>{exported=rows;};exportSales()");
 assert.equal(a.run('exported.slice(1).map(row=>row[0]).join()'),'V-01042,V-01043');
 a.run("updateCollectionDates('2026-12-01','2026-11-30')");
 assert.match(a.node('collection-date-error').textContent,/anterior o igual/);
 assert.equal(a.run('filtered().map(s=>s.id).join()'),'1,2');
 a.run("updateCollectionDates('2026-11-30','')");
 assert.equal(a.run('filtered().map(s=>s.id).join()'),'2,3');
 a.run("updateCollectionDates('','');query='María'");
 assert.equal(a.run('filtered().map(s=>s.id).join()'),'1');
 a.run("updateCollectionDates('','2026-11-01');page='resumen';query='';render()");
 assert.equal(a.run('filtered().length'),20);
 assert.doesNotMatch(a.node('main').innerHTML,/id="collection-dates"/);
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

test('Solo el administrador ve el formulario para renombrar un grupo abierto',()=>{
 const a=start();
 a.run("window.AmorRemote={live:true,admin:false};workAdvisorId='demo-advisor';page='grupos';render()");
 const operatorView=a.node('main').innerHTML;
 assert.doesNotMatch(operatorView,/RENOMBRAR|data-command="group.rename"/);
 assert.match(operatorView,/data-cut="1"/);
 a.run("window.AmorRemote.admin=true;ledger.groups[0].open=false;render()");
 const adminView=a.node('main').innerHTML;
 assert.match(adminView,/RENOMBRAR|data-command="group.rename"/);
 assert.match(adminView,/Bloqueado/);
 assert.doesNotMatch(adminView,/aria-label="Nuevo nombre de Minatitlán Centro"/);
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
 a.run("setWorkspace('demo-advisor',3);page='importar';render()");
 assert.equal(a.node('work-dialog').open,false);
 assert.match(a.node('work-context').innerHTML,/Cosoleacaque/);
 assert.match(a.node('main').innerHTML,/id="sales-import"/);
 assert.match(a.node('main').innerHTML,/Asesor<input readonly value="Asesor de demostración"/);
});

test('Entrar sin grupo conserva el asesor y permite consultar cortes',()=>{
 const a=start();
 a.run("window.AmorRemote={live:true,admin:false};requireWorkspace('usuario');setWorkspace('demo-advisor');");
 assert.equal(a.run('activeGroupId'),null);
 assert.equal(a.run('workAdvisorId'),'demo-advisor');
 assert.match(a.node('work-context').innerHTML,/Asesor de demostración.*Sin grupo activo/);
 a.run("requireWorkspace('usuario');page='arqueos';render()");
 assert.equal(a.node('work-dialog').open,false);
 assert.doesNotMatch(a.node('main').innerHTML,/data-export-cut/);
 assert.doesNotMatch(a.node('main').innerHTML,/Cerrar corte/);
 assert.equal(a.run('canWriteInGroup(1)'),false);
 a.run("resetWorkspace();requireWorkspace('usuario');");
 assert.equal(a.node('work-dialog').open,true);
});

test('Excel y PDF se habilitan en la confirmación y se conservan en el corte guardado',async()=>{
 const a=start();
 a.run("page='arqueos';cutGroup=2;render()");
 assert.doesNotMatch(a.node('main').innerHTML,/data-export-cut/);
 await assert.rejects(a.run("exportCutFile(2,'xlsx')"),/disponible al cerrar el corte/);
 a.run("commitCommand('group.close',{group:2,cash:0,deposit:0})");
 const closed=a.node('main').innerHTML;
 assert.match(closed,/Corte cerrado[\s\S]*data-export-cut="2" data-cut-format="xlsx"/);
 assert.match(closed,/data-export-cut="2" data-cut-format="pdf"/);
 assert.doesNotMatch(closed,/data-command="group.close"/);
 const reopened=start(a.storage);
 reopened.run("page='arqueos';cutGroup=2;render()");
 assert.match(reopened.node('main').innerHTML,/data-export-cut="2"/);
});


test('Los módulos de trabajo solo muestran registros del asesor elegido',()=>{
 const a=start();
 a.run(`window.AmorRemote={live:true,admin:false};
  ledger.advisors.push({id:'otro',name:'OTRO ASESOR'});
  ledger.groups[1].advisor='otro';ledger.groups[1].name='CORTE AJENO';
  Object.assign(sales[0],{advisor:'demo-advisor',date:'2026-12-01'});
  Object.assign(sales[1],{advisor:'otro',name:'CLIENTE AJENO',date:'2026-12-01'});
  ledger.differences=[{group:1,name:'Propio',tipo:'Garantía',amount:50,paid:0,difference:-50,date:'2026-12-08'},
                      {group:2,name:'CLIENTE AJENO',tipo:'Garantía',amount:900,paid:0,difference:-900,date:'2026-12-08'}];
  ledger.payments=[{group:1,sale:1,amount:100,date:'2026-12-08',method:'Efectivo'},{group:2,sale:2,amount:900,date:'2026-12-08',method:'Efectivo'}];
  payments=ledger.payments;
  ledger.commissions=[{id:'1',group:1,paid:true,amount:20,date:'2026-12-08',paidAt:'2026-12-08',name:'Propio',folio:'P1'},
                      {id:'2',group:2,paid:true,amount:900,date:'2026-12-08',paidAt:'2026-12-08',name:'CLIENTE AJENO',folio:'A1'}];
  setWorkspace('demo-advisor',1);
  var dashboard=monthlyOverview(new Date('2026-12-22T12:00:00Z'));
 `);
 assert.equal(a.run('dashboard.collected'),100);
 assert.equal(a.run('dashboard.guarantees'),50);
 assert.equal(a.run('dashboard.commissions'),20);
 for(const view of ['groupsView()','auxiliaryView()','abonos()','bonosView()','cutView()','routes()','filterBar()']){
  assert.doesNotMatch(a.run(view),/CORTE AJENO|CLIENTE AJENO/);
 }
 assert.equal(a.run("visibleCommissions({query:'',group:'',from:'2026-12-01',to:'2026-12-31'},true,null).length"),1);
 a.run("setWorkspace('demo-advisor');page='importar';render()");
 assert.match(a.node('main').innerHTML,/id="sales-import"/);
 assert.equal(a.run('workGroup()'),undefined);
});

test('El corte muestra atrasadas sin pagar sin descontarlas ni cambiar la plantilla y Promotora 50% va en especial',()=>{
 const a=start();
 a.run(`ledger.operations=[{sale:1,group:1,tipo:'Promotora 50%',pagoCliente:500,saldo:0}];
  ledger.overdue=[{id:'1',group:1,name:'Atrasada sin pago',folio:'A1',amount:150,paid:false}];
  var rowsCut=buildCutExport(ledger.groups[0]);`);
 assert.equal(a.run("rowsCut.find(r=>r.kind==='detail').values.L"),500);
 assert.equal(a.run("rowsCut.find(r=>r.kind==='detail').values.I"),0);
 assert.equal(a.run("rowsCut.find(r=>r.values.D==='Atrasada sin pago').values.J"),150);
 assert.equal(a.run("rowsCut.find(r=>r.values.D==='Atrasada sin pago').values.L"),'Pendiente de pago');
 assert.equal(a.run("rowsCut.find(r=>r.values.D==='COMISIONES PAGADAS').values.Q"),0);
 assert.equal(a.run("AmorWorkflow.summary(ledger,1).total"),500);
 assert.equal(a.run('cutColumns.length'),19);
});

test('No llegó conserva su corte histórico sin asignar todos los folios',()=>{
 const a=start();
 a.run(`ledger.groups[0].open=false;ledger.groups[0].closedAt='2026-12-08';
  ledger.absences=[{group:1,sale:1,balance:1800}];var r=reportRows('general');`);
 assert.equal(a.run('r[0].state'),'No llegó');
 assert.equal(a.run('r[0].cut'),'cerrado');
 assert.equal(a.run('r[0].cells[2]'),'');
 assert.match(a.run('r[0].cells.at(-1)'),/Minatitlán Centro/);
 assert.equal(a.run('r[1].cut'),'pendiente');
});

test('Consulta de cobranza admite fecha de venta, modalidad, sin registro y devolución total',()=>{
 const a=start();
 a.run(`Object.assign(sales[0],{date:'2026-11-01'});
  Object.assign(sales[1],{date:'2026-11-02'});
  ledger.operations=[{sale:1,group:1,tipo:'Especial',date:'2026-12-08',nota:sales[0].amount,pagoCliente:0,saldo:0,comisionPromotora:0}];
  Object.assign(reportState,{kind:'cobros',from:'2026-11-01',to:'2026-11-30'});`);
 assert.equal(a.run('selectReports().length'),2);
 assert.equal(a.run("reportState.concept='Especial';selectReports()[0].state"),'Dev. Todo');
 assert.equal(a.run("reportState.dateBasis='registro';selectReports().length"),0);
 assert.equal(a.run("reportState.dateBasis='venta';reportState.concept='';reportState.status='Sin registro';selectReports().length"),1);
});

test('La bitácora presenta la operación, el usuario y los cambios financieros en español',()=>{
 const a=start();
 a.run(`ledger.audit=[{date:'2026-12-09T18:50:00Z',actor:'fake-uuid',actorName:'Ana Pérez',actorUsername:'ana',
  group:ledger.groups[0].id,action:'cobro.corregir',
  before:{cobranza:{id:4,id_venta:sales[0].id,pago_cliente:748,saldo:0,tipo:'Consigna'},comision:{monto:173}},
  after:{cobranza:{id:4,id_venta:sales[0].id,pago_cliente:0,saldo:748,tipo:'Consigna'},comision:null,movimiento:-748}}];
  page='auditoria';render();`);
 const html=a.node('main').innerHTML;
 assert.match(html,/CONTROL DE RUTAS/);
 assert.match(html,/Bitácora de operaciones/);
 assert.match(html,/Ana Pérez/);
 assert.match(html,/Corrección de cobro/);
 assert.match(html,/Folio V-01042/);
 assert.match(html,/Antes: \$748\.00/);
 assert.match(html,/Después: \$0\.00/);
 assert.match(html,/Comisión · Importe/);
 assert.doesNotMatch(html,/cobro\.corregir|fake-uuid|<pre>|"pago_cliente"/);
});
test('La bitácora distingue importación, cierre y pago de comisiones',()=>{
 const a=start();
 assert.match(a.run("auditSummary({action:'sale.import',after:{insertadas:12,duplicadas:3,canceladas:2}})"),/12 nuevos · 3 repetidos · 2 cancelados/);
 assert.match(a.run("auditSummary({action:'commission.batch_pay',after:{cantidad:4,total:1055}})"),/4 comisiones · Total: \$1,055\.00/);
 assert.match(a.run("auditSummary({action:'group.close',after:{importe_corte:5000,total_entregado:4800}})"),/Importe del corte: \$5,000\.00/);
 assert.equal(a.run("auditLabel('pago_cliente')"),'Pago acumulado');
 assert.doesNotMatch(a.run("auditDetail({after:{observaciones:'<script>prueba</script>'}})"),/<script>/);
});

test('El grid de cobranza muestra el tipo registrado, también en cortes cerrados',()=>{
 const a=start();
 a.run(`page='cobranza';
   ledger.groups[0].open=false;
   ledger.groups[0].closedAt='2026-12-09T18:50:00Z';
   ledger.operations=[
    {sale:sales[0].id,group:ledger.groups[0].id,tipo:'Consigna',pagoCliente:1000,saldo:0},
    {sale:sales[1].id,group:ledger.groups[0].id,tipo:'Especial',pagoCliente:500,saldo:0},
    {sale:sales[2].id,group:ledger.groups[0].id,tipo:'Consigna/PXC',pagoCliente:100,saldo:200}
   ];
   sales[4].cancelledOn='2026-12-09';`);
 const html=a.run('table(sales.slice(0,5))');
 assert.match(html,/<th>TIPO<\/th><th>ESTADO<\/th>/);
 const rows=html.match(/<tr><td>[\s\S]*?<\/tr>/g);
 assert.equal(rows.length,5);
 assert.match(rows[0],/<td class="collection-type">Consigna<\/td><td><span class="pill liquidado">Liquidado/);
 assert.match(rows[1],/<td class="collection-type">Especial<\/td><td><span class="pill liquidado">Liquidado/);
 assert.match(rows[2],/<td class="collection-type">Consigna\/PXC<\/td><td><span class="pill gray">Con abonos/);
 assert.match(rows[3],/<td class="collection-type">—<\/td><td><span class="pill pendiente">Pendiente/);
 assert.match(rows[4],/<td class="collection-type">—<\/td><td><span class="pill cancelled">Cancelado/);
});

test('El filtro de cobranza distingue ruta, cortes con el mismo nombre y ventas sin grupo',()=>{
 const a=start();
 a.run(`page='cobranza';window.AmorRemote={live:true,admin:true};
  ledger.advisors=[{id:'ana',name:'Ana',routeNumber:'01'},{id:'beto',name:'Beto',routeNumber:'02'}];
  ledger.groups=[{id:31,name:'HUGO NANCHITAL',advisor:'ana',open:false,closedAt:'2026-11-09T18:00:00Z'},
  {id:32,name:'HUGO NANCHITAL',advisor:'ana',open:false,closedAt:'2026-12-09T18:00:00Z'},
  {id:33,name:'COATZA',advisor:'beto',open:true}];
  sales=sales.slice(0,5);ledger.sales=sales;
  sales.forEach((s,i)=>{s.advisor=i===3?'beto':'ana';s.route=i===0?1:i===1?0:-1;s.date='2026-11-05';});
  sales[2].importGroup=32;
  ledger.operations=[{sale:sales[0].id,group:31,tipo:'Consigna',saldo:0,pagoCliente:300},
  {sale:sales[1].id,group:32,tipo:'Especial',saldo:0,pagoCliente:200},
  {sale:sales[3].id,group:33,tipo:'Especial',saldo:150,pagoCliente:100}];
  render();`);
 const html=a.node('main').innerHTML;
 assert.match(html,/id="route-filter"/);
 assert.match(html,/id="group-filter"/);
 assert.match(html,/Todos los grupos/);
 assert.match(html,/Sin grupo asignado/);
 assert.match(html,/HUGO NANCHITAL · cierre 9 nov 2026 · #31/);
 assert.match(html,/HUGO NANCHITAL · cierre 9 dic 2026 · #32/);
 assert.equal(a.run("collectionGroupFilter='31';filtered().map(s=>s.id).join(',')"),'1');
 assert.equal(a.run("collectionGroupFilter='32';filtered().map(s=>s.id).join(',')"),'2');
 assert.equal(a.run("collectionGroupFilter='unassigned';filtered().map(s=>s.id).join(',')"),'3,5');
 assert.equal(a.run("collectionGroupFilter='';collectionRouteFilter='beto';filtered().map(s=>s.id).join(',')"),'4');
 assert.doesNotMatch(a.run('filterBar()'),/HUGO NANCHITAL/);
 a.run("collectionRouteFilter='';collectionGroupFilter='32';statusFilter='Liquidado';query='V-01043';collectionFrom='2026-11-01';collectionTo='2026-11-30'");
 assert.equal(a.run("filtered().map(s=>s.id).join(',')"),'2');
 a.run("window.AmorRemote.admin=false;workAdvisorId='beto';collectionGroupFilter='';query='';statusFilter='';render()");
 assert.doesNotMatch(a.node('main').innerHTML,/HUGO NANCHITAL/);
 assert.match(a.node('main').innerHTML,/COATZA/);
 assert.equal(a.run("filtered().map(s=>s.id).join(',')"),'4');
});

test('Tus rutas filtra tarjetas por ruta y por corte exacto sin mezclar otros asesores',()=>{
 const a=start();
 a.run(`page='rutas';window.AmorRemote={live:true,admin:true};
  ledger.advisors=[{id:'ana',name:'Ana',routeNumber:'01'},{id:'beto',name:'Beto',routeNumber:'02'}];
  ledger.groups=[{id:31,name:'HUGO NANCHITAL',advisor:'ana',open:false,closedAt:'2026-11-09T18:00:00Z'},
   {id:32,name:'HUGO NANCHITAL',advisor:'ana',open:false,closedAt:'2026-12-09T18:00:00Z'},
   {id:33,name:'COATZA',advisor:'beto',open:true}];
  sales=sales.slice(0,4);ledger.sales=sales;
  sales.forEach((s,i)=>{s.advisor=i===2?'beto':'ana';s.route=-1;});
  ledger.operations=[{sale:sales[0].id,group:31,tipo:'Consigna',saldo:100,pagoCliente:300},
   {sale:sales[1].id,group:32,tipo:'Especial',saldo:0,pagoCliente:200},
   {sale:sales[2].id,group:33,tipo:'Especial',saldo:150,pagoCliente:100}];
  render();`);
 const cards=()=>a.node('main').innerHTML.match(/<article class="panel route-card">[\s\S]*?<\/article>/g)||[];
 assert.equal(cards().length,3);
 assert.match(a.node('main').innerHTML,/id="routes-page-route"/);
 assert.match(a.node('main').innerHTML,/id="routes-page-group"/);
 assert.match(cards()[0],/Ventas<strong>1<\/strong>/);
 assert.match(cards()[0],/\$100\.00/);
 for(const fn of a.handlers.change)fn({target:{id:'routes-page-route',value:'ana'}});
 assert.equal(cards().length,2);
 assert.doesNotMatch(a.node('main').innerHTML,/COATZA/);
 for(const fn of a.handlers.change)fn({target:{id:'routes-page-group',value:'32'}});
 assert.equal(cards().length,1);
 assert.match(cards()[0],/cierre 9 dic 2026 · #32/);
 assert.match(cards()[0],/data-route="1"/);
 for(const fn of a.handlers.change)fn({target:{id:'routes-page-route',value:'beto'}});
 assert.equal(cards().length,1);
 assert.match(cards()[0],/COATZA/);
 assert.equal(a.run('routesPageFilter.group'),'');
 a.run("window.AmorRemote.admin=false;workAdvisorId='ana';render()");
 assert.equal(cards().length,2);
 assert.doesNotMatch(a.node('main').innerHTML,/COATZA|Beto/);
 a.run("workAdvisorId=null;render()");
 assert.equal(cards().length,0);
 assert.match(a.node('main').innerHTML,/No hay grupos que coincidan/);
});

test('Arqueo filtra por asesor y conserva el corte, exportaciones y permisos correctos',()=>{
 const a=start();
 a.run(`page='arqueos';window.AmorRemote={live:true,admin:true};
  ledger.advisors=[{id:'ana',name:'Ana',routeNumber:'01'},{id:'beto',name:'Beto',routeNumber:'02'},{id:'sin',name:'Sin cortes'}];
  ledger.groups=[{id:31,name:'CORTE ANA NOV',advisor:'ana',open:false,closedAt:'2026-11-09T18:00:00Z'},
   {id:32,name:'CORTE ANA DIC',advisor:'ana',open:false,closedAt:'2026-12-09T18:00:00Z'},
   {id:33,name:'CORTE BETO',advisor:'beto',open:true}];
  ledger.closings=[{id:'1',group:31,date:'2026-11-09T18:00:00Z',report:{cobros:350,differences:0,commissions:0,overdue:0,recoveries:0,enrollments:0,total:350},cash:350,deposit:0,totalGastos:0,esperado:350,totalEntregado:350,difference:0,expenses:[]},
   {id:'2',group:32,date:'2026-12-09T18:00:00Z',report:{cobros:500,differences:0,commissions:0,overdue:0,recoveries:0,enrollments:0,total:500},cash:500,deposit:0,totalGastos:0,esperado:500,totalEntregado:500,difference:0,expenses:[]}];
  cutGroup=32;render();`);
 assert.match(a.node('main').innerHTML,/id="cut-advisor"/);
 assert.match(a.node('main').innerHTML,/Todos los asesores/);
 assert.match(a.node('main').innerHTML,/data-export-cut="32"/);
 for(const fn of a.handlers.change)fn({target:{id:'cut-advisor',value:'ana'}});
 assert.equal(a.run('cutGroup'),32);
 assert.doesNotMatch(a.node('main').innerHTML,/CORTE BETO/);
 for(const fn of a.handlers.change)fn({target:{id:'cut-group',value:'31'}});
 assert.match(a.node('main').innerHTML,/data-export-cut="31"/);
 assert.doesNotMatch(a.node('main').innerHTML,/data-export-cut="32"/);
 for(const fn of a.handlers.change)fn({target:{id:'cut-advisor',value:'sin'}});
 assert.equal(a.run('cutGroup'),null);
 assert.match(a.node('main').innerHTML,/No hay grupos disponibles para el asesor seleccionado/);
 assert.doesNotMatch(a.node('main').innerHTML,/data-export-cut|Guardar arqueo y cerrar corte/);
 a.run("pickCutGroup(33);render()");
 assert.equal(a.run('cutAdvisorFilter'),'beto');
 assert.match(a.node('main').innerHTML,/name="group" value="33"/);
 assert.doesNotMatch(a.node('main').innerHTML,/CORTE ANA/);
 a.run("window.AmorRemote.admin=false;workAdvisorId='ana';activeGroupId=null;render()");
 assert.doesNotMatch(a.node('main').innerHTML,/CORTE BETO|Beto/);
 assert.match(a.node('main').innerHTML,/id="cut-advisor" disabled/);
 assert.throws(()=>a.run('pickCutGroup(33)'),/Selecciona el asesor/);
});

test('El editor de corte reúne movimientos por ID exacto y no abre acceso a operadores',()=>{
 const a=start();
 a.run(`window.AmorRemote={live:true,admin:true};ledger.groups[0].open=false;ledger.groups[0].closedAt='2026-12-07T18:00:00Z';
  ledger.groups.push({...ledger.groups[0],id:99});ledger.operations.push({id:5,sale:sales[0].id,group:1,tipo:'Especial',pagoCliente:500,saldo:100,date:'2026-12-01'});
  ledger.operations.push({id:6,sale:sales[1].id,group:99,tipo:'Consigna',pagoCliente:200,saldo:0,date:'2026-12-01'});
  cutEditGroup='1';adminTab='cutEditor';`);
 assert.equal(a.run("cutEditRows('collection',1).length"),1);
 assert.match(a.run('cutEditorView()'),/Editar|Arqueo y gastos/);
 assert.match(a.run('cutEditorView()'),/conserva su fecha de cierre/);
 assert.match(a.run('cutEditorView()'),/data-cut-edit-record="5"/);
 assert.doesNotMatch(a.run('cutEditorView()'),/data-cut-edit-record="6"/);
 assert.match(a.run('cutView()'),/data-admin-cut="1"/);
 a.run('window.AmorRemote.admin=false');
 assert.equal(a.run('cutEditorView()'),'');
 assert.doesNotMatch(a.run('cutView()'),/data-admin-cut=/);
});

test('Arqueo muestra detalle de depósitos y exporta folio textual con monto en ambas salidas',()=>{
 const a=start();
 a.run(`page='arqueos';cutGroup=1;render();`);
 assert.match(a.node('main').innerHTML,/Agregar depósito/);
 assert.match(a.run('cutDepositRow({folio:"005678",monto:123.45})'),/name="depositFolio"[^>]*value="005678"/);
 a.run(`commitCommand('group.close',{group:1,cash:10,deposits:[{folio:'005678',monto:123.45},{folio:'ABC',monto:50}]});render();`);
 const html=a.node('main').innerHTML;
 assert.match(html,/Detalle de depósitos[\s\S]*005678[\s\S]*123\.45/);
 assert.equal(a.run('ledger.closings[0].deposit'),173.45);
 assert.equal(a.run("buildCutExport(ledger.groups[0]).find(r=>r.kind==='deposit').values.K"),'005678');
 assert.equal(a.run("buildCutExport(ledger.groups[0]).find(r=>r.kind==='deposit').values.M"),123.45);
 assert.match(a.run("cutDepositTable({deposit:90,deposits:null})"),/Sin folio/);
});

test('Menú Cortes consulta cierres históricos, filtra por asesor, fecha o folio y respeta el acceso',()=>{
 const a=start();
 a.run(`window.AmorRemote={live:true,admin:true};ledger.advisors=[{id:'a',name:'Asesora A'},{id:'b',name:'Asesor B'}];
 ledger.groups=[{id:51,name:'HISTORIAL A',advisor:'a',open:false},{id:52,name:'HISTORIAL B',advisor:'b',open:false},{id:53,name:'GRUPO ABIERTO',advisor:'a',open:true}];
 ledger.closings=[
 {group:51,date:'2026-12-05T18:00:00Z',cash:100,deposit:234,totalGastos:0,esperado:334,totalEntregado:334,difference:0,expenses:[],deposits:[{folio:'005678',monto:234}]},
 {group:52,date:'2026-12-09T18:00:00Z',cash:500,deposit:0,totalGastos:0,esperado:500,totalEntregado:500,difference:0,expenses:[],deposits:[]}];
 page='cortes';render();`);
 let html=a.node('main').innerHTML;
 assert.match(a.node('nav').innerHTML,/href="#cortes"[^>]*>[\s\S]*Cortes/);
 assert.match(html,/HISTORIAL A/);assert.match(html,/HISTORIAL B/);assert.doesNotMatch(html,/GRUPO ABIERTO/);
 assert.match(html,/data-export-cut="51" data-cut-format="xlsx"/);assert.match(html,/data-admin-cut="51"/);
 assert.equal(a.run("cutHistoryRows({advisor:'',query:'005678',from:'',to:''})[0].group.id"),51);
 assert.equal(a.run("cutHistoryRows({advisor:'b',query:'',from:'',to:''})[0].group.id"),52);
 assert.equal(a.run("cutHistoryRows({advisor:'',query:'',from:'2026-12-06',to:'2026-12-10'})[0].group.id"),52);
 a.run('cutHistorySelected=51;render()');
 assert.match(a.node('main').innerHTML,/Detalle de depósitos[\s\S]*005678/);
 a.run("window.AmorRemote.admin=false;workAdvisorId='a';resetCutHistory();render()");
 html=a.node('main').innerHTML;
 assert.match(html,/HISTORIAL A/);assert.doesNotMatch(html,/HISTORIAL B|data-admin-cut/);
 assert.throws(()=>a.run('openCutHistory(52)'),/no está disponible/);
 a.run("workAdvisorId='b';cutHistorySelected=51;render()");
 assert.doesNotMatch(a.node('main').innerHTML,/HISTORIAL A|005678/);
 assert.equal(a.run('cutHistorySelected'),null);
});

test('ambas exportaciones muestran la comisión del asesor sin leyenda justo debajo de los subtotales',async()=>{
 const a=start();
 a.run(`commitCommand('group.close',{group:1,cash:0,deposit:0});
  var exported=[];
  window.AmorRemote={live:true,admin:false,cutAdvisorCommission:async()=>({consigna:597.15,especial:105.95,total:703.10})};
  workAdvisorId='demo-advisor';
  cutExcel=async rows=>{exported.push(rows);return {}};
  cutPdf=async rows=>{exported.push(rows);return {}};
  downloadSicarFile=()=>{};`);
 await a.run("exportCutFile(1,'xlsx')");
 await a.run("exportCutFile(1,'pdf')");
 assert.equal(a.run('exported.length'),2);
 for(let i=0;i<2;i++){
  a.run(`var rows=exported[${i}],n=rows.findIndex(r=>r.kind==='advisor-commission'),line=rows[n];`);
  assert.equal(a.run('rows[n-1].kind'),'total');
  assert.equal(a.run('line.values.K'),597.15);
  assert.equal(a.run('line.values.P'),105.95);
  assert.equal(a.run('line.values.Q'),703.10);
  assert.equal(a.run('line.values.D'),undefined);
  assert.equal(a.run('line.values.R'),undefined);
  assert.equal(a.run('line.formulas.Q'),a.run('`K${n+1}+P${n+1}`'));
  assert.equal(a.run("cutCellStyle(line,'Q').fill"),'red');
  assert.equal(a.run("rows.flatMap(r=>cutColumns.filter(([k])=>cutCellStyle(r,k).fill==='red')).length"),1);
  assert.equal(a.run("rows.find(r=>r.kind==='receipt').values.I"),0);
 }
});

test('Operaciones retira la captura antigua de recuperaciones sin perder el saldo del corte',()=>{
 const a=start();
 a.run("ledger.recoveries=[{id:'1',group:1,amount:500},{id:'2',group:1,amount:100,pending:9}];auxiliaryTab='recoveries';");
 const html=a.run('auxiliaryView()');
 assert.doesNotMatch(html,/data-aux-tab="recoveries"|recovery.create|Registrar recuperación/);
 assert.match(html,/Registrar diferencia/);
 assert.equal(a.run('AmorWorkflow.summary(ledger,1).recoveries'),600);
});
test('Correcciones solo ofrece edición de recuperaciones históricas, no los abonos vinculados',()=>{
 const a=start();
 a.run("window.AmorRemote={live:true,admin:true};ledger.recoveries=[{id:'2',group:1,amount:100,pending:9}];adminRecordKind='recoveries';");
 assert.doesNotMatch(a.run('adminCorrectionsView()'),/Recuperaciones históricas/);
 a.run("ledger.recoveries.push({id:'1',group:1,amount:500});adminRecordKind='recoveries';");
 assert.equal(a.run('adminRecords().length'),1);
 assert.equal(a.run('adminRecords()[0].id'),'1');
 assert.match(a.run("cutEditForm(ledger.recoveries[0],'recoveries')"),/vinculado a Pendientes/);
});

test('Un folio informativo de Diferencias no se cobra ni se asigna hasta elegir corte',()=>{
 const a=start();
 a.run("window.AmorRemote={live:true,admin:true};page='cobranza';sales[0].informative=[{id:4,tipo:'Contado'},{id:5,tipo:'PXC'}];");
 assert.equal(a.run('status(sales[0])'),'Informativo');
 assert.equal(a.run('balance(sales[0])'),0);
 assert.equal(a.run('collectionGroupId(sales[0])'),null);
 assert.match(a.run('rows([sales[0]])'),/Contado \/ PXC/);
 assert.match(a.run('saleActions(sales[0])'),/Asignar al corte/);
 assert.doesNotMatch(a.run('saleActions(sales[0])'),/data-pay|data-attendance/);
 const row=a.run("reportRows('general')[0]");
 assert.equal(row.state,'Informativo');assert.equal(row.amount,0);assert.equal(row.balance,0);
 assert.equal(a.run("buildCutExport(ledger.groups[0]).some(r=>r.kind==='detail'&&r.values.C===sales[0].folio)"),false);
 a.run('sales[0].informativeGroup=ledger.groups[0].id');
 assert.equal(a.run('collectionGroupId(sales[0])'),1);
 const detail=a.run("buildCutExport(ledger.groups[0]).find(r=>r.kind==='detail'&&r.values.C===sales[0].folio)");
 assert.equal(detail.values.B,'Contado / PXC');assert.equal(detail.values.Q,'INFORMATIVO');assert.equal(detail.values.I,0);assert.equal(detail.values.M,0);
 assert.equal(a.run('AmorWorkflow.summary(ledger,1).total'),0);
 assert.doesNotMatch(a.run('saleActions(sales[0])'),/Asignar al corte/);
});
test('Una reimportación real envía folios conocidos para permitir el cruce histórico',()=>{
 const a=start();
 a.run("window.AmorRemote={live:true,admin:true};sales[0].date='2026-12-01';sales[0].folio='001';var ticket={date:sales[0].date,folio:sales[0].folio,name:sales[0].name,amount:sales[0].amount};showImportPreview({rows:[ticket],issues:[]},ledger.advisors[0]);");
 assert.equal(a.run('importPreview.length'),1);
 assert.match(a.node('import-preview').innerHTML,/se compararán los folios con Diferencias/);
 assert.equal(a.node('import-save').disabled,false);
});

test('Bono de Casa muestra el importe real, calcula el excedente y confirma sólo lo cobrado',()=>{
 const a=start();
 a.run(`window.AmorRemote={live:true,admin:true};
  ledger.bonusPlans={1:{nivel:12,personasMinimo1500:0,bonoCasa:1200,bonoEfectivo:0,premios:[]}};
  activeGroupId=1;routeFilter='';`);
 const html=a.run('bonosView()');
 assert.match(html,/Bono de Casa[\s\S]*Importe real del ticket SICAR[\s\S]*Diferencia a cobrar/);
 assert.equal(a.run("bonusExcess(1200,'1275.35')"),75.35);
 assert.equal(a.run("bonusExcess(1200,'1200')"),0);
 assert.equal(a.run("bonusExcess(1200,'1000')"),0);
 assert.throws(()=>a.run("bonusExcess(1200,'0')"),/total del documento/);
 a.run(`var bonusOutput={},bonusButton={dataset:{bonusSubmit:'Registrar bono de casa'}},
  bonusForm={elements:{expected:{value:'1200'},documentAmount:{value:'1275.35'}},
  querySelector:k=>k==='[data-bonus-excess]'?bonusOutput:bonusButton};
  previewBonusExcess(bonusForm)`);
 assert.equal(a.run('bonusOutput.textContent'),'$75.35');
 assert.equal(a.run('bonusButton.textContent'),'Registrar y cobrar $75.35');
 assert.equal(a.run('bonusButton.disabled'),false);
 a.run("bonusForm.elements.documentAmount.value='1100';previewBonusExcess(bonusForm)");
 assert.equal(a.run('bonusOutput.textContent'),'$0.00');
 assert.equal(a.run('bonusButton.textContent'),'Registrar bono de casa');
 a.run("bonusForm.elements.documentAmount.value='';previewBonusExcess(bonusForm)");
 assert.equal(a.run('bonusButton.disabled'),true);
 assert.match(a.run("bonusRegistrationMessage({bonus:'casa',expected:1200,documentAmount:1275.35})"),/Diferencia a cobrar: \$75\.35[\s\S]*cobraste la diferencia/);
 assert.match(a.run("bonusRegistrationMessage({bonus:'casa',expected:1200,documentAmount:1100})"),/sin diferencia a cobrar/);
 a.run("ledger.differences=[{group:1,tipo:'Bono de Casa',name:'Ganadora',folio:'NC123',amount:1200,paid:1275.35,difference:75.35}]");
 assert.match(a.run('bonosView()'),/Diferencia cobrada[\s\S]*\$75\.35/);
 assert.equal(a.run('AmorWorkflow.summary(ledger,1).differences'),75.35);
 assert.match(a.run("JSON.stringify(buildCutExport(ledger.groups[0]).find(r=>r.kind==='aux'&&r.values.C==='NC123'))"),/"K":75\.35/);
});
