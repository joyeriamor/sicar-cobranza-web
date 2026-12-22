'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {read,parseExcelRows,parsePdfLines,dateValue,linesFromPage}=require('../import.js');

test('Importa Ticket de Excel con columnas reordenadas y conserva Público en General',()=>{
  const result=parseExcelRows([
    ['Reporte'],['Folio','Total','Cliente','Documento','Fecha'],
    ['0101','$1,250.50','Público en General','Ticket','07/12/2026'],
    ['0101','20.00','Cliente repetido','Ticket','2026-12-07'],
    ['0102','30','Venta con factura','Factura','07/12/2026'],
    ['0103','50','Reporte General','Ticket','07/12/2026'],
    ['0104','50','Cliente legítimo','Ticket','31/02/2026']
  ]);
  assert.deepEqual(result.rows,[{date:'2026-12-07',folio:'0101',name:'Público en General',amount:1250.50}]);
  assert.deepEqual(result.issues.map(x=>x.row),['Fila 4','Fila 6','Fila 7']);
});
test('Lee el reporte con celdas combinadas vacías, folios con ceros y fórmulas',async t=>{
  const cell=(value,attributes={})=>({
    value,...attributes,
    get master(){return attributes.master??this;},
    get text(){throw new TypeError("Cannot read properties of null (reading 'toString')");}
  });
  const empty=cell(null);
  const rows=[
    [empty,cell(null,{master:empty})],[],
    ['Documento','Fecha de venta','Folio','Cliente','Total'].map(value=>cell(value)),
    [cell('Ticket'),cell(new Date('2026-12-07T00:00Z')),cell(101,{numFmt:'000000'}),
      cell({richText:[{text:'Público en '},{text:'General'}]}),cell({formula:'1000+250.5'},{result:1250.5})],
    [cell('Ticket'),cell('07/12/2026'),cell('0102'),cell('Andrea Ruiz'),cell({formula:'100*2'})],
    [cell('Factura'),cell('07/12/2026'),cell('0103'),cell('Marta Solís'),cell(200)],
    [cell('Ticket'),cell('07/12/2026'),cell('0104'),cell('Ana Rivera'),cell(250)],
    [cell('Ticket'),cell('07/12/2026'),cell('0105'),cell('Rosa Pérez'),cell({formula:'0'},{result:0})]
  ];
  const sheet={rowCount:rows.length,columnCount:5,getRow:n=>({findCell:col=>rows[n-1][col-1]})};
  const book={xlsx:{load:async()=>{}},worksheets:[sheet],properties:{}};
  const original=globalThis.ExcelJS;
  t.after(()=>{if(original)globalThis.ExcelJS=original;else delete globalThis.ExcelJS;});
  globalThis.ExcelJS={Workbook:function(){return book;}};
  const result=await read({name:'Reporte SICAR.xlsx',size:1,arrayBuffer:async()=>new ArrayBuffer(1)});
  assert.deepEqual(result.rows,[
    {date:'2026-12-07',folio:'000101',name:'Público en General',amount:1250.5},
    {date:'2026-12-07',folio:'0104',name:'Ana Rivera',amount:250}
  ]);
  assert.deepEqual(result.issues,[
    {row:'Fila 5',message:'Falta el valor de Total.'}
  ]);
  assert.deepEqual(result.omittedTotals,{negative:0,zero:1});
});
test('Omite totales negativos o en cero del reporte SICAR y avisa de importes ilegibles',()=>{
  const result=parseExcelRows([
    ['Documento','Fecha','Folio','Cliente','Total'],
    ['Ticket','07/11/2026','101','Ana Rivera','-$ 10,400.00'],
    ['Ticket','07/11/2026','102','Ana Rivera',-30],
    ['Ticket','07/11/2026','103','Ana Rivera','$ 0.00'],
    ['Ticket','07/11/2026','104','Ana Rivera','- sin total'],
    ['Ticket','07/11/2026','105','Ana Rivera','$ 7,172.00']
  ]);
  assert.deepEqual(result.omittedTotals,{negative:2,zero:1});
  assert.deepEqual(result.issues,[{row:'Fila 5',message:'Importe inválido.'}]);
  assert.deepEqual(result.rows,[{date:'2026-11-07',folio:'105',name:'Ana Rivera',amount:7172}]);
});
test('Conserva un solo ticket cancelado cuando el positivo y el negativo llevan X',()=>{
  const result=parseExcelRows([
    ['Documento','Fecha','Folio','Cliente','Est','Total'],
    ['Ticket','06/11/2026','31646','Ana Rivera','X','-$ 10,400.00'],
    ['Ticket','05/11/2026','31646','Ana Rivera','X','$ 10,400.00'],
    ['Ticket','05/11/2026','31501','Rosa Pérez','V','$ 3,450.00'],
    ['Ticket','06/11/2026','31501','Rosa Pérez','X','-$ 3,450.00'],
    ['Ticket','05/11/2026','31502','Rosa Pérez','X','$ 2,500.00'],
    ['Ticket','06/11/2026','31502','Rosa Pérez','X','-$ 1,500.00']
  ]);
  assert.equal(result.issues.length,2);
  assert.ok(result.issues.every(i=>i.message.includes('Cancelación sin Ticket positivo X')));
  assert.deepEqual(result.omittedTotals,{negative:2,zero:0});
  assert.deepEqual(result.rows.map(sale=>[sale.folio,sale.amount,sale.cancellation??null]),[
    ['31646',10400,{date:'2026-11-06',amount:-10400}],['31501',3450,null],['31502',2500,null]
  ]);
});
test('Convierte fecha numérica y diferencia los calendarios de Excel',()=>{
  assert.equal(dateValue(2),'1900-01-01');
  assert.equal(dateValue(2,true),'1904-01-03');
  assert.throws(()=>dateValue('2026-02-31'),/Fecha inválida/);
});
test('PDF reconoce cliente, folio, fecha y total con miles; reporta renglones no identificados',()=>{
  const result=parsePdfLines([
    'Ticket 07/12/2026 1010 María Álvarez $1,250.50',
    'Ticket 07/12/2026 1011 $230.00',
    'Ticket07/12/20261012Público en General$3,000.00',
    'Factura 07/12/2026 1013 María Álvarez $250.50'
  ]);
  assert.deepEqual(result.rows,[
    {date:'2026-12-07',folio:'1010',name:'María Álvarez',amount:1250.50},
    {date:'2026-12-07',folio:'1012',name:'Público en General',amount:3000}
  ]);
  assert.equal(result.issues[0].row,'Línea 2');
});
test('PDF agrupa las columnas de una misma línea extraída',()=>{
  const item=(str,x,y)=>({str,transform:[1,0,0,1,x,y]});
  assert.deepEqual(linesFromPage([item('$1.00',120,100),item('Ticket',20,100),item('Encabezado',30,130)]),
    ['Encabezado','Ticket $1.00']);
});
