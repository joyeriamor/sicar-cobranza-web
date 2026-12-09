'use strict';
const reportColumns={
  cobros:['Fecha','Grupo','Asesor','Folio','Cliente','Modalidad','Venta','Nota de crédito','Neto','Base','Ganancia','Ajuste','Acumulado','Saldo','Estado'],
  abonos:['Fecha','Grupo','Asesor','Folio','Cliente','Tipo','Forma de pago','Importe','Observaciones'],
  comisiones:['Fecha','Grupo','Asesor','Folio','Cliente','Concepto','Importe','Estado','Fecha de pago'],
  pagadas:['Fecha de pago','Corte que pagó','Asesor','Grupo de origen','Folio / Referencia','Cliente','Concepto','Comisión pagada'],
  operaciones:['Fecha','Grupo','Asesor','Folio / Referencia','Cliente','Concepto','Importe','Pago','Diferencia','Detalle'],
  cierres:['Fecha','Grupo','Asesor','Importe del corte','Gastos','Efectivo','Depósitos','Diferencia','Estado']
};
const reportTitles={cobros:'Cobranza',abonos:'Abonos y correcciones',comisiones:'Comisiones',pagadas:'Comisiones pagadas',operaciones:'Operaciones auxiliares',cierres:'Arqueos y cierres'};
const reportState={kind:'cobros',group:'',advisor:'',from:'',to:'',query:'',status:''};
function clearReportFilters(){
  const paidReport=location.hash.split('?')[0]==='#comisiones-pagadas';
  const range=location.hash==='#comisiones-pagadas?periodo=mes'?reportMonth():{from:'',to:''};
  Object.assign(reportState,{kind:paidReport?'pagadas':'cobros',group:'',advisor:'',...range,query:'',status:''});
}
const reportDate=value=>!value?'':/^\d{4}-\d{2}-\d{2}$/.test(value)?value:
  new Date(value).toLocaleDateString('en-CA',{timeZone:'America/Mexico_City'});
const reportMoment=value=>value?new Date(value).toLocaleString('es-MX',{timeZone:'America/Mexico_City'}):'';
function reportMonth(now=new Date()){
  const to=reportDate(now);
  return {from:to.slice(0,7)+'-01',to};
}
const reportStatus=kind=>({cobros:['Pendiente','Con abonos','Liquidado'],comisiones:['Pendiente','Seleccionada','Pagada'],
  cierres:['Cuadrado','Faltante','Sobrante']})[kind]||[];

function reportRows(kind){
  const saleIndex=new Map(sales.map(s=>[s.id,s]));
  const groupIndex=new Map(ledger.groups.map(g=>[g.id,g]));
  const advisorIndex=new Map(ledger.advisors.map(a=>[a.id,a.name]));
  const row=(entry,fields,state='')=>{
    const group=groupIndex.get(entry.group);
    const advisor=group?.advisor||'';
    return {group:entry.group,advisor,date:reportDate(entry.date),state,
      cells:[reportMoment(entry.date),group?.name||'',advisorIndex.get(advisor)||'',...fields]};
  };
  const reference=entry=>[entry.folio||saleIndex.get(entry.sale)?.folio||'',entry.name||saleIndex.get(entry.sale)?.name||''];
  if(kind==='cobros')return ledger.operations.map(o=>{
    const state=o.saldo===0?'Liquidado':o.pagoCliente>0?'Con abonos':'Pendiente';
    return row(o,[...reference(o),o.tipo,o.monto,o.nota,o.montoNeto,o.montoBase,o.gananciaVendedora,o.ajuste,o.pagoCliente,o.saldo,state],state);
  });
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
    const represented=new Map();
    const paymentKey=(c,group)=>JSON.stringify([group,c.paidAt,c.folio,c.name,AmorRules.centavos(c.amount)]);
    const rows=commissionRows().filter(c=>c.paid&&c.paidAt).map(c=>{
      const group=c.paidGroup??c.group;
      if(c.paidGroup&&c.paidGroup!==c.group){
        const key=paymentKey(c,group);
        represented.set(key,(represented.get(key)||0)+1);
      }
      return paidRow(c,group,groupIndex.has(c.group)?groupCaption(groupIndex.get(c.group)):c.groupName,c.tipo);
    });
    for(const c of ledger.overdue){
      if(!c.paidAt)continue;
      const key=paymentKey(c,c.group);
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
    ...ledger.differences.map(d=>row(d,[...reference(d),d.tipo,d.amount,d.paid,d.difference,d.notes])),
    ...ledger.recoveries.map(r=>row(r,[...reference(r),'Recuperación',r.amount,'','',[r.tipo,r.month,r.originGroup].filter(Boolean).join(' · ')])),
    ...ledger.enrollments.map(i=>row(i,[...reference(i),'Inscripción',i.amount,'','',''])),
    ...ledger.overdue.map(c=>row(c,[...reference(c),'Comisión atrasada',c.amount,'','',[c.month,c.paid?'Pagada':'Pendiente'].join(' · ')]))
  ];
  return ledger.closings.map(c=>{
    const state=c.difference===0?'Cuadrado':c.difference<0?'Sobrante':'Faltante';
    return row(c,[c.report.total,c.totalGastos,c.cash,c.deposit,c.difference,state],state);
  });
}
function totalPaidCommissions(rows){
  return rows.reduce((sum,row)=>sum+AmorRules.centavos(row.amount),0)/100;
}

function selectReports(){
  const r=reportState;
  return reportRows(r.kind).filter(row=>(!r.group||String(row.group)===r.group)
    &&(!r.advisor||row.advisor===r.advisor)&&(!r.from||row.date>=r.from)&&(!r.to||row.date<=r.to)
    &&(!r.status||row.state===r.status)&&(!r.query||normalize(row.cells.join(' ')).includes(normalize(r.query))))
    .sort((a,b)=>b.date.localeCompare(a.date)||(r.kind==='pagadas'?Date.parse(b.paidAt)-Date.parse(a.paidAt):0));
}
function reportsTable(rows){
  const cols=reportColumns[reportState.kind];
  const emphasized={cobros:['Acumulado','Saldo'],cierres:['Importe del corte','Diferencia'],pagadas:['Comisión pagada']}[reportState.kind]||[];
  const cell=(value,column)=>{
    if(column==='Estado'&&['Liquidado','Pendiente'].includes(value))return stateBadge(value);
    if(typeof value!=='number')return esc(value??'');
    return emphasized.includes(column)?`<strong class="inline-total money">${mxn(value)}</strong>`:mxn(value);
  };
  return `<div class="table-scroll"><table><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${rows.slice(0,100).map(row=>`<tr>${row.cells.map((c,i)=>`<td>${cell(c,cols[i])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${rows.length?'':'<p class="empty">No hay movimientos con estos filtros.</p>'}`;
}
function detailedReportsView(){
  const r=reportState,rows=selectReports();
  const paymentsReport=r.kind==='pagadas';
  const paidTotal=paymentsReport?totalPaidCommissions(rows):0;
  const options=(list,value)=>list.map(([id,text])=>`<option value="${esc(id)}" ${value===String(id)?'selected':''}>${esc(text)}</option>`).join('');
  return head('Reportes','Consulta movimientos por grupo, asesor, fecha, cliente o folio.')
    +`<section class="panel report-card"><form id="report-filters"><div class="form-grid">
      <label>Reporte<select name="kind">${options(Object.entries(reportTitles),r.kind)}</select></label>
      <label>${paymentsReport?'Corte que pagó':'Grupo'}<select name="group"><option value="">Todos</option>${options(ledger.groups.map(g=>[g.id,groupCaption(g)]),r.group)}</select></label>
      <label>Asesor<select name="advisor"><option value="">Todos</option>${options(ledger.advisors.map(a=>[a.id,advisorCaption(a)]),r.advisor)}</select></label>
      ${paymentsReport?'':`<label>Estado<select name="status"><option value="">Todos</option>${options(reportStatus(r.kind).map(s=>[s,s]),r.status)}</select></label>`}
      <label>${paymentsReport?'Pago desde':'Desde'}<input name="from" type="date" value="${esc(r.from)}"></label>
      <label>${paymentsReport?'Pago hasta':'Hasta'}<input name="to" type="date" value="${esc(r.to)}"></label>
      <label>Cliente o folio<input name="query" maxlength="200" value="${esc(r.query)}"></label></div>
      <div class="dialog-actions"><button class="button secondary" type="submit">Aplicar filtros</button>
      <button class="button primary" type="button" data-report-export ${rows.length?'':'disabled'}>Descargar CSV</button></div></form>
      <p>${rows.length>100?`Primeros 100 de ${rows.length} movimientos. El CSV contiene todos.`:`${rows.length} movimientos.`}</p>
      ${reportsTable(rows)}
      ${paymentsReport?`<div class="summary-strip">${summaryTotal('Total pagado mostrado',paidTotal,true)}</div>`:''}</section>`;
}
function exportDetailedCut(id){
  const group=ledger.groups.find(g=>g.id===id);
  if(!group)return;
  const close=ledger.closings.find(c=>c.group===id),summary=close?.report||AmorWorkflow.summary(ledger,id);
  const rows=[['Corte',group.name],['Estado',close?'Cerrado':'Abierto'],['Fecha de cierre',reportMoment(close?.date)],
    ['Cobros',summary.cobros],['Diferencias',summary.differences],['Comisiones pagadas',summary.commissions],
    ['Comisiones atrasadas',summary.overdue],['Recuperaciones',summary.recoveries],['Inscripciones',summary.enrollments],
    ['Importe del corte',summary.total]];
  if(close) rows.push(['Gastos',close.totalGastos],['Efectivo',close.cash],['Depósitos',close.deposit],['Diferencia',close.difference],
    [],['Concepto de gasto','Importe'],...close.expenses.map(e=>[e.concept,e.monto]));
  for(const kind of ['cobros','abonos','comisiones','operaciones']){
    rows.push([],[reportTitles[kind]],reportColumns[kind],...reportRows(kind).filter(row=>row.group===id).map(row=>row.cells));
  }
  csv('SICAR_corte_'+id+'.csv',rows);
}
document.addEventListener('change',event=>{
  if(event.target.form?.id==='report-filters'&&event.target.name==='kind'){
    const data=Object.fromEntries(new FormData(event.target.form));
    if(!Object.hasOwn(reportTitles,data.kind))return;
    if(location.hash.split('?')[0]==='#comisiones-pagadas'&&data.kind!=='pagadas')history.replaceState(null,'','#reportes');
    Object.assign(reportState,data,{status:''});render();
  }
});
document.addEventListener('submit',event=>{
  if(event.target.id!=='report-filters')return;
  event.preventDefault();
  const data=Object.fromEntries(new FormData(event.target));
  if(!Object.hasOwn(reportTitles,data.kind))return;
  if(data.from&&data.to&&data.from>data.to){toast('La fecha Desde debe ser anterior o igual a Hasta.');return;}
  Object.assign(reportState,data);render();
});
document.addEventListener('click',event=>{
  if(!event.target.closest('[data-report-export]'))return;
  const filename=reportState.kind==='pagadas'?'SICAR_comisiones_pagadas.csv':`SICAR_${reportState.kind}.csv`;
  csv(filename,[reportColumns[reportState.kind],...selectReports().map(row=>row.cells)]);
});
