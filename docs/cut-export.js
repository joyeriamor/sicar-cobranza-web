'use strict';

const cutColumns=[
 ['A',12.2],['B',12.5],['C',15.7],['D',43.7],['E',16.7,true],['F',18.3,true],['G',18.3,true],
 ['H',14.8,true],['I',18.5],['J',24.8],['K',15.5],['L',15.3],['M',16.5],['N',18,true],
 ['O',17.5,true],['P',27.5],['Q',29.2],['R',20.3],['S',13.3]
];
const cutHeadings={B:'CRED. CONSI',C:'FOLIO',D:'NOMBRE',F:'CONSIGNA',I:'PAGO C',J:'COM C',K:'TOTAL',
 L:'ESPECIAL',M:'COM',P:'TOTAL',Q:'TOTAL GENERAL',R:'PENDIENTE',S:'COMISIÓN'};
const cutMoney='#,##0.00;[Red](#,##0.00);"-"';
const cutColor={cyan:'00B0F0',red:'FF0000',grid:'000000'};
const roundMoney=value=>Math.round(value*100)/100;
const cutLine=(kind,values={},formulas={})=>({kind,values,formulas});

function buildCutExport(group,advisorCommission=null){
 const close=ledger.closings.find(c=>c.group===group.id);
 const summary=close?.report||AmorWorkflow.summary(ledger,group.id);
 const advisor=ledger.advisors.find(a=>a.id===group.advisor);
 const operations=new Map(ledger.operations.map(o=>[o.sale,o]));
 const paymentTotals=new Map(),paymentTypes=new Map(),salesWithPayments=new Set();
 for(const payment of ledger.payments){
  salesWithPayments.add(payment.sale);
  if(payment.group===group.id){
   paymentTotals.set(payment.sale,(paymentTotals.get(payment.sale)||0)+Number(payment.amount));
   if(payment.tipo)paymentTypes.set(payment.sale,payment.tipo);
  }
 }
 const absences=new Map(ledger.absences.filter(a=>a.group===group.id).map(a=>[a.sale,a]));
 const detail=sales.filter(s=>operations.get(s.id)?.group===group.id||absences.has(s.id)||paymentTotals.has(s.id)||s.informativeGroup===group.id)
  .sort((a,b)=>String(a.date).localeCompare(String(b.date))||a.id-b.id);
 const commissionsBySale=new Map(ledger.commissions
  .filter(c=>c.paid&&(c.paidGroup??c.group)===group.id&&c.group===group.id&&c.sale).map(c=>[c.sale,c.amount]));
 const recoveries=ledger.recoveries.filter(r=>r.group===group.id&&!r.pending);
 const pendingRecoveries=ledger.recoveries.filter(r=>r.group===group.id&&r.pending);
 const differences=ledger.differences.filter(d=>d.group===group.id);
 const enrollments=ledger.enrollments.filter(i=>i.group===group.id);
 const date=close?.date||group.date;
 const folios=detail.map(s=>s.folio);
 const rows=[
  cutLine('plain',{A:group.name.split(' - ')[0],B:group.name.split(' - ')[1],I:'RECUPERACION'}),
  cutLine('plain',{D:folios[0],E:'FOLIO A FINAL',F:folios.at(-1),I:'NOMBRE',J:'FOLIO',K:'CONSIGNA'}),
  ...Array.from({length:3},(_,i)=>{const r=recoveries[i];return cutLine('plain',
   {I:r?.name,J:r?.folio,K:r?.amount,...(i===2?{Q:'PENDIENTE'}:{})});}),
  cutLine('title',{D:group.name,L:groupDate(date),P:'ASESOR:',Q:advisor?.name}),
  cutLine('heading',cutHeadings)
 ];
 for(const [i,sale] of detail.entries()){
  if(isInformativeSale(sale)&&sale.informativeGroup===group.id){
   rows.push(cutLine('detail',{A:i+1,B:informativeType(sale),C:sale.folio,D:sale.name,F:sale.amount,
    I:0,J:0,K:0,L:0,M:0,N:0,O:0,P:0,Q:sale.cancelledOn?'CANCELADO':'INFORMATIVO',R:0}));
   continue;
  }
  const candidate=operations.get(sale.id);
  const operation=candidate?.group===group.id?candidate:null,absence=absences.get(sale.id),n=rows.length+1;
  const type=candidate?.tipo??paymentTypes.get(sale.id);
  const cancelled=!!sale.cancelledOn,informative=AmorRules.informativos.includes(type);
  const amount=informative?0:roundMoney(salesWithPayments.has(sale.id)?paymentTotals.get(sale.id)??0:operation?.pagoCliente??0);
  const pending=cancelled?0:absence?.balance??operation?.saldo??(paymentTotals.has(sale.id)?0:sale.amount);
  const commission=commissionsBySale.get(sale.id)??0;
  const mixed=type==='Especial/Consigna';
  const consignment=['Consigna','Consigna/PXC'].includes(type);
  const part=mixed&&candidate?.montoBase?candidate.input.consigna/candidate.montoBase:Number(consignment);
  const consignmentPay=roundMoney(amount*part),consignmentFee=roundMoney(commission*part);
  const specialPay=roundMoney(amount-consignmentPay),specialFee=roundMoney(commission-consignmentFee);
  const state=cancelled?'CANCELADO':absence?'NO LLEGÓ':pending>0&&amount===0?'PENDIENTE':'';
  const statusInTotal=!!state&&amount===0&&commission===0;
  const creditFolio=type==='Especial'&&(operation||paymentTotals.has(sale.id))?sale.folio:operation?.creditNoteFolio;
  rows.push(cutLine('detail',{
   A:i+1,B:creditFolio||(state&&state!=='PENDIENTE'?state:operation?.tipo),C:sale.folio,D:sale.name,E:operation?.nota,F:sale.amount,
   G:operation?.montoNeto,H:operation?.gananciaVendedora,I:consignmentPay,J:consignmentFee,K:roundMoney(consignmentPay-consignmentFee),
   L:specialPay,M:specialFee,N:amount,O:commission,P:roundMoney(specialPay-specialFee),
   Q:statusInTotal?state:roundMoney(amount-commission),R:pending
  },{K:`I${n}-J${n}`,N:`I${n}+L${n}`,O:`J${n}+M${n}`,P:`L${n}-M${n}`,...(statusInTotal?{}:{Q:`K${n}+P${n}`})}));
 }
 const detailEnd=rows.length;
 const detailRows=rows.slice(7);
 const totals={},formulas={};
 for(const key of 'IJKLMNOPQR'){
  totals[key]=roundMoney(detailRows.reduce((sum,r)=>sum+(Number(r.values[key])||0),0));
  if(detailEnd>=8)formulas[key]=`SUM(${key}8:${key}${detailEnd})`;
 }
 rows.push(cutLine('total',totals,formulas));
 // These values come from the same authorized database calculation as
 // Administración, including the .exe's rates, expenses and adjustments.
 if(advisorCommission){
  const n=rows.length+1;
  rows.push(cutLine('advisor-commission',{
   K:advisorCommission.consigna,P:advisorCommission.especial,Q:advisorCommission.total
  },{Q:`K${n}+P${n}`}));
 }
 const paid=reportRows('pagadas').filter(r=>r.group===group.id);
 rows.push(cutLine('plain'),cutLine('commission',{D:'COMISIONES PAGADAS',K:totals.J,P:totals.M,Q:totalPaidCommissions(paid)}),cutLine('plain'));
 const tableSection=(title,items)=>rows.push(cutLine('section',{D:title}),...items.map(item=>cutLine('aux',item)),cutLine('plain'));
 if(pendingRecoveries.length)tableSection('PENDIENTES RECUPERADOS',pendingRecoveries.map(r=>({
  C:r.folio,D:r.name,I:r.amount,K:r.originGroup,L:r.method,R:r.balance
 })));
 if(recoveries.length>3)tableSection('RECUPERACION',recoveries.slice(3).map(r=>({C:r.folio,D:r.name,I:r.amount})));
 for(const [title,uses] of [
  ['GARANTIA',['Garantía']],['PXC',['PXC']],['BXINV',['Bono Invitada']],
  ['BONO DE CASA',['Bono de Casa']],['OTROS CONCEPTOS',[]]
 ]){
  const items=differences.filter(d=>uses.length?uses.includes(d.tipo):!['Garantía','PXC','Bono Invitada','Bono de Casa'].includes(d.tipo));
  if(uses.length||items.length)tableSection(title,items.map(d=>({
   C:d.folio,D:d.name,I:d.amount,J:d.paid,K:d.difference,L:uses.length?undefined:d.tipo
  })));
 }
 // All overdue entries affect the accounting total, even if not marked paid.
 const overdue=ledger.overdue.filter(c=>c.group===group.id);
 if(overdue.length)tableSection('COMISIONES ATRASADAS',overdue.map(c=>({C:c.folio,D:c.name,J:c.amount,L:c.paidAt||c.paid?undefined:'Pendiente de pago'})));
 rows.push(cutLine('section',{D:'CONTRATOS',K:'GASTOS'}));
 const expenses=close?.expenses||[];
 for(let i=0;i<Math.max(enrollments.length,expenses.length,1);i++){
  const item=enrollments[i],expense=expenses[i];
  rows.push(cutLine('aux',{D:item?.name,I:item?group.name:undefined,J:item?.amount,K:expense?.concept,M:expense?.monto}));
 }
 const difference=close?.difference;
 rows.push(
  cutLine('section',{D:`CORTE POR: ${group.closedBy||''}`,I:'IMPORTE'}),
  cutLine('receipt',{D:group.name,I:close?.esperado??summary.total}),
  cutLine('receipt',{D:'ENTREGÓ',I:close?.totalEntregado,K:'DEPOSITO',M:close?.deposit}),
  cutLine('difference',{D:difference==null?'DIFERENCIA':difference>0?'DIFERENCIA FALTANTE':difference<0?'DIFERENCIA SOBRANTE':'SIN DIFERENCIA',
   I:difference,K:'EFECTIVO ENTREGADO',M:close?.cash})
 );
 // El total permanece en el cuadre; las referencias se imprimen debajo,
 // en dos columnas visibles, conservando los folios como texto.
 if(close){
  const deposits=close.deposits??(Number(close.deposit)>0?[{folio:'SIN FOLIO (ANTERIOR)',monto:close.deposit}]:[]);
  if(deposits.length){
   rows.push(cutLine('deposit-heading',{K:'FOLIO DEPÓSITO',M:'MONTO'}),
    ...deposits.map(d=>cutLine('deposit',{K:String(d.folio),M:Number(d.monto)})),
    cutLine('deposit-total',{K:'TOTAL DEPÓSITOS',M:close.deposit}));
  }
 }
 return rows;
}

function cutCellStyle(row,key){
 const mode=row.kind;
 const bordered=['deposit-heading','deposit','deposit-total'].includes(mode)&&['K','M'].includes(key)||['heading','detail'].includes(mode)&&key!=='S'||['receipt','difference'].includes(mode)&&['D','I'].includes(key);
 const bold=['heading','title','section','commission','advisor-commission','deposit-heading','deposit-total'].includes(mode)||mode==='detail'&&['A','N','O'].includes(key);
 const fill=mode==='detail'&&key==='O'?'cyan':mode==='advisor-commission'&&key==='Q'?'red':
  mode==='aux'&&key==='I'&&typeof row.values.I==='number'?'cyan':'';
 const value=row.values[key];
 const currency=typeof value==='number'&&key!=='A';
 const align=mode==='heading'&&key!=='D'||['B','C'].includes(key)&&mode==='detail'?'center':currency?'right':'left';
 return {bordered,bold,fill,currency,align};
}
const mergesCutCashLabel=row=>row.kind==='difference'||row.kind.startsWith('deposit');

async function cutExcel(rows){
 const ExcelJS=await AmorImport.loadExcel();
 const book=new ExcelJS.Workbook();
 book.creator='SICAR Cobranza';
 const sheet=book.addWorksheet('Corte',{
  pageSetup:{paperSize:9,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'6:7',
   margins:{left:.7,right:.7,top:.75,bottom:.75,header:.3,footer:.3}},
  views:[{showGridLines:false}]
 });
 const edge={style:'thin',color:{argb:'FF'+cutColor.grid}};
 for(const [key,width,hidden] of cutColumns){
  const column=sheet.getColumn(key);column.width=width;column.hidden=!!hidden;
 }
 for(const [i,row] of rows.entries()){
  sheet.getRow(i+1).height=row.kind==='title'?20.5:18;
  for(const [key] of cutColumns){
   const cell=sheet.getCell(key+(i+1)),style=cutCellStyle(row,key),value=row.values[key];
   cell.value=row.formulas[key]?{formula:row.formulas[key],result:value}:value??null;
   cell.font={name:'Calibri',size:14,bold:style.bold};
   cell.alignment={horizontal:style.align,vertical:'middle',shrinkToFit:true};
   if(style.currency)cell.numFmt=style.fill==='red'?'#,##0.00;(#,##0.00);"-"':cutMoney;
   if(style.bordered)cell.border={top:edge,left:edge,right:edge,bottom:edge};
   if(style.fill)cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF'+cutColor[style.fill]}};
  }
  if(mergesCutCashLabel(row))sheet.mergeCells(`K${i+1}:L${i+1}`);
 }
 sheet.pageSetup.printArea=`A1:S${rows.length}`;
 return new Blob([await book.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

let pdfLibrary;
function loadSicarPdf(){
 if(window.jspdf?.jsPDF)return Promise.resolve(window.jspdf.jsPDF);
 pdfLibrary??=new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src='https://cdn.jsdelivr.net/npm/jspdf@4.2.1/dist/jspdf.umd.min.js';
  script.integrity='sha384-qovJwSBbRDPP5cEjCp8S0UP66wrvnjaa60XMOGzTNanrThcrGfXfnZkvgY8N1KT3';
  script.crossOrigin='anonymous';
  script.onload=()=>window.jspdf?.jsPDF?resolve(window.jspdf.jsPDF):reject(new Error('No se pudo iniciar la exportación a PDF.'));
  script.onerror=()=>reject(new Error('No se pudo cargar la exportación a PDF.'));
  document.head.append(script);
 }).catch(error=>{pdfLibrary=undefined;throw error;});
 return pdfLibrary;
}

async function cutPdf(rows){
 const PDF=await loadSicarPdf();
 const doc=new PDF({orientation:'landscape',unit:'pt',format:'a4',compress:true});
 const visible=cutColumns.filter(([, ,hidden])=>!hidden);
 const marginX=.7*72,marginY=.75*72;
 const scale=(doc.internal.pageSize.getWidth()-2*marginX)/visible.reduce((sum,[,width])=>sum+width*5.4,0);
 const height=doc.internal.pageSize.getHeight();
 const font=14*scale,rowHeight=18*scale;
 let y=marginY;
 const format=new Intl.NumberFormat('es-MX',{minimumFractionDigits:2,maximumFractionDigits:2});
 function draw(row){
  const h=row.kind==='title'?20.5*scale:rowHeight;
  let x=marginX;
  let skip=false;
  for(const [key,widthUnits] of visible){
   if(skip){skip=false;continue;}
   const merged=key==='K'&&mergesCutCashLabel(row);
   const width=(widthUnits+(merged?cutColumns.find(([letter])=>letter==='L')[1]:0))*5.4*scale;
   skip=merged;
   const style=cutCellStyle(row,key);
   if(style.fill){doc.setFillColor('#'+cutColor[style.fill]);doc.rect(x,y,width,h,'F');}
   if(style.bordered){doc.setDrawColor(0);doc.setLineWidth(.42);doc.rect(x,y,width,h);}
   const value=row.values[key];
   if(value!==undefined&&value!==null&&value!==''){
    const text=style.currency?value===0?'-':value<0?'('+format.format(-value)+')':format.format(value):String(value);
    doc.setFont('helvetica',style.bold?'bold':'normal');doc.setFontSize(font);
    doc.setTextColor(style.currency&&value<0&&style.fill!=='red'?'#9E1515':'#000000');
    const padding=2.5,available=width-padding*2;
    const realWidth=doc.getTextWidth(text);
    if(realWidth>available)doc.setFontSize(font*available/realWidth);
    const at=style.align==='center'?x+width/2:style.align==='right'?x+width-padding:x+padding;
    doc.text(text,at,y+h/2,{align:style.align,baseline:'middle'});
   }
   x+=width;
  }
  y+=h;
 }
 for(const [i,row] of rows.entries()){
  const following=rows[i+1]?.kind;
  const needed=rowHeight*(['section','deposit-heading'].includes(row.kind)&&following?2:row.kind==='receipt'&&following==='receipt'?3:1);
  if(y+needed>height-marginY){
   doc.addPage();y=marginY;
   draw(rows[5]);draw(rows[6]);
  }
  draw(row);
 }
 return doc.output('blob');
}

function downloadSicarFile(blob,filename){
 const link=document.createElement('a'),url=URL.createObjectURL(blob);
 link.href=url;
 link.download=filename;
 document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),1000);
}

async function exportCutFile(id,format){
 const group=ledger.groups.find(g=>g.id===id);
 if(!group||!canViewWorkGroup(id)||!ledger.closings.some(c=>c.group===id))throw new Error('El reporte estará disponible al cerrar el corte.');
 if(!window.AmorRemote?.live)throw new Error('Inicia sesión para descargar el corte.');
 const commission=await window.AmorRemote.cutAdvisorCommission(group.id);
 if(!canViewWorkGroup(id))throw new Error('El contexto de trabajo cambió.');
 const rows=buildCutExport(group,commission);
 const blob=format==='pdf'?await cutPdf(rows):await cutExcel(rows);
 downloadSicarFile(blob,`Corte_${group.name.replace(/[^\p{L}\p{N} -]+/gu,'_').trim()}_${group.id}.${format}`);
 toast('Corte descargado.');
}
