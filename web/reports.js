'use strict';
const reportColumns={
  general:['Fecha de venta','Asesor','Grupo','Corte','Folio','Cliente','Modalidad','Venta','Cobrado','Saldo','Estado','Fecha de cancelación','Último corte sin asistencia'],
  cobros:['Fecha de venta','Grupo','Asesor','Folio','Cliente','Modalidad','Venta','Nota de crédito','Neto','Base','Ganancia','Ajuste','Acumulado','Saldo','Estado','Comisión promotora','Efectivo cobrado','Fecha de registro'],
  abonos:['Fecha','Grupo','Asesor','Folio','Cliente','Tipo','Forma de pago','Importe','Observaciones'],
  comisiones:['Fecha','Grupo','Asesor','Folio','Cliente','Concepto','Importe','Estado','Fecha de pago'],
  pagadas:['Fecha de pago','Corte que pagó','Asesor','Grupo de origen','Folio / Referencia','Cliente','Concepto','Comisión pagada'],
  operaciones:['Fecha','Grupo','Asesor','Folio / Referencia','Cliente','Concepto','Importe','Pago','Diferencia','Detalle'],
  cierres:['Fecha','Grupo','Asesor','Importe del corte','Gastos','Efectivo','Depósitos','Diferencia','Estado','Total entregado']
};
const reportTitles={general:'General de folios',cobros:'Cobranza',abonos:'Abonos y correcciones',comisiones:'Comisiones',pagadas:'Comisiones pagadas',operaciones:'Operaciones auxiliares',cierres:'Arqueos y cierres'};
const reportState={kind:'general',group:'',advisor:'',from:'',to:'',query:'',status:'',cut:'',page:1,concept:'',module:'',dateBasis:'venta',sale:''};
const reportPageSize=100;
function clearReportFilters(){
  const paidReport=location.hash.split('?')[0]==='#comisiones-pagadas';
  const range=location.hash==='#comisiones-pagadas?periodo=mes'?reportMonth():{from:'',to:''};
  Object.assign(reportState,{kind:paidReport?'pagadas':'general',group:'',advisor:'',...range,query:'',status:'',cut:'',page:1,concept:'',module:'',dateBasis:'venta',sale:''});
}
function resetReportWorkspace(){
  Object.assign(reportState,{group:'',advisor:'',page:1,sale:'',query:''});
}
const reportDate=value=>!value?'':/^\d{4}-\d{2}-\d{2}$/.test(value)?value:
  new Date(value).toLocaleDateString('en-CA',{timeZone:'America/Mexico_City'});
const reportDay=value=>reportDate(value).split('-').reverse().join('/');
const reportMoment=value=>value?new Date(value).toLocaleString('es-MX',{timeZone:'America/Mexico_City'}):'';
function reportMonth(now=new Date()){
  const to=reportDate(now);
  return {from:to.slice(0,7)+'-01',to};
}
const reportStatus=kind=>({general:['Pendiente','No llegó','Con abonos','Liquidado','Informativo','Cancelado'],
  cobros:['Pendiente','Con abonos','Liquidado','Informativo','Sin registro','Sin abono','Dev. Todo','No llegó','Cancelado'],comisiones:['Pendiente','Seleccionada','Pagada'],
  cierres:['Cuadrado','Faltante','Sobrante']})[kind]||[];

function generalReportRows(groupIndex,advisorIndex){
  const operations=new Map(ledger.operations.map(o=>[o.sale,o]));
  const currentAbsences=new Set(ledger.absences.filter(a=>groupIndex.get(a.group)?.open&&
    (!operations.has(a.sale)||operations.get(a.sale).group===a.group)).map(a=>a.sale));
  const lastAbsence=new Map();
  for(const absence of ledger.absences){
    const group=groupIndex.get(absence.group),prior=lastAbsence.get(absence.sale);
    if(group&&(!prior||String(group.closedAt||group.date||'')>String(prior.closedAt||prior.date||'')||(String(group.closedAt||group.date||'')===String(prior.closedAt||prior.date||'')&&group.id>prior.id)))lastAbsence.set(absence.sale,group);
  }
  return sales.map(s=>{
    const operation=operations.get(s.id),absence=lastAbsence.get(s.id),group=groupIndex.get(operation?.group??s.informativeGroup);
    const cut=(group||absence)?.open===false?'cerrado':'pendiente';
    const cutLabel=group?group.open?'Abierto':'Cerrado':absence?(absence.open?'Abierto sin cobro':'Cerrado sin cobro'):'Sin grupo';
    const applied=operation?.pagoCliente??0;
    const amount=isInformativeSale(s)||AmorRules.informativos.includes(operation?.tipo)?0:applied,balance=s.cancelledOn||isInformativeSale(s)?0:operation?.saldo??s.amount;
    const state=s.cancelledOn?'Cancelado':isInformativeSale(s)?'Informativo':balance===0?'Liquidado':(currentAbsences.has(s.id)||!operation&&absence)?'No llegó':applied>0?'Con abonos':'Pendiente';
    return {group:(group||absence)?.id,advisor:s.advisor||group?.advisor,date:reportDate(s.date),state,cut,amount,balance,
      cells:[reportDay(s.date),advisorIndex.get(s.advisor||group?.advisor)||'',group?groupCaption(group):'',cutLabel,
        s.folio,s.name,isInformativeSale(s)?informativeType(s):operation?.tipo||'',s.amount,amount,balance,state,reportDay(s.cancelledOn),absence?groupCaption(absence):'']};
  });
}

function reportRows(kind){
  const saleIndex=new Map(sales.map(s=>[s.id,s]));
  const groupIndex=new Map(ledger.groups.map(g=>[g.id,g]));
  const advisorIndex=new Map(ledger.advisors.map(a=>[a.id,a.name]));
  if(kind==='general')return generalReportRows(groupIndex,advisorIndex);
  const row=(entry,fields,state='')=>{
    const group=groupIndex.get(entry.group);
    const advisor=group?.advisor||'';
    return {group:entry.group,advisor,date:reportDate(entry.date),state,sale:entry.sale,
      cells:[reportMoment(entry.date),group?.name||'',advisorIndex.get(advisor)||'',...fields]};
  };
  const reference=entry=>[entry.folio||saleIndex.get(entry.sale)?.folio||'',entry.name||saleIndex.get(entry.sale)?.name||''];
  if(kind==='cobros'){
    const operations=new Map(ledger.operations.map(o=>[o.sale,o]));
    const absences=new Set(ledger.absences.map(a=>a.sale));
    return sales.map(s=>{
      const o=operations.get(s.id),group=groupIndex.get(o?.group??s.informativeGroup),informative=isInformativeSale(s);
      const applied=o?.pagoCliente??0;
      const cash=informative||AmorRules.informativos.includes(o?.tipo)?0:applied;
      const remaining=s.cancelledOn||informative?0:o?.saldo??s.amount;
      const returned=o&&['Consigna','Consigna/PXC','Especial','Especial 60%'].includes(o.tipo)&&o.nota>0&&o.nota>=s.amount-1;
      const state=s.cancelledOn?'Cancelado':informative?'Informativo':returned?'Dev. Todo':!o?(absences.has(s.id)?'No llegó':'Sin registro'):
        remaining===0?'Liquidado':applied>0?'Con abonos':AmorRules.informativos.includes(o.tipo)?'Sin abono':'Pendiente';
      const ventaDate=reportDate(s.date),recordDate=reportDate(o?.date??s.informativeAt),concept=informative?informativeType(s):o?.tipo||'';
      return {group:o?.group??s.informativeGroup,advisor:s.advisor||group?.advisor,date:ventaDate,recordDate,state,sale:s.id,concept,amount:cash,balance:returned?0:remaining,
        cells:[reportDay(ventaDate),group?groupCaption(group):'',advisorIndex.get(s.advisor||group?.advisor)||'',s.folio,s.name,concept,s.amount,
          o?.nota??0,o?.montoNeto??s.amount,o?.montoBase??0,o?.gananciaVendedora??0,o?.ajuste??0,applied,returned?0:remaining,state,o?.comisionPromotora??0,cash,reportMoment(o?.date??s.informativeAt)]};
    });
  }
  if(kind==='abonos')return ledger.payments.map(p=>row(p,[...reference(p),p.correction?'Corrección':'Abono',p.method,p.amount,p.notes]));
  if(kind==='comisiones')return ledger.commissions.map(c=>{
    const state=c.paid?'Pagada':c.selected?'Seleccionada':'Pendiente';
    return row(c,[...reference(c),c.tipo,c.amount,state,reportMoment(c.paidAt)],state);
  });
  if(kind==='pagadas'){
    const paidRow=(c,group,origin,concept)=>{
      const date=reportDate(c.paidAt);
      const advisor=groupIndex.get(group)?.advisor||'';
      return {group,advisor,date,paidAt:c.paidAt,amount:c.amount,cells:[reportMoment(c.paidAt),
        groupIndex.has(group)?groupCaption(groupIndex.get(group)):`#${group}`,advisorIndex.get(advisor)||'',
        origin,c.folio,c.name,concept,c.amount]};
    };
    const represented=new Map(),visibleIds=new Set();
    const linkedPayments=new Map(ledger.overdue.filter(c=>c.linkedCommission&&c.paidAt).map(c=>[String(c.linkedCommission),c]));
    const paymentKey=(c,group)=>JSON.stringify([group,c.paidAt,c.folio,c.name,AmorRules.centavos(c.amount)]);
    const rows=commissionRows().filter(c=>c.paid&&c.paidAt).map(c=>{
      visibleIds.add(String(c.id));
      const group=c.paidGroup??c.group;
      const receipt=linkedPayments.get(String(c.id));
      const payment=receipt?{...c,folio:receipt.folio}:c;
      if(c.paidGroup&&c.paidGroup!==c.group){
        const key=paymentKey(payment,group);
        represented.set(key,(represented.get(key)||0)+1);
      }
      return paidRow(payment,group,groupIndex.has(c.group)?groupCaption(groupIndex.get(c.group)):c.groupName,c.tipo);
    });
    for(const c of ledger.overdue){
      if(!c.paidAt)continue;
      const key=paymentKey(c,c.group);
      if(c.linkedCommission&&visibleIds.has(String(c.linkedCommission))){
        if(represented.get(key))represented.set(key,represented.get(key)-1);
        continue;
      }
      // Payments for prior cuts are also entered in the paying cut as an overdue expense.
      if(c.date===c.paidAt&&represented.get(key)){
        represented.set(key,represented.get(key)-1);
        continue;
      }
      rows.push(paidRow(c,c.group,'',['Comisión atrasada',c.month].filter(Boolean).join(' · ')));
    }
    return rows;
  }
  if(kind==='operaciones')return [
    ...ledger.differences.map(d=>({...row(d,[...reference(d),d.tipo,d.amount,d.paid,d.difference,d.notes]),concept:d.tipo,module:'Diferencias'})),
    ...ledger.recoveries.map(r=>({...row(r,[...reference(r),r.pending?'Recuperación pendiente':'Recuperación',r.amount,'','',[r.tipo,r.month,r.originGroup,r.method,r.notes].filter(Boolean).join(' · ')]),concept:r.pending?'Recuperación pendiente':'Recuperación',module:'Recuperaciones'})),
    ...ledger.enrollments.map(i=>({...row(i,[...reference(i),'Inscripción',i.amount,'','','']),concept:'Inscripción',module:'Contratos'})),
    ...ledger.overdue.map(c=>({...row(c,[...reference(c),'Comisión atrasada',c.amount,'','',[c.month,c.paid?'Pagada':'Pendiente'].join(' · ')]),concept:'Comisión atrasada',module:'Comisiones atrasadas'}))
  ];
  return ledger.closings.map(c=>{
    const state=c.difference===0?'Cuadrado':c.difference<0?'Sobrante':'Faltante';
    return row(c,[c.report.total,c.totalGastos,c.cash,c.deposit,c.difference,state,c.totalEntregado],state);
  });
}
function totalPaidCommissions(rows){
  return rows.reduce((sum,row)=>sum+AmorRules.centavos(row.amount),0)/100;
}

function generalReportTotals(rows){
  return rows.reduce((acc,row)=>{
    acc.paid+=Math.round(Number(row.amount)*100);
    acc.balance+=Math.round(Number(row.balance)*100);
    acc.cancelled+=Number(row.state==='Cancelado');
    return acc;
  },{paid:0,balance:0,cancelled:0});
}

function selectReports(){
  const r=reportState;
  const advisor=operatorWorkspace()?workAdvisorId:r.advisor;
  if(operatorWorkspace()&&!advisor)return [];
  const dateOf=row=>r.kind==='cobros'&&r.dateBasis==='registro'?row.recordDate:row.date;
  return reportRows(r.kind).filter(row=>(!r.group||String(row.group)===r.group)
    &&(!advisor||row.advisor===advisor)&&(!r.from||dateOf(row)>=r.from)&&(!r.to||dateOf(row)<=r.to)
    &&(r.kind!=='general'||!r.cut||row.cut===r.cut)
    &&(!['cobros','operaciones'].includes(r.kind)||!r.concept||row.concept===r.concept)
    &&(r.kind!=='operaciones'||!r.module||row.module===r.module)
    &&(r.kind!=='abonos'||!r.sale||String(row.sale)===r.sale)
    &&(!r.status||row.state===r.status||(r.kind==='cobros'&&r.status==='Pendiente'&&row.state==='Con abonos'))
    &&(!r.query||normalize(row.cells.join(' ')).includes(normalize(r.query))))
    .sort((a,b)=>String(dateOf(b)||'').localeCompare(String(dateOf(a)||''))||(r.kind==='pagadas'?Date.parse(b.paidAt)-Date.parse(a.paidAt):0));

}
function reportsTable(rows){
  const cols=reportColumns[reportState.kind];
  const emphasized={general:['Cobrado','Saldo'],cobros:['Acumulado','Saldo'],cierres:['Importe del corte','Diferencia'],pagadas:['Comisión pagada']}[reportState.kind]||[];
  const wrapColumns=['Cliente','Grupo','Corte que pagó','Grupo de origen','Observaciones','Detalle'];
  const cell=(value,column)=>{
    if(column==='Estado'&&['Liquidado','Pendiente','Cancelado','No llegó','Con abonos'].includes(value))return stateBadge(value);
    if(typeof value!=='number')return esc(value??'');
    return emphasized.includes(column)?`<strong class="inline-total money">${mxn(value)}</strong>`:mxn(value);
  };
  return `<div class="table-scroll"><table class="report-table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row=>`<tr>${row.cells.map((c,i)=>`<td${wrapColumns.includes(cols[i])?' class="report-wrap"':''}>${cell(c,cols[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${rows.length?'':'<p class="empty">No hay movimientos con estos filtros.</p>'}`;
}
function reportSummary(kind,rows){
  const sums=(labels)=>labels.map(label=>{
    const i=reportColumns[kind].indexOf(label);
    return [label,rows.reduce((total,row)=>total+Math.round(Number(row.cells[i]||0)*100),0)/100];
  });
  if(kind==='cobros')return sums(['Acumulado','Efectivo cobrado','Comisión promotora','Saldo']);
  if(kind==='cierres')return sums(['Importe del corte','Gastos','Efectivo','Depósitos','Total entregado','Diferencia']);
  if(kind==='operaciones')return ['Contratos','Comisiones atrasadas','Recuperaciones','Diferencias'].map(module=>[module,rows.filter(row=>row.module===module).reduce((total,row)=>total+Math.round(Number(row.cells[module==='Diferencias'?7:6]||0)*100),0)/100]);
  if(kind==='abonos'||kind==='comisiones')return sums(['Importe']);
  return [];
}
function detailedReportsView(){
  const r=reportState,rows=selectReports();
  const general=r.kind==='general';
  const paymentsReport=r.kind==='pagadas';
  const operator=operatorWorkspace();
  const advisor=ledger.advisors.find(a=>a.id===workAdvisorId);
  if(operator&&!advisor)return head('Reportes','Selecciona un asesor para consultar sus folios y movimientos.')
    +'<p class="empty"><button type="button" class="button secondary" data-open-work>Seleccionar asesor</button></p>';
  const paidTotal=paymentsReport?totalPaidCommissions(rows):0;
  const pageCount=Math.max(1,Math.ceil(rows.length/reportPageSize));
  const currentPage=Math.min(r.page,pageCount);
  const offset=(currentPage-1)*reportPageSize;
  const visible=rows.slice(offset,offset+reportPageSize);
  const options=(list,value)=>list.map(([id,text])=>`<option value="${esc(id)}" ${value===String(id)?'selected':''}>${esc(text)}</option>`).join('');
  const groups=ledger.groups.filter(g=>!operator||g.advisor===advisor.id);
  const unit=general?(rows.length===1?'folio':'folios'):(rows.length===1?'movimiento':'movimientos');
  const totals=general&&rows.length?generalReportTotals(rows):null;
  const accumulated=reportSummary(r.kind,rows);
  const concepts=r.kind==='cobros'?AmorRules.tipos:r.kind==='operaciones'?[...new Set(reportRows('operaciones').filter(row=>!operator||row.advisor===advisor.id).map(row=>row.concept))].sort():[];
  const statusNames=r.kind==='cobros'?{Liquidado:'Liquidado (Pagado)',Pendiente:'Pendiente de pago'}:{};
  const fromLabel=paymentsReport?'Pago desde':general||r.kind==='cobros'&&r.dateBasis==='venta'?'Venta desde':r.kind==='cobros'?'Registro desde':'Desde';
  const toLabel=fromLabel==='Desde'?'Hasta':fromLabel.replace('desde','hasta');
  return head('Reportes','Consulta movimientos por grupo, asesor, fecha, cliente o folio.')
    +`<section class="panel report-card"><form id="report-filters"><div class="form-grid">
      <label>Reporte<select name="kind">${options(Object.entries(reportTitles),r.kind)}</select></label>
      ${operator?`<label>Asesor de trabajo<input value="${esc(advisorCaption(advisor))}" readonly></label>`:
        `<label>Asesor<select name="advisor"><option value="">Todos</option>${options(ledger.advisors.map(a=>[a.id,advisorCaption(a)]),r.advisor)}</select></label>`}
      <label>${paymentsReport?'Corte que pagó':'Grupo'}<select name="group"><option value="">Todos</option>${options(groups.map(g=>[g.id,groupCaption(g)]),r.group)}</select></label>
      ${general?`<label>Corte<select name="cut">${options([['','Todos'],['pendiente','Pendientes de corte'],['cerrado','Cortes cerrados']],r.cut)}</select></label>`:''}
      ${paymentsReport?'':`<label>Estado<select name="status"><option value="">Todos</option>${options(reportStatus(r.kind).map(s=>[s,statusNames[s]||s]),r.status)}</select></label>`}
      ${r.kind==='operaciones'?`<label>Módulo<select name="module"><option value="">Todos</option>${options(['Contratos','Comisiones atrasadas','Recuperaciones','Diferencias'].map(m=>[m,m]),r.module)}</select></label>`:''}
      ${concepts.length?`<label>${r.kind==='cobros'?'Modalidad':'Concepto'}<select name="concept"><option value="">Todos</option>${options(concepts.map(c=>[c,c]),r.concept)}</select></label>`:''}
      ${r.kind==='cobros'?`<label>Fecha a consultar<select name="dateBasis">${options([['venta','Fecha de venta'],['registro','Fecha de registro del cobro']],r.dateBasis)}</select></label>`:''}
      ${r.kind==='abonos'&&r.sale?`<input type="hidden" name="sale" value="${esc(r.sale)}"><button type="button" class="button secondary" data-clear-folio-history>Ver todos los abonos</button>`:''}
      <label>${fromLabel}<input name="from" type="date" value="${esc(r.from)}"></label>
      <label>${toLabel}<input name="to" type="date" value="${esc(r.to)}"></label>
      <label>Cliente o folio<input name="query" maxlength="200" value="${esc(r.query)}"></label></div>
      <div class="dialog-actions"><button class="button secondary" type="submit">Aplicar filtros</button>
      <button class="button secondary" type="button" data-report-export="csv" ${rows.length?'':'disabled'}>Descargar CSV</button>
      <button class="button secondary" type="button" data-report-export="xlsx" ${rows.length?'':'disabled'}>Descargar Excel</button>
      <button class="button primary" type="button" data-report-export="pdf" ${rows.length?'':'disabled'}>Descargar PDF</button></div></form>
      <p>${rows.length} ${unit}${totals?` · ${totals.cancelled} ${totals.cancelled===1?'cancelado':'cancelados'}`:''}</p>
      ${totals?`<div class="summary-strip">${summaryTotal('Total cobrado',totals.paid/100,true)}${summaryTotal('Saldo pendiente',totals.balance/100)}</div>`:''}
      ${accumulated.length?`<div class="summary-strip">${accumulated.map(([label,amount],i)=>summaryTotal(label,amount,i===0)).join('')}</div>`:''}
      ${reportsTable(visible)}
      ${pageCount>1?`<div class="summary-strip" role="group" aria-label="Páginas del reporte">
        <button class="button secondary" data-report-page="${currentPage-1}" ${currentPage===1?'disabled':''}>Anterior</button>
        <span>${offset+1} a ${offset+visible.length} de ${rows.length}</span>
        <button class="button secondary" data-report-page="${currentPage+1}" ${currentPage===pageCount?'disabled':''}>Siguiente</button></div>`:''}
      ${paymentsReport?`<div class="summary-strip">${summaryTotal('Total pagado mostrado',paidTotal,true)}</div>`:''}</section>`;
}

function reportPdfFilters(filters){
  const advisor=ledger.advisors.find(a=>a.id===(operatorWorkspace()?workAdvisorId:filters.advisor));
  const group=ledger.groups.find(g=>String(g.id)===filters.group);
  const cut={pendiente:'Pendientes de corte',cerrado:'Cortes cerrados'}[filters.cut];
  return [
    advisor&&`Asesor: ${advisorCaption(advisor)}`,group&&`Grupo: ${groupCaption(group)}`,
    cut&&`Corte: ${cut}`,filters.module&&`Módulo: ${filters.module}`,filters.concept&&`Concepto: ${filters.concept}`,filters.status&&`Estado: ${filters.status}`,
    filters.from&&`Desde: ${reportDay(filters.from)}`,filters.to&&`Hasta: ${reportDay(filters.to)}`,
    filters.query&&`Cliente o folio: ${filters.query}`
  ].filter(Boolean).join('  |  ');
}

async function reportPdf(kind,rows,filters){
  const PDF=await loadSicarPdf();
  const title=reportTitles[kind];
  const doc=new PDF({orientation:'landscape',unit:'pt',format:'a4',compress:true});
  doc.setProperties({title:`SICAR Cobranza - ${title}`});
  const pageWidth=doc.internal.pageSize.getWidth(),pageHeight=doc.internal.pageSize.getHeight();
  const margin=25,tableWidth=pageWidth-2*margin,bottom=pageHeight-35;
  const fontSize=9,lineHeight=11.5,padding=4;
  const weights={Cliente:132,Grupo:88,'Grupo de origen':97,'Corte que pagó':100,Asesor:74,Fecha:78,
    'Fecha de venta':59,'Fecha de pago':78,'Fecha de cancelación':65,'Folio / Referencia':73,
    Observaciones:152,Detalle:126,Modalidad:76,Concepto:79,Estado:66,Ganancia:72,Acumulado:78};
  const headers=reportColumns[kind];
  const rawWidths=headers.map(label=>weights[label]??57);
  const totalWidth=rawWidths.reduce((sum,width)=>sum+width,0);
  let x=margin,y=margin,bodyStart=margin;
  const columns=headers.map((label,i)=>{
    const width=rawWidths[i]*tableWidth/totalWidth;
    const column={label,x,width};
    x+=width;
    return column;
  });
  function drawRow(cells,start,end,fill,textColor){
    const height=(end-start)*lineHeight+2*padding;
    doc.setFillColor(fill);
    doc.rect(margin,y,tableWidth,height,'F');
    doc.setTextColor(textColor);
    cells.forEach(({lines,numeric},i)=>{
      const part=lines.slice(start,end);
      if(!part.length)return;
      const column=columns[i];
      const size=numeric?Math.min(fontSize,fontSize*(column.width-2*padding)/Math.max(1,doc.getTextWidth(part[0]))):fontSize;
      doc.setFontSize(size);
      part.forEach((line,n)=>doc.text(line,column.x+(numeric?column.width-padding:padding),y+padding+fontSize+n*lineHeight,
        {align:numeric?'right':'left'}));
      doc.setFontSize(fontSize);
    });
    y+=height;
  }
  function header(first){
    y=margin;
    doc.setFont('helvetica','bold').setTextColor('#24466D').setFontSize(9.5);
    doc.text('SICAR COBRANZA',margin,y+9);
    doc.setFontSize(20);
    doc.text(title,margin,y+34);
    y+=46;
    if(first){
      doc.setFont('helvetica','normal').setTextColor('#34465B').setFontSize(9.5);
      const totals=kind==='general'?generalReportTotals(rows):null;
      const summary=[`${rows.length} registros`,totals&&`Cancelados: ${totals.cancelled}  |  Cobrado: ${mxn(totals.paid/100)}  |  Saldo pendiente: ${mxn(totals.balance/100)}`,
        kind==='pagadas'&&`Total pagado: ${mxn(totalPaidCommissions(rows))}`,...reportSummary(kind,rows).map(([label,value])=>label+': '+mxn(value))].filter(Boolean).join('  |  ');
      for(const text of [filters,summary].filter(Boolean)){
        const lines=doc.splitTextToSize(text,tableWidth);
        lines.forEach(line=>{doc.text(line,margin,y+9);y+=13;});
      }
      y+=6;
    }
    doc.setFont('helvetica','bold').setFontSize(fontSize);
    const cells=columns.map(col=>({lines:doc.splitTextToSize(col.label,col.width-2*padding)}));
    drawRow(cells,0,Math.max(...cells.map(cell=>cell.lines.length)),'#24466D','#FFFFFF');
    doc.setFont('helvetica','normal');
    bodyStart=y;
  }
  header(true);
  rows.forEach((row,index)=>{
    const cells=columns.map((column,i)=>{
      const value=row.cells[i];
      return typeof value==='number'?{lines:[mxn(value)],numeric:true}
        :{lines:doc.splitTextToSize(String(value??''),column.width-2*padding)};
    });
    const count=Math.max(1,...cells.map(cell=>cell.lines.length));
    const fill=index%2===0?'#F0F4F8':'#FFFFFF';
    if(y>bodyStart&&y+count*lineHeight+2*padding>bottom){doc.addPage();header(false);}
    for(let start=0;start<count;){
      const end=Math.min(count,start+Math.floor((bottom-y-2*padding)/lineHeight));
      drawRow(cells,start,end,fill,'#17283A');
      start=end;
      if(start<count){doc.addPage();header(false);}
    }
  });
  const pages=doc.getNumberOfPages();
  for(let page=1;page<=pages;page++){
    doc.setPage(page);
    doc.setFont('helvetica','normal').setTextColor('#34465B').setFontSize(8.5);
    doc.text(`Página ${page} de ${pages}`,pageWidth-margin,pageHeight-19,{align:'right'});
  }
  return doc.output('blob');
}

async function reportExcel(kind,rows,filters){
 const ExcelJS=await AmorImport.loadExcel(),book=new ExcelJS.Workbook();
 book.creator='SICAR Cobranza';
 const sheet=book.addWorksheet('Reporte',{views:[{state:'frozen',ySplit:3}]});
 const headers=reportColumns[kind];
 sheet.addRow([reportTitles[kind]]);
 sheet.addRow([filters||'Todos los registros autorizados']);
 const heading=sheet.addRow(headers);
 heading.font={bold:true,color:{argb:'FFFFFFFF'}};
 heading.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF24466D'}};
 sheet.columns.forEach((col,i)=>{col.width=Math.max(15,Math.min(42,headers[i].length+6,headers[i]==='Cliente'?42:30));});
 for(const row of rows){
  const line=sheet.addRow(row.cells.map(value=>value??''));
  line.eachCell(cell=>{if(typeof cell.value==='number')cell.numFmt='#,##0.00;[Red](#,##0.00)';});
 }
 sheet.autoFilter={from:{row:3,column:1},to:{row:3,column:headers.length}};
 for(const [label,amount] of reportSummary(kind,rows))sheet.addRow([label,amount]).getCell(2).numFmt='#,##0.00';
 if(kind==='general'){
  const total=generalReportTotals(rows);
  sheet.addRow(['Total cobrado',total.paid/100]);sheet.addRow(['Saldo pendiente',total.balance/100]);
 }
 if(kind==='pagadas')sheet.addRow(['Total pagado',totalPaidCommissions(rows)]);
 return new Blob([await book.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
document.addEventListener('change',event=>{
  if(event.target.form?.id==='report-filters'&&['kind','dateBasis'].includes(event.target.name)){
    const data=Object.fromEntries(new FormData(event.target.form));
    if(!Object.hasOwn(reportTitles,data.kind))return;
    if(location.hash.split('?')[0]==='#comisiones-pagadas'&&data.kind!=='pagadas')history.replaceState(null,'','#reportes');
    Object.assign(reportState,data,event.target.name==='kind'?{status:'',cut:'',concept:'',module:'',sale:'',page:1}:{page:1});render();
  }
});
document.addEventListener('submit',event=>{
  if(event.target.id!=='report-filters')return;
  event.preventDefault();
  const data=Object.fromEntries(new FormData(event.target));
  if(!Object.hasOwn(reportTitles,data.kind))return;
  if(data.from&&data.to&&data.from>data.to){toast('La fecha Desde debe ser anterior o igual a Hasta.');return;}
  Object.assign(reportState,data,{page:1});render();
});
document.addEventListener('click',async event=>{
  const historyButton=event.target.closest('[data-folio-history]');
  if(historyButton){
    const sale=workSales().find(s=>s.id===Number(historyButton.dataset.folioHistory));
    if(!sale)return;
    Object.assign(reportState,{kind:'abonos',group:'',advisor:'',from:'',to:'',query:'',status:'',cut:'',concept:'',module:'',sale:String(sale.id),page:1});
    if(location.hash==='#reportes'){page='reportes';render();}else location.hash='reportes';
    return;
  }
  if(event.target.closest('[data-clear-folio-history]')){reportState.sale='';render();return;}
  const pager=event.target.closest('[data-report-page]');
  if(pager&&!pager.disabled){
    reportState.page=Math.max(1,Number(pager.dataset.reportPage));
    render();
    return;
  }
  const button=event.target.closest('[data-report-export]');
  if(!button||button.disabled)return;
  const kind=reportState.kind,rows=selectReports();
  if(!rows.length)return;
  const filename=kind==='pagadas'?'SICAR_comisiones_pagadas':`SICAR_${kind}`;
  if(button.dataset.reportExport==='csv'){
    csv(filename+'.csv',[reportColumns[kind],...rows.map(row=>row.cells)]);
    return;
  }
  button.disabled=true;
  try{
    const xlsx=button.dataset.reportExport==='xlsx';
    const filters=reportPdfFilters(reportState);
    downloadSicarFile(await (xlsx?reportExcel(kind,rows,filters):reportPdf(kind,rows,filters)),filename+(xlsx?'.xlsx':'.pdf'));
    toast(xlsx?'Reporte Excel descargado.':'Reporte PDF descargado.');
  }catch(error){toast(error.message);}
  finally{button.disabled=false;}
});
