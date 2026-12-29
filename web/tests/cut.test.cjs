'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const W=require('../workflow.js');
const empty=()=>W.normalize({operations:[],payments:[],commissions:[],groups:[{id:1,name:'Ruta A',open:true},{id:2,name:'Ruta B',open:true}],advisors:[{id:'a',name:'Asesor'}]});
let seq=0;const exec=(s,type,data)=>W.apply(s,{id:String(++seq),type,data},{date:'2026-12-08T18:00:00Z'});
test('Contado de Diferencias genera una comisión vinculada y preseleccionada',()=>{const s=exec(empty(),'difference.create',{group:1,name:'Ana',folio:'D1',tipo:'Contado',amount:1000,paid:105});assert.equal(s.commissions[0].amount,11);assert.equal(s.commissions[0].selected,true);assert.equal(s.commissions[0].difference,s.differences[0].id);assert.equal(W.summary(s,1).total,105);const paid=exec(s,'commission.pay',{id:s.commissions[0].id});assert.equal(W.summary(paid,1).total,94);assert.throws(()=>exec(paid,'commission.pay',{id:s.commissions[0].id}),/ya fue pagada/);});
test('Arqueo toma abonos por grupo, no vuelve a sumar el acumulado',()=>{const s=empty();s.operations=[{sale:1,group:1,tipo:'Consigna',pagoCliente:800}];s.payments=[{sale:1,group:1,amount:500},{sale:1,group:2,amount:300}];assert.equal(W.summary(s,1).cobros,500);assert.equal(W.summary(s,2).cobros,300);});
test('Informativos de Principal excluidos; Consigna/PXC permanece',()=>{const s=empty();s.operations=['Contado','PXC','Garantía','Bono','Regalo','Consigna/PXC'].map((tipo,i)=>({sale:i,group:1,tipo,pagoCliente:100}));assert.equal(W.summary(s,1).cobros,100);});
for(const [tipo,amount,paid,total] of [['PXC',100,130,30],['Garantía',100,70,-30],['Bono de Casa',100,100,0],['Bono en Efectivo',0,700,-700],['DEVOLUCION N. CREDITO',100,200,0],['REGALO AUTORIZADO',100,200,0],['Cartón',100,200,200]])test('Impacto Diferencias '+tipo,()=>{const s=exec(empty(),'difference.create',{group:1,name:'Ana',folio:'D1',tipo,amount,paid});assert.equal(W.summary(s,1).differences,total);});
test('Cierre reúne auxiliares, guarda arqueo y bloquea todas las escrituras del grupo',()=>{
 let s=empty();s=exec(s,'enrollment.create',{group:1,name:'Ana',amount:100});s=exec(s,'recovery.create',{group:1,name:'Bea',folio:'R1',amount:500,month:'julio',originGroup:'Antiguo',tipo:'Consigna'});s=exec(s,'overdue.create',{group:1,name:'Carmen',folio:'C1',amount:50,month:'junio'});
 assert.equal(W.summary(s,1).total,550);s=exec(s,'group.close',{group:1,cash:400,deposit:100,deposits:[{folio:'D-100',monto:100}],expenses:[{concept:'Gasolina',monto:50}]});assert.equal(s.closings[0].difference,0);assert.equal(s.groups[0].open,false);assert.equal(s.closings[0].report.total,550);
 for(const [type,data] of [['group.close',{}],['group.rename',{name:'Cambio'}],['enrollment.create',{name:'Ana',amount:100}],['sale.create',{name:'Ana',folio:'V1',amount:100,date:'2026-12-08'}],['difference.create',{name:'Ana',folio:'D1',tipo:'PXC',amount:1,paid:1}],['overdue.pay',{id:s.overdue[0].id}]])assert.throws(()=>exec(s,type,{group:1,...data}),/cerrado/);
 assert.equal(s.closings.length,1);assert.equal(s.enrollments.length,1);
});
test('Arqueo con total negativo conserva el signo y permite cerrar con diferencia',()=>{let s=exec(empty(),'difference.create',{group:1,name:'Ana',folio:'B',tipo:'Bono en Efectivo',amount:0,paid:700});s=exec(s,'group.close',{group:1,cash:0,deposit:0});assert.equal(s.closings[0].difference,-700);});
test('Inscripciones y recuperaciones rechazan importes inválidos sin mutar origen',()=>{const s=empty();assert.throws(()=>exec(s,'enrollment.create',{group:1,name:'Ana',amount:-1}));assert.throws(()=>exec(s,'recovery.create',{group:1,name:'Ana',amount:10,folio:'R',month:'',originGroup:'X',tipo:'Consigna'}));assert.equal(s.audit.length,0);assert.equal(s.recoveries.length,0);});
test('Venta folio-fecha única y grupo asesor válidos',()=>{let s=exec(empty(),'sale.create',{group:1,name:'Ana',folio:'V1',date:'2026-12-08',amount:100});assert.throws(()=>exec(s,'sale.create',{group:2,name:'Ana',folio:'V1',date:'2026-12-08',amount:100}),/Ya existe/);assert.throws(()=>exec(s,'sale.create',{group:1,name:'Ana',folio:'V2',date:'2026-02-31',amount:100}),/Fecha inválida/);s=exec(s,'group.create',{name:'Nueva',advisor:'a'});assert.equal(s.groups.at(-1).id,3);assert.throws(()=>exec(s,'group.rename',{group:1,name:'nueva'}),/Ya existe/);});
test('Comando repetido no duplica movimientos ni auditoría',()=>{const cmd={id:'same-id',type:'enrollment.create',data:{group:1,name:'Ana',amount:100}},s=W.apply(empty(),cmd);const retry=W.apply(s,cmd);assert.equal(retry.enrollments.length,1);assert.equal(retry.audit.length,1);});
test('Comisiones atrasadas se restan incluso pendientes, igual que FrmArqueo',()=>{const s=exec(empty(),'overdue.create',{group:1,name:'Ana',folio:'A',amount:200,month:'agosto'});assert.equal(W.summary(s,1).overdue,200);const paid=exec(s,'overdue.pay',{id:s.overdue[0].id});assert.equal(W.summary(paid,1).overdue,200);});

test('Depósitos de un corte conservan folio, ceros iniciales y suman los importes exactos',()=>{
 let s=exec(empty(),'group.close',{group:1,cash:20,deposit:999,deposits:[{folio:' 005678 ',monto:'120.50'},{folio:'a-2',monto:'79.50'}]});
 assert.deepEqual(s.closings[0].deposits,[{folio:'005678',monto:120.5},{folio:'A-2',monto:79.5}]);
 assert.equal(s.closings[0].deposit,200);assert.equal(s.closings[0].totalEntregado,220);
 assert.equal(W.depositConflicts(s,2,['5678']).length,0);
 assert.deepEqual(W.depositConflicts(s,2,['005678']).map(m=>[m.folio,m.group,m.name]),[['005678',1,'Ruta A']]);
});
test('Depósitos duplicados del mismo corte se bloquean; en otro corte requieren confirmación expresa',()=>{
 let s=empty();const list=[{folio:'5678',monto:50}];
 assert.throws(()=>exec(s,'group.close',{group:1,cash:0,deposits:[...list,{folio:' 5678 ',monto:5}]}),/repetido/);
 assert.throws(()=>exec(s,'group.close',{group:1,cash:0,deposits:[{folio:'',monto:5}]}),/folio/);
 assert.throws(()=>exec(s,'group.close',{group:1,cash:0,deposit:5}),/folio/);
 s=exec(s,'group.close',{group:1,cash:0,deposits:list});
 assert.throws(()=>exec(s,'group.close',{group:2,cash:0,deposits:list}),/otros cortes/);
 s=exec(s,'group.close',{group:2,cash:0,deposits:list,depositConflicts:[{group:1,folio:'5678'}]});
 assert.equal(s.closings.length,2);
});
