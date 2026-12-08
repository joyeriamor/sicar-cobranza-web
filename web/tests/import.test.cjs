'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseExcelRows,parsePdfLines,dateValue,linesFromPage}=require('../import.js');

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
