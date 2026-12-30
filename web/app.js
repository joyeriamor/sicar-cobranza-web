'use strict';
const icons={resumen:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',rutas:'<path d="M8 6h8M6 8v8m2 2h8m2-2V8"/><circle cx="6" cy="6" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',ventas:'<path d="M5 7h14l1 14H4L5 7Z"/><path d="M9 8V5a3 3 0 0 1 6 0v3"/>',cobranza:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18m-5 5h2"/>',abonos:'<circle cx="12" cy="12" r="9"/><path d="M8 12h8m-4-4v8"/>',comisiones:'<circle cx="7" cy="7" r="3"/><circle cx="17" cy="17" r="3"/><path d="m5 19 14-14"/>',arqueos:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2m4 0h2m-8 4h2m4 0h2"/>',reportes:'<path d="M5 21V3h10l4 4v14H5Z"/><path d="M14 3v5h5M8 17v-3m4 3v-5m4 5v-7"/>',configuracion:'<circle cx="12" cy="12" r="4"/><path d="m9 3 6 0 1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3Z"/>'};
icons.pendientes='<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 7h8M8 11h8M8 15h4"/>';
icons.cortes='<rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 9h18m-14 5h4m-4 3h7M8 5V3m8 2V3"/>';
icons.garantias='<path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10Z"/><path d="m9 12 2 2 4-4"/>';
const svg=k=>`<svg viewBox="0 0 24 24" aria-hidden="true">${icons[k]||icons.resumen}</svg>`;
const sections={resumen:'Resumen',rutas:'Rutas',grupos:'Grupos y asesores',importar:'Importar ventas',movimientos:'Operaciones',cobranza:'Cobranza',pendientes:'Pendientes',abonos:'Abonos',comisiones:'Comisiones',bonos:'Bonos',arqueos:'Arqueos',cortes:'Cortes',reportes:'Reportes',auditoria:'Bitácora',configuracion:'Configuración',usuarios:'Administración'};
const routeNames=['Minatitlán Centro','Coatzacoalcos','Cosoleacaque','Jáltipan','Acayucan','Nanchital','Agua Dulce','Las Choapas','Oteapan','Chinameca'];
const names=['María López','Ana Martínez','Gabriela Torres','Lucía Hernández','Sofía Ramírez','Carmen Morales','Elena Cruz','Patricia Reyes','Daniela Méndez','Rosa Jiménez','Claudia Santos','Andrea Ruiz','Martha Castro','Laura Ortiz','Isabel Flores','Teresa Aguilar','Beatriz Díaz','Silvia Romero','Verónica Ramos','Adriana Vega'];
let sales=names.map((name,i)=>({id:i+1,name,folio:`V-${String(1042+i).padStart(5,'0')}`,route:i%10,amount:Math.round((1800+i*183)/50)*50,basePaid:0}));
initializeWorkflow();
let payments=ledger.payments;
let page='resumen',query='',routeFilter='',statusFilter='';
let collectionFrom='',collectionTo='',collectionPage=1;
let collectionRouteFilter='',collectionGroupFilter='';
const collectionPageSize=100;
const mxn=n=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN',maximumFractionDigits:2}).format(n);
const summaryTotal=(label,amount,primary=false)=>`<div class="summary-total${primary?' summary-total-primary':''}"><span class="total-label">${label}</span><strong class="total-amount money">${mxn(amount)}</strong></div>`;
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normalize=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const isInformativeSale=s=>!!s?.informative?.length;
const informativeType=s=>[...new Set((s?.informative||[]).map(r=>r.tipo))].join(' / ');
const paid=s=>operationFor(s)?.pagoCliente||0;
const balance=s=>s.cancelledOn||isInformativeSale(s)?0:operationFor(s)?.saldo??s.amount;
function stateBadge(state){
 const tone={Pendiente:'pendiente',Liquidado:'liquidado',Cancelado:'cancelled',Informativo:'gray','Con abonos':'gray','No llegó':'pendiente'};
 return `<span class="pill ${tone[state]||'gray'}">${esc(state)}</span>`;
}
const status=s=>s.cancelledOn?'Cancelado':isInformativeSale(s)?'Informativo':balance(s)===0?'Liquidado':absenceInGroup(s,attendanceGroup(s)?.id)?'No llegó':paid(s)>0?'Con abonos':'Pendiente';
const initials=s=>String(s).trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('');
const routeLabel=sale=>{
 const advisor=ledger.advisors.find(a=>a.id===sale.advisor);
 const group=ledger.groups.find(g=>g.id===collectionGroupId(sale));
 return group?groupCaption(group)+(advisor?.routeNumber?' · Ruta '+advisor.routeNumber:''):'';
};
const liveMode=()=>!!window.AmorRemote?.live;
const withinCollectionDates=s=>page!=='cobranza'||(!collectionFrom&&!collectionTo)||
  (s.date&&(!collectionFrom||s.date>=collectionFrom)&&(!collectionTo||s.date<=collectionTo));
// A sale belongs to a group after its collection is recorded, not when it is imported.
const collectionGroupId=s=>operationFor(s)?.group??s.informativeGroup??null;
const collectionAdvisors=()=>ledger.advisors.filter(a=>!operatorWorkspace()||a.id===workAdvisorId);
const withinCollectionGroup=s=>collectionGroupFilter===''||(collectionGroupFilter==='unassigned'?collectionGroupId(s)===null:String(collectionGroupId(s))===collectionGroupFilter);
const filtered=()=>workSales().filter(s=>(!query||normalize(s.name+' '+s.folio).includes(normalize(query)))&&(!collectionRouteFilter||String(s.advisor)===collectionRouteFilter)&&withinCollectionGroup(s)&&(!statusFilter||status(s)===statusFilter)&&withinCollectionDates(s));
const totalBalance=()=>workSales().reduce((a,s)=>a+balance(s),0);
const totalPaid=()=>workSales().reduce((a,s)=>a+paid(s),0);
const button=(label,action,style='primary')=>`<button class="button ${style}" data-action="${action}">${label}</button>`;
const head=(title,description,actions='')=>`<section class="page-top"><div><p class="eyebrow">CONTROL DE RUTAS</p><h1>${title}</h1><p class="subtitle">${description}</p></div><div class="page-actions">${actions}</div></section>`;
function stats(){return `<div class="stats">${[
['Cobranza registrada',mxn(totalPaid()),'cobranza','Importes acumulados',liveMode()?'':'en esta demostración'],['Saldo por cobrar',mxn(totalBalance()),'ventas',workSales().filter(s=>balance(s)>0).length+' ventas','con saldo pendiente'],['Rutas de operación',String(workGroups().length),'rutas','Una vista central','para todas tus rutas'],[liveMode()?'Movimientos de abonos':'Abonos de prueba',String(workEntries(payments).length).padStart(2,'0'),'abonos',liveMode()?'Historial de cobranza':'Guardado local',liveMode()?'':'en este navegador']
].map(([name,value,icon,note,detail])=>`<article class="stat"><div class="stat-top">${name}<span class="stat-icon">${svg(icon)}</span></div><div class="stat-value money">${value}</div><div class="stat-note"><strong>${note}</strong> ${detail}</div></article>`).join('')}</div>`;}
function filterBar(){return `<div class="filters collection-filters">
 <div class="search"><span>⌕</span><input id="search" aria-label="Buscar cliente o folio" placeholder="Buscar cliente o folio…" value="${esc(query)}"></div>
 <select id="route-filter" aria-label="Filtrar por ruta"><option value="">Todas las rutas</option>${collectionAdvisors().map(a=>`<option value="${esc(a.id)}" ${collectionRouteFilter===String(a.id)?'selected':''}>${esc(advisorCaption(a))}</option>`).join('')}</select>
 <select id="group-filter" aria-label="Filtrar por grupo o corte"><option value="">Todos los grupos</option><option value="unassigned" ${collectionGroupFilter==='unassigned'?'selected':''}>Sin grupo asignado</option>${workGroups().filter(g=>!collectionRouteFilter||String(g.advisor)===collectionRouteFilter).map(g=>`<option value="${esc(g.id)}" ${collectionGroupFilter===String(g.id)?'selected':''}>${esc(groupCaption(g))}</option>`).join('')}</select>
 <select id="status-filter" aria-label="Filtrar por estado"><option value="">Todos los estados</option>${['Pendiente','No llegó','Con abonos','Liquidado','Informativo','Cancelado'].map(s=>`<option value="${s}" ${statusFilter===s?'selected':''}>${s}</option>`).join('')}</select>
 </div>`;}
function collectionDateFilter(){
 return `<form id="collection-dates" class="collection-dates">
  <fieldset><legend>Fecha de venta</legend>
   <label>Desde<input name="from" type="date" value="${esc(collectionFrom)}"></label>
   <label>Hasta<input name="to" type="date" value="${esc(collectionTo)}"></label>
   <div class="collection-date-actions"><button type="submit" class="button secondary">Filtrar</button>
   <button type="reset" class="text-button">Limpiar fechas</button></div>
  </fieldset>
  <p id="collection-date-error" role="alert" hidden></p>
 </form>`;
}
function updateCollectionDates(from,to){
 const error=document.getElementById('collection-date-error');
 if(from&&to&&from>to){
  error.textContent='La fecha «Desde» debe ser anterior o igual a «Hasta».';
  error.hidden=false;
  return;
 }
 error.hidden=true;
 error.textContent='';
 collectionFrom=from;
 collectionTo=to;
 collectionPage=1;refreshTable();
}
const absenceInGroup=(sale,group)=>ledger.absences.some(a=>a.sale===sale.id&&a.group===group);
function attendanceGroup(sale){
 const id=operationFor(sale)?.group??activeGroupId;
 return ledger.groups.find(g=>g.id===id&&g.open&&g.advisor===sale.advisor&&canWriteInGroup(g.id));
}
function saleActions(sale){
 if(sale.cancelledOn)return '—';
 if(isInformativeSale(sale))return sale.informativeGroup?'Registrado en el corte':`<button class="table-action" data-informative-sale="${sale.id}">Asignar al corte ↗</button>`;
 const operation=operationFor(sale);
 const collect=`<button class="table-action" data-pay="${sale.id}">${operation?'Ver cobro ↗':'Registrar cobro ↗'}</button>`;
 if(page!=='cobranza')return collect;
 const actions=[collect];
 if(operation||ledger.payments.some(p=>p.sale===sale.id))actions.push(`<button class="table-action" data-folio-history="${sale.id}">Historial de abonos</button>`);
 if(canCorrectOperation(operation))actions.push(`<button class="table-action" data-edit-cobro="${sale.id}">Modificar cobro</button>`);
 const group=balance(sale)>0&&attendanceGroup(sale);
 if(group){
  const action=absenceInGroup(sale,group.id)?'Quitar «No llegó»':'Marcar «No llegó»';
  actions.push(`<button class="table-action" data-attendance="${sale.id}">${action}</button>`);
 }
 return actions.length>1?`<div class="commission-actions">${actions.join('')}</div>`:collect;
}
document.addEventListener('click',async event=>{
 const info=event.target.closest('[data-informative-sale]');
 if(info){openInformativeSale(Number(info.dataset.informativeSale));return;}
 const edit=event.target.closest('[data-edit-cobro]');
 if(edit){openOperation(edit.dataset.editCobro,true);return;}
 const button=event.target.closest('[data-attendance]');
 if(!button||button.disabled)return;
 const sale=sales.find(s=>s.id===Number(button.dataset.attendance));
 const group=sale&&attendanceGroup(sale);
 if(!group)return;
 button.disabled=true;
 try{
  const data={sale:sale.id,group:group.id,absent:!absenceInGroup(sale,group.id)};
  if(liveMode())await window.AmorRemote.command('sale.attendance',data);
  else commitCommand('sale.attendance',data);
 }catch(error){toast(error.message);}
 finally{button.disabled=false;}
});
function openInformativeSale(id){
 const sale=workSales().find(s=>s.id===id&&isInformativeSale(s)&&!s.informativeGroup&&!s.cancelledOn);
 if(!sale||!liveMode())return;
 if(operatorWorkspace()&&!workGroup()){openWorkspace();return;}
 const groups=workGroups().filter(g=>g.open&&g.advisor===sale.advisor&&canWriteInGroup(g.id));
 if(!groups.length){toast('Selecciona o crea un corte abierto del mismo asesor.');return;}
 let dialog=document.getElementById('informative-dialog');
 if(!dialog){document.body.insertAdjacentHTML('beforeend','<dialog id="informative-dialog" class="operation-dialog" aria-labelledby="informative-title"></dialog>');dialog=document.getElementById('informative-dialog');}
 dialog.innerHTML=`<form id="informative-form"><div class="dialog-head"><h2 id="informative-title">Registrar informativo</h2><button type="button" class="icon-button" data-close-informative aria-label="Cerrar">✕</button></div>
 <p><strong>${esc(sale.name)} · ${esc(sale.folio)}</strong></p><p>${esc(informativeType(sale))} · Ya registrado en Diferencias.</p>
 <label>Grupo / corte<select name="group" required>${groups.map(g=>`<option value="${g.id}" ${g.id===activeGroupId?'selected':''}>${esc(groupCaption(g))}</option>`).join('')}</select></label>
 <p class="muted">Se incluirá en el corte con $0.00 de cobro y sin generar otra comisión.</p>
 <input type="hidden" name="sale" value="${sale.id}"><p class="management-error" role="alert"></p><div class="dialog-actions"><button type="button" class="button secondary" data-close-informative>Cancelar</button><button class="button primary" type="submit">Registrar informativo</button></div></form>`;
 dialog.showModal();
}
document.addEventListener('click',event=>{if(event.target.closest('[data-close-informative]')){const d=document.getElementById('informative-dialog');if(!d?.dataset.saving)d?.close();}});
document.addEventListener('cancel',event=>{if(event.target.id==='informative-dialog'&&event.target.dataset.saving)event.preventDefault();},true);
document.addEventListener('submit',async event=>{
 const form=event.target;if(form.id!=='informative-form')return;event.preventDefault();
 const d=document.getElementById('informative-dialog'),save=form.querySelector('button[type=submit]');
 if(d.dataset.saving||!liveMode())return;
 const sale=workSales().find(s=>s.id===Number(form.elements.sale.value)&&isInformativeSale(s)&&!s.informativeGroup&&!s.cancelledOn);
 const group=workGroups().find(g=>g.id===Number(form.elements.group.value)&&g.open&&g.advisor===sale?.advisor&&canWriteInGroup(g.id));
 if(!sale||!group){form.querySelector('[role=alert]').textContent='Selecciona un corte abierto del mismo asesor.';return;}
 d.dataset.saving='true';save.disabled=true;
 try{await window.AmorRemote.command('sale.informative',{sale:sale.id,group:group.id});d.close();toast('Folio registrado en el corte como informativo.');}
 catch(e){form.querySelector('[role=alert]').textContent=e.message;}
 finally{delete d.dataset.saving;save.disabled=false;}
});
function rows(list){return list.map(s=>`<tr><td><div class="client"><span class="initials">${esc(initials(s.name))}</span><div><strong>${esc(s.name)}</strong>${routeLabel(s)?`<small>${esc(routeLabel(s))}</small>`:''}</div></div></td><td>${esc(s.folio)}</td>${page==='cobranza'?`<td>${s.date?esc(s.date.split('-').reverse().join('/')):'—'}</td>`:''}<td class="money">${mxn(s.amount)}</td><td class="money"><strong class="inline-total">${mxn(balance(s))}</strong></td>${page==='cobranza'?`<td class="collection-type">${esc(isInformativeSale(s)?informativeType(s):operationFor(s)?.tipo||'—')}</td>`:''}<td>${stateBadge(status(s))}</td><td>${saleActions(s)}</td></tr>`).join('');}
function table(list){return `<div class="table-scroll"><table><thead><tr><th>CLIENTE / RUTA</th><th>FOLIO</th>${page==='cobranza'?'<th>FECHA DE VENTA</th>':''}<th>VENTA</th><th>SALDO</th>${page==='cobranza'?'<th>TIPO</th>':''}<th>ESTADO</th><th>ACCIÓN</th></tr></thead><tbody>${rows(list)}</tbody></table>${list.length?'':'<div class="empty">No hay ventas que coincidan con estos filtros.</div>'}</div>`;}
function routeTitle(index){
 if(!liveMode())return 'Ruta '+String(index+1).padStart(2,'0');
 const group=ledger.groups[index],advisor=ledger.advisors.find(a=>a.id===group?.advisor);
 return advisor?.routeNumber?'Ruta '+advisor.routeNumber:'Ruta sin asignar';
}
function monthlyOverview(now=new Date()){
 const {from,to}=reportMonth(now);
 const inMonth=date=>date>=from&&date<=to;
 const cents=amount=>Math.round(Number(amount??0)*100);
 const firstDay=new Date(from+'T12:00:00Z').getUTCDay();
 const lastDay=Number(to.slice(-2));
 const firstSunday=7-(firstDay+6)%7;
 const weeks=[];
 for(let start=1;start<=lastDay;){
  const end=Math.min(start===1?firstSunday:start+6,lastDay);
  weeks.push({start,end,cents:0});
  start=end+1;
 }
 const saleDates=new Map(sales.map(s=>[s.id,s.date]));
 const salesWithPayments=new Set(ledger.payments.map(p=>p.sale));
 const cashMovements=[...workEntries(ledger.payments)];
 for(const operation of workEntries(ledger.operations)){
  if(!AmorRules.informativos.includes(operation.tipo)&&!salesWithPayments.has(operation.sale)&&operation.pagoCliente){
   cashMovements.push({sale:operation.sale,amount:operation.pagoCliente,date:operation.date});
  }
 }
 let collected=0,previousSales=0;
 for(const payment of cashMovements){
  const date=reportDate(payment.date);
  if(!inMonth(date))continue;
  const amount=cents(payment.amount),saleDate=saleDates.get(payment.sale);
  collected+=amount;
  if(saleDate&&saleDate<from)previousSales+=amount;
  const day=Number(date.slice(-2));
  weeks.find(week=>day<=week.end).cents+=amount;
 }
 const guaranteeEntries=[
  ...workEntries(ledger.differences).filter(d=>normalize(d.tipo)==='garantia').map(d=>({date:d.date,amount:d.amount})),
  ...workEntries(ledger.operations).filter(o=>normalize(o.tipo)==='garantia').map(o=>({date:o.date,amount:o.pagoCliente}))
 ].filter(entry=>inMonth(reportDate(entry.date)));
 const guarantees=guaranteeEntries.reduce((sum,entry)=>sum+cents(entry.amount),0)/100;
 const paidRows=reportRows('pagadas').filter(row=>canViewWorkGroup(row.group)&&inMonth(row.date));
 const closed=workGroups().filter(g=>inMonth(reportDate(g.closedAt)))
  .sort((a,b)=>Date.parse(b.closedAt)-Date.parse(a.closedAt)||b.id-a.id);
 return {from,to,collected:collected/100,previousSales:previousSales/100,weeks,guarantees,
  guaranteeCount:guaranteeEntries.length,commissions:totalPaidCommissions(paidRows),commissionCount:paidRows.length,closed};
}

function overview(now=new Date()){
 const m=monthlyOverview(now);
 const month=new Date(m.to+'T12:00:00Z').toLocaleDateString('es-MX',{month:'long',year:'numeric',timeZone:'America/Mexico_City'});
 const indicators=[
  ['Cobranza recibida',mxn(m.collected),'cobranza',mxn(m.previousSales)+' de ventas de meses anteriores'],
  ['Cortes cerrados',m.closed.length,'arqueos','Grupos que cerraron su corte este mes'],
  ['Garantías registradas',mxn(m.guarantees),'garantias',`${m.guaranteeCount} ${m.guaranteeCount===1?'movimiento':'movimientos'} · Importe aplicado u otorgado`],
  ['Comisiones pagadas',mxn(m.commissions),'comisiones',`${m.commissionCount} ${m.commissionCount===1?'pago registrado':'pagos registrados'}`]
 ];
 const peak=Math.max(1,...m.weeks.map(week=>Math.abs(week.cents)));
 return head('Resumen del mes',`Del 1 al ${Number(m.to.slice(-2))} de ${month}`,
  '<a href="#cobranza" class="button primary">Ir a Cobranza</a>')
  +`<section class="stats dashboard-stats" aria-label="Indicadores del mes">${indicators.map(([label,value,icon,detail],index)=>`
   <article class="stat dashboard-stat${index===0?' dashboard-primary':''}">
    <div class="stat-top"><h2>${label}</h2><span class="stat-icon">${svg(icon)}</span></div>
    <strong class="stat-value money">${value}</strong><p class="stat-note">${detail}</p>
    ${icon==='comisiones'?'<a class="text-link" href="#comisiones-pagadas?periodo=mes">Consultar pagos</a>':''}
   </article>`).join('')}</section>
   <div class="dashboard-panels">
    <section class="panel"><div class="panel-head"><h2>Cobranza por semana</h2></div>
     <ul class="dashboard-list dashboard-weeks">${m.weeks.map(({start,end,cents})=>`<li>
      <span>${end===start?`Día ${start}`:`${start} al ${end}`}</span>
      <span class="dashboard-track" aria-hidden="true"><span class="${cents<0?'dashboard-negative':''}" style="--bar-width:${100*Math.abs(cents)/peak}%"></span></span>
      <strong class="money">${mxn(cents/100)}</strong>
     </li>`).join('')}</ul>
    </section>
    <section class="panel"><div class="panel-head"><h2>Últimos cortes del mes</h2><a class="text-link" href="#arqueos">Ver arqueos</a></div>
     ${m.closed.length?`<ul class="dashboard-list dashboard-cuts">${m.closed.slice(0,5).map(g=>`<li>
      <div><strong>${esc(g.name)}</strong><small>${esc(groupDate(g.closedAt))}</small></div>
      <button type="button" class="table-action" data-cut="${g.id}" aria-label="Ver corte de ${esc(g.name)}">Ver corte</button>
     </li>`).join('')}</ul>`:'<p class="empty">Todavía no hay cortes cerrados este mes.</p>'}
    </section>
   </div>`;
}
const routesPageFilter={advisor:'',group:''};
function routes(){
 const advisors=collectionAdvisors(),groups=workGroups();
 if(routesPageFilter.advisor&&!advisors.some(a=>String(a.id)===routesPageFilter.advisor))routesPageFilter.advisor='';
 const available=groups.filter(g=>!routesPageFilter.advisor||String(g.advisor)===routesPageFilter.advisor);
 if(routesPageFilter.group&&!available.some(g=>String(g.id)===routesPageFilter.group))routesPageFilter.group='';
 const selected=available.filter(g=>!routesPageFilter.group||String(g.id)===routesPageFilter.group);
 const controls=`<section class="panel routes-filter-panel">
  <label>Ruta<select id="routes-page-route"><option value="">Todas las rutas</option>${advisors.map(a=>`<option value="${esc(a.id)}" ${routesPageFilter.advisor===String(a.id)?'selected':''}>${esc(advisorCaption(a))}</option>`).join('')}</select></label>
  <label>Grupo / corte<select id="routes-page-group"><option value="">Todos los grupos</option>${available.map(g=>`<option value="${esc(g.id)}" ${routesPageFilter.group===String(g.id)?'selected':''}>${esc(groupCaption(g))}</option>`).join('')}</select></label>
  </section>`;
 // Compute card totals once, using the same assigned group as the collection grid.
 const totals=new Map();
 for(const sale of workSales()){
  const id=liveMode()?collectionGroupId(sale):ledger.groups[sale.route]?.id;
  if(id==null)continue;
  const prior=totals.get(id)||{count:0,balance:0};
  prior.count++;prior.balance+=balance(sale);totals.set(id,prior);
 }
 const cards=selected.map(group=>{
  const i=ledger.groups.findIndex(g=>g.id===group.id);
  const summary=totals.get(group.id)||{count:0,balance:0};
  return `<article class="panel route-card"><div class="route-card-top"><span class="eyebrow">${esc(routeTitle(i))}</span><span class="pill gray">${liveMode()?(group.open?'Abierto':'Cerrado'):'Demostración'}</span></div><h3>${esc(groupCaption(group))}</h3><p class="muted">Ventas y seguimiento de cobranza</p><div class="route-summary"><span>Ventas<strong>${summary.count}</strong></span><span>Saldo pendiente<strong class="money">${mxn(summary.balance)}</strong></span></div><button class="button secondary" data-route="${i}">Ver cobranza de la ruta <span>↗</span></button></article>`;
 }).join('');
 return head('Tus rutas','Tus grupos, una sola vista. Elige una para consultar sus ventas.')+controls+
 (cards?`<div class="route-grid">${cards}</div>`:'<section class="panel"><p class="empty">No hay grupos que coincidan con estos filtros.</p></section>');
}
const collectionCount=count=>`${count} ${count===1?'venta encontrada':'ventas encontradas'}`;
function collectionPageView(list){
 const pages=Math.max(1,Math.ceil(list.length/collectionPageSize));
 collectionPage=Math.min(Math.max(1,collectionPage),pages);
 const offset=(collectionPage-1)*collectionPageSize;
 const visible=list.slice(offset,offset+collectionPageSize);
 return table(visible)+(pages>1?`<div class="panel-foot"><button class="button secondary" data-collection-page="${collectionPage-1}" ${collectionPage===1?'disabled':''}>Anterior</button><span>${offset+1} a ${offset+visible.length} de ${list.length}</span><button class="button secondary" data-collection-page="${collectionPage+1}" ${collectionPage===pages?'disabled':''}>Siguiente</button></div>`:'');
}
function collection(){
 if(collectionRouteFilter&&!collectionAdvisors().some(a=>String(a.id)===collectionRouteFilter))collectionRouteFilter='';
 if(collectionGroupFilter&&collectionGroupFilter!=='unassigned'&&!workGroups().some(g=>String(g.id)===collectionGroupFilter&&(!collectionRouteFilter||String(g.advisor)===collectionRouteFilter)))collectionGroupFilter='';
 const list=filtered();
 return head('Seguimiento de cobranza',liveMode()?'Busca una venta, consulta su saldo y registra cobros y abonos.':'Busca una venta, consulta su saldo y registra cobros y abonos de prueba.',button('↓ Exportar vista','export','secondary')+button('<span>＋</span> Registrar cobro','payment'))+stats()+`<section class="panel standalone-table">${filterBar()}${collectionDateFilter()}<div id="table-container">${collectionPageView(list)}</div><div class="panel-foot"><span id="row-count">${collectionCount(list.length)}</span><span>${liveMode()?'Importes':'Datos de ejemplo'} · MXN</span></div></section>`;
}
function abonos(){const entries=workEntries(payments);return head('Historial de abonos',liveMode()?'Abonos y ajustes de tus grupos disponibles.':'Los movimientos de prueba que has registrado en este navegador.',button('<span>＋</span> Registrar cobro','payment'))+`<section class="panel"><div class="panel-head"><h2>Movimientos registrados</h2><span class="muted">${entries.length} abonos</span></div><div class="table-scroll"><table><thead><tr><th>CLIENTE</th><th>FECHA</th><th>IMPORTE</th><th>FORMA DE PAGO</th><th>OBSERVACIONES</th></tr></thead><tbody>${[...entries].reverse().map(p=>`<tr><td><strong>${esc(sales.find(s=>s.id===p.sale)?.name||'Venta no disponible')}</strong></td><td>${esc(new Date(p.date).toLocaleString('es-MX'))}</td><td>${mxn(p.amount)}</td><td>${p.correction?'Corrección · ':''}${esc(p.method)}</td><td>${esc(p.notes||'—')}</td></tr>`).join('')}</tbody></table></div>${entries.length?'':'<div class="empty">Aún no hay abonos registrados.</div>'}</section>`;}
function reports(){if(liveMode())return detailedReportsView();return head('Reportes claros, mejores decisiones.','Descarga la información de demostración para revisar ventas y abonos.')+`<div class="report-grid">${[['Ventas y saldos','Todas las ventas de ejemplo con importes, abonos y saldo pendiente.','export'],['Abonos registrados','Los abonos de prueba capturados en este navegador.','export-payments'],['Resumen por ruta','Totales de venta, cobranza y saldo para cada uno de tus grupos.','export-routes']].map(([title,desc,action])=>`<article class="panel report-card"><p class="eyebrow">ARCHIVO CSV · EXCEL</p><h2>${title}</h2><p class="muted">${desc}</p>${button('↓ Descargar reporte',action,'secondary')}</article>`).join('')}</div>`;}
function settings(){
 const text=liveMode()?'Sesión en SICAR Cobranza.':'Los movimientos de prueba se guardan en este navegador.';
 const action=liveMode()?button('Actualizar datos','refresh','secondary'):button('Restablecer demo','reset','secondary');
 const account=liveMode()?`<section class="panel report-card"><h2>Mi contraseña</h2>
  <form id="change-password"><div class="form-grid">
    ${field('current','Contraseña actual','password','','autocomplete="current-password"')}
    ${field('newPassword','Contraseña nueva','password','','minlength="8" autocomplete="new-password"')}
    ${field('confirm','Repite la contraseña nueva','password','','minlength="8" autocomplete="new-password"')}
  </div><p role="status" class="management-error"></p><div class="dialog-actions">
    <button type="submit" class="button primary">Cambiar mi contraseña</button>
  </div></form></section>`:'';
 return head('Configuración',text,action)+account+(liveMode()&&window.AmorRemote.admin?resetOperationForm():'');
}
function resetOperationForm(){
 return `<section class="panel report-card">
  <h2>Reiniciar datos de operación</h2>
  <p>Elimina de forma permanente los asesores con sus números de ruta, además de los folios, grupos, cobros, abonos, pendientes, comisiones, arqueos y demás movimientos. Se conservan las cuentas de usuario.</p>
  <form id="reset-operation">${field('confirmation','Escribe BORRAR DATOS para confirmar','text','','autocomplete="off" maxlength="12" pattern="BORRAR DATOS"')}
   <p class="management-error" role="alert"></p><div class="dialog-actions"><button type="submit" class="button secondary danger-button">Borrar datos y asesores</button></div>
  </form></section>`;
}
document.addEventListener('submit',async event=>{
 const form=event.target;
 if(form.id!=='reset-operation')return;
 event.preventDefault();
 if(!window.AmorRemote?.admin)return;
 const save=form.querySelector('button[type="submit"]');
 if(save.disabled)return;
 const confirmation=form.elements.confirmation.value;
 save.disabled=true;
 try{
  await window.AmorRemote.command('operation.reset',{confirmation,includeAdvisors:true});
  toast('Se borraron los datos de operación y los asesores.');
 }catch(error){form.querySelector('.management-error').textContent=error.message;}
 finally{save.disabled=false;}
});
function availableSection(key){return !!sections[key]&&(key!=='usuarios'||window.AmorRemote?.admin);}
function render(){
 if(!availableSection(page))page='resumen';
 renderWorkspace();
 document.getElementById('breadcrumb').textContent=sections[page];
 document.getElementById('nav').innerHTML=Object.entries(sections).filter(([key])=>availableSection(key)).map(([key,title])=>`<a href="#${key}" class="${page===key?'active':''}" ${page===key?'aria-current="page"':''}>${svg(key)}${title}${key==='rutas'?`<span class="nav-count">${workGroups().length}</span>`:''}</a>`).join('');
 const views={resumen:overview,rutas:routes,grupos:groupsView,movimientos:auxiliaryView,cobranza:collection,pendientes:pendingView,abonos,comisiones:fullCommissionsView,bonos:bonosView,arqueos:cutView,cortes:cutHistoryView,reportes:reports,auditoria:auditView,configuracion:settings};
 document.getElementById('main').innerHTML=page==='importar'?importView():page==='usuarios'?administrationView():views[page]();
 if(page==='auditoria')ensureAuditPage();
 if(page==='pendientes')ensurePendingPage();
}
function refreshTable(){const list=filtered();document.getElementById('table-container').innerHTML=collectionPageView(list);document.getElementById('row-count').textContent=collectionCount(list.length);}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-collection-page]');
 if(button&&!button.disabled){collectionPage=Number(button.dataset.collectionPage);refreshTable();}
});
function navigate(){
 const previous=page,hash=location.hash.slice(1).split('?')[0];
 const next=({ventas:'cobranza',nuevaVenta:'cobranza','comisiones-pagadas':'reportes'})[hash]||hash;
 page=availableSection(next)?next:'resumen';
 if(page==='comisiones'&&previous!=='comisiones')resetCommissionView();
 if(previous!==page&&(previous==='pendientes'||page==='pendientes'))invalidatePending();
 if(previous!==page&&(previous==='auditoria'||page==='auditoria'))resetAuditPage();
 if(hash==='comisiones-pagadas')clearReportFilters();
 document.body.classList.remove('menu-open');
 render();
 window.scrollTo(0,0);
}
function toast(msg){const el=document.getElementById('toast');el.textContent=msg;el.style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.style.display='none',4500);}
function openPayment(id){openOperation(id);}
function csv(filename,rows){const protect=v=>typeof v==='string'&&/^(?:[\t\r\n]|\s*[=+\-@])/.test(v)?"'"+v:v;const content='\uFEFF'+rows.map(row=>row.map(value=>'"'+String(protect(value??'')).replace(/"/g,'""')+'"').join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast(liveMode()?'Reporte descargado.':'Reporte de demostración descargado.');}
function exportSales(){csv(liveMode()?'SICAR_ventas.csv':'AMOR_ventas_DEMO.csv',[['Folio','Cliente','Ruta','Venta','Modalidad','Nota crédito','Ganancia vendedora','Ajuste','Comisión promotora','Abonado','Saldo','Estado','Fecha de cancelación'],...filtered().map(s=>[s.folio,s.name,routeLabel(s),s.amount,isInformativeSale(s)?informativeType(s):operationFor(s)?.tipo||'',operationFor(s)?.nota||0,operationFor(s)?.gananciaVendedora||0,operationFor(s)?.ajuste||0,operationFor(s)?.comisionPromotora||0,paid(s),balance(s),status(s),s.cancelledOn||''])]);}
document.addEventListener('click',event=>{const pay=event.target.closest('[data-pay]');if(pay){openPayment(pay.dataset.pay);return;}const route=event.target.closest('[data-route]');if(route){if(!canViewWorkGroup(ledger.groups[Number(route.dataset.route)]?.id))return;event.preventDefault();routeFilter=route.dataset.route;collectionRouteFilter='';collectionGroupFilter=String(ledger.groups[Number(route.dataset.route)]?.id??'');collectionPage=1;query='';statusFilter='';if(location.hash==='#cobranza'){page='cobranza';render();}else location.hash='cobranza';return;}const action=event.target.closest('[data-action]')?.dataset.action;if(action==='payment')openPayment();if(action==='rutas')location.hash='rutas';if(action==='export')exportSales();if(action==='export-payments')csv('AMOR_abonos_DEMO.csv',[['Folio','Cliente','Fecha','Monto','Forma','Observaciones'],...payments.map(p=>{const s=sales.find(s=>s.id===p.sale);return [s.folio,s.name,p.date,p.amount,p.method,p.notes];})]);if(action==='export-routes')csv('AMOR_rutas_DEMO.csv',[['Ruta','Ventas','Total vendido','Total abonado','Saldo'],...routeNames.map((r,i)=>{const list=sales.filter(s=>s.route===i);return [r,list.length,list.reduce((a,s)=>a+s.amount,0),list.reduce((a,s)=>a+paid(s),0),list.reduce((a,s)=>a+balance(s),0)];})]);if(action==='refresh'&&liveMode())window.AmorRemote.refresh().then(()=>toast('Datos actualizados.')).catch(error=>toast(error.message));if(action==='reset'&&!liveMode()&&confirm('¿Borrar los cobros, abonos y comisiones de demostración de este navegador?')){try{saveLedger({...ledger,operations:[],payments:[],commissions:[],differences:[],recoveries:[],enrollments:[],overdue:[],closings:[],audit:[],commands:[],groups:ledger.groups.map(g=>({...g,open:true,closedAt:null}))});render();toast('Demostración restablecida.');}catch{toast('No se pudo restablecer el almacenamiento.');}}});
document.addEventListener('submit',event=>{
 if(event.target.id!=='collection-dates')return;
 event.preventDefault();
 const {from,to}=event.target.elements;
 updateCollectionDates(from.value,to.value);
});
document.addEventListener('reset',event=>{
 if(event.target.id!=='collection-dates')return;
 event.preventDefault();
 const {from,to}=event.target.elements;
 from.value='';
 to.value='';
 updateCollectionDates('','');
});
document.addEventListener('input',event=>{if(event.target.id==='search'){query=event.target.value;collectionPage=1;refreshTable();}});
document.addEventListener('change',event=>{if(event.target.id==='routes-page-route'){routesPageFilter.advisor=event.target.value;render();}if(event.target.id==='routes-page-group'){routesPageFilter.group=event.target.value;render();}if(event.target.id==='route-filter'){collectionRouteFilter=event.target.value;collectionPage=1;render();}if(event.target.id==='group-filter'){collectionGroupFilter=event.target.value;collectionPage=1;refreshTable();}if(event.target.id==='status-filter'){statusFilter=event.target.value;collectionPage=1;refreshTable();}});
document.getElementById('menu').addEventListener('click',()=>document.body.classList.toggle('menu-open'));
document.addEventListener('keydown',event=>{if(event.key==='Escape')document.body.classList.remove('menu-open');});
window.addEventListener('hashchange',navigate);navigate();
