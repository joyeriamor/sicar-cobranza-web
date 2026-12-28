'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const R=require('../business-rules.js');
const calc=(tipo,monto,extra={})=>R.calcular({tipo,monto,...extra});
for(const [m,g,c,total] of [[999,0,0,999],[1000,350,150,650],[4999,1750,750,3249],[5000,2500,500,2500]]){
 test(`Consigna tramo ${m}`,()=>{const r=calc('Consigna',m);assert.equal(r.gananciaVendedora,g);assert.equal(r.comisionPromotora,c);assert.equal(r.pagoCliente,total);assert.equal(r.saldo,0);});
}
test('Consigna parcial conserva acumulado y movimiento separado',()=>{
 const r=calc('Consigna',2000,{acumulado:500,existe:true,pago:200});assert.equal(r.pagoCliente,700);assert.equal(r.abonoActual,200);assert.equal(r.saldo,600);assert.equal(r.comisionElegible,true);
});
test('Una Consigna corregida espera a liquidar para generar otra comisión',()=>{
 const result=calc('Consigna',6962,{nota:5917,pago:300,correccion:true});
 assert.equal(result.saldo,379);
 assert.equal(result.comisionElegible,false);
 const partial=calc('Consigna',6962,{nota:5917,existe:true,acumulado:300,pago:100,comisionEsperaLiquidacion:true});
 assert.equal(partial.saldo,279);
 assert.equal(partial.comisionElegible,false);
 const fullyPaid=calc('Consigna',6962,{nota:5917,existe:true,acumulado:400,pago:279,comisionEsperaLiquidacion:true});
 assert.equal(fullyPaid.saldo,0);
 assert.equal(fullyPaid.comisionElegible,true);
});
test('Consigna usa el total redondeado al cobrar, abonar y liquidar',()=>{
 const down=calc('Consigna',747.49);
 assert.equal(down.pagoCliente,747);
 assert.equal(down.saldo,0);
 const up=calc('Consigna',747.50,{pago:747.50});
 assert.equal(up.pagoCliente,748);
 assert.equal(up.saldo,0);
 const first=calc('Consigna',1747.50,{pago:200.25});
 assert.equal(first.gananciaVendedora,612);
 assert.equal(first.totalAPagar,1136);
 assert.equal(first.saldo,935.75);
 const end=calc('Consigna',1747.50,{acumulado:200.25,existe:true,saldoGuardado:935.75,pago:935.63});
 assert.equal(end.abonoActual,935.75);
 assert.equal(end.pagoCliente,1136);
 assert.equal(end.saldo,0);
 const previous=calc('Consigna',747.50,{acumulado:747.50,existe:true,saldoGuardado:0});
 assert.equal(previous.totalAPagar,747.50);
 assert.equal(previous.saldo,0);
});
test('Consigna redondea el 65% del neto después de descontar la nota de crédito',()=>{
 const input={nota:5937};
 const sugerido=calc('Consigna',7087,input);
 assert.equal(sugerido.montoNeto,1150);
 assert.equal(sugerido.gananciaVendedora,403);
 assert.equal(sugerido.totalAPagar,748);
 assert.equal(sugerido.pagoCliente,748);
 assert.equal(sugerido.saldo,0);
 assert.equal(sugerido.comisionPromotora,173);
 assert.equal(calc('Consigna',7087,{...input,pago:747.50}).pagoCliente,748);
 assert.equal(calc('Consigna',7086.99,input).pagoCliente,747);
});
test('Cobro existente no vuelve a sugerir el total',()=>{const r=calc('Consigna',2000,{acumulado:500,existe:true});assert.equal(r.abonoActual,0);assert.equal(r.pagoCliente,500);});
test('Abono superior al saldo se topa; liquidada no recibe otro',()=>{
 assert.equal(calc('Especial',2000,{aplicado:1000,acumulado:900,existe:true,pago:500}).abonoActual,100);
 assert.equal(calc('Consigna',2000,{acumulado:1300,existe:true,pago:200}).abonoActual,0);
});
test('Nota total marca devolución sin comisión',()=>{const r=calc('Consigna',2000,{nota:2000});assert.equal(r.esDevTodo,true);assert.equal(r.saldo,0);assert.equal(r.comisionElegible,false);});
test('Nota superior se limita a venta',()=>assert.equal(calc('Consigna',2000,{nota:2500}).nota,2000));
test('Consigna autoajuste 990 a 1000; no persiste pago ficticio de 1000',()=>{const r=calc('Consigna',990,{pago:1000});assert.equal(r.montoNeto,1000);assert.equal(r.pagoCliente,650);assert.equal(r.abonoActual,650);assert.equal(r.autoAjuste,true);assert.equal(r.saldo,0);});
test('Autoajuste de Consigna con venta 5000, nota 4100 y captura 1000',()=>{
 const r=calc('Consigna',5000,{nota:4100,pago:1000});
 assert.equal(r.autoAjuste,true);assert.equal(r.nota,4000);assert.equal(r.montoNeto,1000);
 assert.equal(r.gananciaVendedora,350);assert.equal(r.comisionPromotora,150);
 assert.equal(r.pagoCliente,650);assert.equal(r.abonoActual,650);assert.equal(r.saldo,0);
 assert.equal(r.comisionElegible,true);
 for(const pago of [900,950,1001])assert.equal(calc('Consigna',5000,{nota:4100,pago}).autoAjuste,false);
});
test('Autoajuste en pendiente conserva abonos anteriores y no reabre liquidadas',()=>{
 for(const acumulado of [0,100,650]){
  const r=calc('Consigna',5000,{nota:4100,pago:1000,existe:true,netoAjustado:900,saldoGuardado:900-acumulado,acumulado});
  assert.equal(r.autoAjuste,true);assert.equal(r.nota,4000);assert.equal(r.pagoCliente,650);
  assert.equal(r.abonoActual,650-acumulado);assert.equal(r.saldo,0);assert.equal(r.comisionPromotora,150);
 }
 assert.throws(()=>calc('Consigna',5000,{nota:4100,pago:1000,existe:true,netoAjustado:900,saldoGuardado:100,acumulado:800}),/pago acumulado supera/);
 const closed=calc('Consigna',5000,{nota:4100,pago:1000,existe:true,netoAjustado:900,saldoGuardado:0,acumulado:900});
 assert.equal(closed.autoAjuste,false);assert.equal(closed.nota,4100);assert.equal(closed.abonoActual,0);
});
test('Base autoajustada se conserva en siguiente captura',()=>{const r=calc('Consigna',990,{existe:true,netoAjustado:1000,acumulado:650});assert.equal(r.comisionPromotora,150);assert.equal(r.abonoActual,0);assert.equal(r.saldo,0);});
test('Especial requiere liquidar para generar comisión',()=>{
 const r=calc('Especial',2000,{aplicado:1200,pago:500});assert.equal(r.comisionPromotora,120);assert.equal(r.saldo,700);assert.equal(r.comisionElegible,false);
 const end=calc('Especial',2000,{aplicado:1200,acumulado:500,existe:true,pago:700});assert.equal(end.comisionElegible,true);assert.equal(end.pagoCliente,1200);
});
test('Especial redondea el total al peso y mantiene la base exacta para comisión',()=>{
 const half=calc('Especial',747.50);
 assert.equal(half.totalAPagar,748);
 assert.equal(half.pagoCliente,748);
 assert.equal(half.montoBase,747.50);
 assert.equal(half.saldo,0);
 assert.equal(calc('Especial',747.49).totalAPagar,747);
 assert.equal(calc('Especial',104.50).comisionPromotora,10);
});
test('Los abonos de Especial respetan el total que se guardó en su primer cobro',()=>{
 const first=calc('Especial',747.50,{pago:200.25});
 assert.equal(first.saldo,547.75);
 const end=calc('Especial',747.50,{aplicado:747.50,existe:true,acumulado:200.25,saldoGuardado:547.75,pago:547.25});
 assert.equal(end.abonoActual,547.75);
 assert.equal(end.pagoCliente,748);
 assert.equal(end.saldo,0);
 const previous=calc('Especial',747.50,{aplicado:747.50,existe:true,acumulado:747.50,saldoGuardado:0,pago:0.50});
 assert.equal(previous.abonoActual,0);
 assert.equal(previous.saldo,0);
});
test('Especial/Consigna ejemplo explícito de fuente 390 = 72 + 210 + 108',()=>{
 const r=calc('Especial/Consigna',390,{consigna:72,especial:210});assert.equal(r.ajuste,108);assert.equal(r.pagoCliente,282);assert.equal(r.saldo,0);assert.equal(r.comisionPromotora,28);assert.equal(r.gananciaVendedora,0);
});
test('Especial/Consigna no duplica pago al consultar',()=>{const r=calc('Especial/Consigna',390,{consigna:72,especial:210,acumulado:282,existe:true});assert.equal(r.abonoActual,0);});
test('Especial/Consigna cobra al peso y conserva la base de las dos partes',()=>{
 const mixed=calc('Especial/Consigna',800,{consigna:200.25,especial:547.25});
 assert.equal(mixed.montoBase,747.50);
 assert.equal(mixed.pagoCliente,748);
 assert.equal(mixed.saldo,0);
});
test('Las comisiones se generan redondeadas al peso desde la base de cada modalidad',()=>{
 assert.equal(calc('Especial',7475).comisionPromotora,748);
 assert.equal(calc('Especial',7474.90).comisionPromotora,747);
 assert.equal(calc('Consigna',7475).comisionPromotora,748);
 assert.equal(calc('Especial 60%',20000,{pago:7475}).comisionPromotora,748);
});
test('Especial 60% comisión sobre acumulado, habilitada al liquidar',()=>{
 const r=calc('Especial 60%',2500,{pago:500});assert.equal(r.totalAPagar,1000);assert.equal(r.ajuste,1500);assert.equal(r.comisionPromotora,50);assert.equal(r.comisionElegible,false);
 const end=calc('Especial 60%',2500,{acumulado:500,existe:true,pago:500});assert.equal(end.comisionPromotora,100);assert.equal(end.comisionElegible,true);
});
test('Promotora 50% umbral, autoajuste y pago parcial',()=>{
 assert.throws(()=>calc('Promotora 50%',990),/mínimo/);
 assert.equal(calc('Promotora 50%',990,{pago:1000}).pagoCliente,500);
 const r=calc('Promotora 50%',1000,{pago:200});assert.equal(r.ajuste,500);assert.equal(r.saldo,300);assert.equal(r.comisionPromotora,100);assert.equal(r.comisionElegible,false);
});
test('Consigna/PXC pase ajustado hasta 5000',()=>{const r=calc('Consigna/PXC',4200,{pase:100});assert.equal(r.pase,800);assert.equal(r.montoNeto,5000);assert.equal(r.pagoCliente,2500);assert.equal(r.saldo,0);});
for(const tipo of R.informativos)test(`${tipo} no genera comisión`,()=>{const r=calc(tipo,2000,{aplicado:2000});assert.equal(r.comisionPromotora,0);assert.equal(r.comisionElegible,false);});
for(const tipo of ['Garantía','PXC','Bono'])test(`${tipo} ignora nota crédito`,()=>assert.equal(calc(tipo,2000,{nota:500,aplicado:200}).nota,0));
test('Redondeo al peso a mitad hacia afuera, sin errores binarios',()=>{assert.equal(calc('Especial',105,{aplicado:105}).comisionPromotora,11);assert.equal(calc('Especial',104.99,{aplicado:104.99}).comisionPromotora,10);});
test('Corrección usa total en lugar de volverlo a acumular',()=>{const r=calc('Especial',2000,{aplicado:1000,acumulado:500,existe:true,correccion:true,pago:300});assert.equal(r.pagoCliente,300);});
test('Arqueo resta gastos, conserva signo de faltante/sobrante',()=>{
 assert.equal(R.arqueo({importe:1000,gastos:[{monto:100}],efectivo:600,deposito:300}).diferencia,0);
 assert.equal(R.arqueo({importe:1000,gastos:[{monto:100}],efectivo:800}).diferencia,100);
 assert.equal(R.arqueo({importe:1000,gastos:[{monto:100}],efectivo:950}).diferencia,-50);
});
test('Rechaza datos inválidos y precisión excesiva',()=>{for(const x of [-1,NaN,Infinity,'1.001','1e3','',1000000000])assert.throws(()=>calc('Consigna',x));assert.throws(()=>calc('Inventada',1000));});
const person=(nombre,monto,tipo='Consigna')=>({nombre,folio:nombre,tipo,montoBase:monto,montoNeto:monto,pagoCliente:monto});
for(const [n,casa,efectivo] of [[6,0,0],[7,700,0],[15,1500,700],[20,2000,1000],[21,2000,1000],[49,2000,1000],[50,5000,1000]])test(`Bonos nivel ${n}`,()=>{const b=R.bonos(Array.from({length:n},(_,i)=>person('Persona '+i,1000)));assert.equal(b.bonoCasa,casa);assert.equal(b.bonoEfectivo,efectivo);assert.equal(b.premios.length,0);});
test('Bonos no suman notas por persona y respetan modalidad',()=>{
 const b=R.bonos([person('Ana',800),person(' ANA ',1100,'Especial'),person('Luisa',4000,'Especial/Consigna'),{...person('Carmen',2500,'Especial 60%'),pagoCliente:1000},person('Bea',1000,'Promotora 50%')]);assert.equal(b.nivel,3);assert.equal(b.participantes.length,3);assert.equal(b.participantes.find(p=>p.nombre==='ANA').monto,1100);
});
test('Bonos premian candidatas 1500+ en orden, nivel por personas 1000+',()=>{const docs=Array.from({length:7},(_,i)=>person('Persona '+i,i===0?2000:i===1?1800:1000));const b=R.bonos(docs);assert.equal(b.nivel,7);assert.equal(b.premios.length,1);assert.equal(b.premios[0].nombre,'Persona 0');assert.equal(b.premios[0].premio,700);});
test('Registro Especial/Consigna exige ambos campos y tope del neto',()=>{
 assert.throws(()=>R.validarRegistro({tipo:'Especial/Consigna',monto:390,consigna:0,especial:210}),/mayor a cero/);
 assert.throws(()=>R.validarRegistro({tipo:'Especial/Consigna',monto:390,consigna:200,especial:200}),/superar/);
 assert.equal(R.validarRegistro({tipo:'Especial/Consigna',monto:390,consigna:72,especial:210}).ajuste,108);
});
for(const tipo of ['Contado','Garantía','PXC','Bono'])test(`Registro ${tipo} requiere monto aplicado`,()=>assert.throws(()=>R.validarRegistro({tipo,monto:1000,aplicado:0}),/mayor a cero/));
