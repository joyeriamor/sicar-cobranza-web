'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),p=require('../pending.js');
const header=['','FECHA','FOLIO','NOMBRE','CONSIGNA','ESPECIAL','COMISION','ABONOS','SALDO','RESTRUCTURACION'];
test('lee el formato de pendientes, fecha escrita en español, folio y grupo original',()=>{
 const r=p.parse([['','GRUPO Y PROMOTORA','','FLOR Y SANTA - BOCA DEL RIO'],header,
  ['','17 de diciembre de 2023',37325,'CLIENTE UNO',1163,3154,582,'RECU MERC ENERO',4317,1850],
  ['','26 de noviembre de 2026','0073758','CLIENTE DOS',5171,null,null,null,5171,null]]);
 assert.deepEqual(r.issues,[]);
 assert.equal(r.rows[0].date,'2023-12-17');
 assert.equal(r.rows[0].restructure,1850);
 assert.equal(r.rows[0].legacyPayments,'RECU MERC ENERO');
 assert.equal(r.rows[0].group,'FLOR Y SANTA - BOCA DEL RIO');
 assert.equal(r.rows[1].folio,'0073758');
 assert.equal(r.rows[1].special,undefined);
 assert.equal(r.rows[1].especial,0);
});
test('rechaza folios duplicados y saldos inválidos sin importar parcialmente',()=>{
 const r=p.parse([['','GRUPO Y PROMOTORA','','GRUPO'],header,
 ['', '2026-12-01', '1','UNO',100,0,0,'',100,0],
 ['', '2026-12-01', '1','DOS',100,0,0,'',100,0],
 ['', '2026-12-01', '2','TRES',100,0,0,'','',0]]);
 assert.equal(r.rows.length,1);assert.equal(r.issues.length,2);
});
test('cada abono genera 5% asesor, la promotora solo al liquidar el saldo normal',()=>{
 const a={saldo:4000,comision_pactada:500,origen:{restructure:0,consigna:3000,especial:1000}};
 assert.deepEqual(p.calculation(a,{amount:'1000'}),{due:4000,payment:1000,balance:3000,promoter:0,advisor:50});
 assert.deepEqual(p.calculation({...a,saldo:1500},{amount:'1500'}),{due:1500,payment:1500,balance:0,promoter:500,advisor:75});
 assert.deepEqual(p.calculation({...a,saldo:1850,origen:{...a.origen,restructure:1850}},{amount:'500'}),{due:1850,payment:500,balance:1350,promoter:0,advisor:25});
 assert.equal(p.calculation({...a,saldo:1350,origen:{...a.origen,restructure:1850}},{amount:'1350'}).promoter,0);
 assert.throws(()=>p.calculation(a,{amount:'4001'}),/superar/);
});
test('consigna completa reutiliza 50% y nota de crédito con el redondeo de Cobranza',()=>{
 const a={saldo:5171,comision_pactada:0,origen:{restructure:0,consigna:5171,especial:0}};
 assert.equal(p.full(a),true);
 assert.equal(p.full({...a,origen:{...a.origen,consigna:4999}}),false);
 assert.deepEqual(p.calculation(a,{mode:'Promotora 50%',amount:'2586'}),{due:2586,payment:2586,balance:0,promoter:517,advisor:129.3});
 const b={...a,saldo:6000,origen:{...a.origen,consigna:6000}};
 assert.deepEqual(p.calculation(b,{mode:'Consigna',credit:'4000',amount:'1300'}),{due:1300,payment:1300,balance:0,promoter:300,advisor:65});
 assert.equal(p.calculation({...a,saldo:1586,modalidad:'Promotora 50%',comision_pactada:517},{amount:'1586'}).promoter,517);
});

function worksheet(name,rows){
 return {name,eachRow(options,fn){rows.forEach((values,i)=>{
  const cells=values.map(value=>{const cell={value};cell.master=cell;return cell;});
  fn({cellCount:cells.length,getCell(n){return cells[n-1];}},i+1);
 });}};
}
function pendingSheet(name,group,folio){
 return worksheet(name,[['','GRUPO Y PROMOTORA','',group],header,
 ['', '2026-12-01',folio,'CLIENTE '+folio,100,0,0,'',100,0]]);
}
test('sin seleccionar hoja, importa todas y conserva el grupo de cada una',()=>{
 const book={worksheets:[pendingSheet('Norte','GRUPO A','001'),pendingSheet('Sur','GRUPO B','002'),worksheet('Vacía',[])]};
 const r=p.readWorkbook(book);
 assert.deepEqual(r.issues,[]);
 assert.deepEqual(r.rows.map(x=>[x.folio,x.group]),[['001','GRUPO A'],['002','GRUPO B']]);
 assert.deepEqual(r.sheets,[{name:'Norte',count:1},{name:'Sur',count:1},{name:'Vacía',count:0}]);
 const single=p.readWorkbook(book,1);
 assert.deepEqual(single.issues,[]);assert.equal(single.rows.length,1);assert.equal(single.rows[0].folio,'002');
 assert.deepEqual(single.sheets,[{name:'Sur',count:1}]);
});
test('identifica hoja con formato inválido sin permitir una importación parcial',()=>{
 const book={worksheets:[pendingSheet('Norte','GRUPO A','001'),worksheet('Resumen',[['OTROS DATOS']])]};
 const r=p.readWorkbook(book);
 assert.equal(r.rows.length,1);assert.equal(r.issues.length,1);assert.equal(r.issues[0].sheet,'Resumen');
 assert.equal(p.readWorkbook(book,0).issues.length,0);
});
test('detecta folios duplicados entre hojas y avisa dónde están',()=>{
 const book={worksheets:[pendingSheet('Hoja A','GRUPO A','001'),pendingSheet('Hoja B','GRUPO B','001')]};
 const r=p.readWorkbook(book);
 assert.equal(r.rows.length,1);assert.equal(r.issues[0].sheet,'Hoja B');assert.match(r.issues[0].message,/001.*Hoja A/);
});
test('si el libro no tiene folios o excede el límite total, no permite guardar',()=>{
 assert.match(p.readWorkbook({worksheets:[worksheet('Vacía',[])]}).issues[0].message,/No se encontraron/);
 const large=(name,first)=>worksheet(name,[['','GRUPO Y PROMOTORA','','GRUPO'],header,...Array.from({length:1001},(_,i)=>['','2026-12-01',String(first+i),'CLIENTE',100,0,0,'',100,0])]);
 const r=p.readWorkbook({worksheets:[large('A',1),large('B',2000)]});
 assert.equal(r.rows.length,2002);assert.match(r.issues[0].message,/2,000/);
});
