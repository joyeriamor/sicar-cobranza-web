'use strict';
const icons={resumen:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',rutas:'<path d="M8 6h8M6 8v8m2 2h8m2-2V8"/><circle cx="6" cy="6" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/>',ventas:'<path d="M5 7h14l1 14H4L5 7Z"/><path d="M9 8V5a3 3 0 0 1 6 0v3"/>',cobranza:'<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18m-5 5h2"/>',abonos:'<circle cx="12" cy="12" r="9"/><path d="M8 12h8m-4-4v8"/>',comisiones:'<circle cx="7" cy="7" r="3"/><circle cx="17" cy="17" r="3"/><path d="m5 19 14-14"/>',arqueos:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2m4 0h2m-8 4h2m4 0h2"/>',reportes:'<path d="M5 21V3h10l4 4v14H5Z"/><path d="M14 3v5h5M8 17v-3m4 3v-5m4 5v-7"/>',configuracion:'<circle cx="12" cy="12" r="4"/><path d="m9 3 6 0 1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3Z"/>'};
const svg=k=>`<svg viewBox="0 0 24 24" aria-hidden="true">${icons[k]||icons.resumen}</svg>`;
const sections={resumen:'Resumen',rutas:'Rutas',grupos:'Grupos y asesores',importar:'Importar ventas',movimientos:'Operaciones',cobranza:'Cobranza',abonos:'Abonos',comisiones:'Comisiones',bonos:'Bonos',arqueos:'Arqueos',reportes:'Reportes',auditoria:'Historial de operaciones',configuracion:'Configuración',usuarios:'Administración'};
const routeNames=['Minatitlán Centro','Coatzacoalcos','Cosoleacaque','Jáltipan','Acayucan','Nanchital','Agua Dulce','Las Choapas','Oteapan','Chinameca'];
const names=['María López','Ana Martínez','Gabriela Torres','Lucía Hernández','Sofía Ramírez','Carmen Morales','Elena Cruz','Patricia Reyes','Daniela Méndez','Rosa Jiménez','Claudia Santos','Andrea Ruiz','Martha Castro','Laura Ortiz','Isabel Flores','Teresa Aguilar','Beatriz Díaz','Silvia Romero','Verónica Ramos','Adriana Vega'];
let sales=names.map((name,i)=>({id:i+1,name,folio:`V-${String(1042+i).padStart(5,'0')}`,route:i%10,amount:Math.round((1800+i*183)/50)*50,basePaid:0}));
initializeWorkflow();
let payments=ledger.payments;
let page='resumen',query='',routeFilter='',statusFilter='';
let collectionFrom='',collectionTo='';
const mxn=n=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN',maximumFractionDigits:2}).format(n);
const summaryTotal=(label,amount,primary=false)=>`<div class="summary-total${primary?' summary-total-primary':''}"><span class="total-label">${label}</span><strong class="total-amount money">${mxn(amount)}</strong></div>`;
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normalize=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const paid=s=>operationFor(s)?.pagoCliente||0;
const balance=s=>s.cancelledOn?0:operationFor(s)?.saldo??s.amount;
const status=s=>s.cancelledOn?'Cancelado':balance(s)===0?'Liquidado':paid(s)>0?'Con abonos':'Pendiente';
const initials=s=>String(s).trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('');
const routeLabel=sale=>{
 const advisor=ledger.advisors.find(a=>a.id===sale.advisor);
 const group=routeNames[sale.route];
 return group&&advisor?.routeNumber?`${group} · Ruta ${advisor.routeNumber}`:group||advisorCaption(advisor)||'Sin grupo asignado';
};
const liveMode=()=>!!window.AmorRemote?.live;
const today=()=>new Date().toLocaleDateString('es-MX',{day:'numeric',month:'long',year:'numeric'});
const withinCollectionDates=s=>page!=='cobranza'||(!collectionFrom&&!collectionTo)||
  (s.date&&(!collectionFrom||s.date>=collectionFrom)&&(!collectionTo||s.date<=collectionTo));
const filtered=()=>workSales().filter(s=>(!query||normalize(s.name+' '+s.folio).includes(normalize(query)))&&(routeFilter===''||s.route===Number(routeFilter))&&(!statusFilter||status(s)===statusFilter)&&withinCollectionDates(s));
const totalBalance=()=>sales.reduce((a,s)=>a+balance(s),0);
const totalPaid=()=>sales.reduce((a,s)=>a+paid(s),0);
const button=(label,action,style='primary')=>`<button class="button ${style}" data-action="${action}">${label}</button>`;
const head=(title,description,actions='')=>`<section class="page-top"><div><p class="eyebrow">TU OPERACIÓN, CON CLARIDAD</p><h1>${title}</h1><p class="subtitle">${description}</p></div><div class="page-actions">${actions}</div></section>`;
function stats(){return `<div class="stats">${[
['Cobranza registrada',mxn(totalPaid()),'cobranza','Importes acumulados',liveMode()?'en Supabase':'en esta demostración'],['Saldo por cobrar',mxn(totalBalance()),'ventas',sales.filter(s=>balance(s)>0).length+' ventas','con saldo pendiente'],['Rutas de operación',String(ledger.groups.length),'rutas','Una vista central','para todas tus rutas'],[liveMode()?'Movimientos de abonos':'Abonos de prueba',String(payments.length).padStart(2,'0'),'abonos',liveMode()?'Historial de cobranza':'Guardado local',liveMode()?'en Supabase':'en este navegador']
].map(([name,value,icon,note,detail])=>`<article class="stat"><div class="stat-top">${name}<span class="stat-icon">${svg(icon)}</span></div><div class="stat-value money">${value}</div><div class="stat-note"><strong>${note}</strong> ${detail}</div></article>`).join('')}</div>`;}
function filterBar(){return `<div class="filters"><div class="search"><span>⌕</span><input id="search" aria-label="Buscar cliente o folio" placeholder="Buscar cliente o folio…" value="${esc(query)}"></div><select id="route-filter" aria-label="Filtrar por ruta"><option value="">Todas las rutas</option>${routeNames.map((r,i)=>`<option value="${i}" ${routeFilter===String(i)?'selected':''}>${esc(r)}</option>`).join('')}</select><select id="status-filter" aria-label="Filtrar por estado"><option value="">Todos los estados</option>${['Pendiente','Con abonos','Liquidado','Cancelado'].map(s=>`<option value="${s}" ${statusFilter===s?'selected':''}>${s}</option>`).join('')}</select></div>`;}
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
 refreshTable();
}
function rows(list){return list.map(s=>`<tr><td><div class="client"><span class="initials">${esc(initials(s.name))}</span><div><strong>${esc(s.name)}</strong><small>${esc(routeLabel(s))}</small></div></div></td><td>${esc(s.folio)}</td>${page==='cobranza'?`<td>${s.date?esc(s.date.split('-').reverse().join('/')):'—'}</td>`:''}<td class="money">${mxn(s.amount)}</td><td class="money"><strong class="inline-total">${mxn(balance(s))}</strong></td><td><span class="pill ${s.cancelledOn?'cancelled':balance(s)===0?'liquidado':paid(s)>0?'gray':''}">${status(s)}</span></td><td>${s.cancelledOn?'—':`<button class="table-action" data-pay="${s.id}">${operationFor(s)?'Ver cobro ↗':'Registrar cobro ↗'}</button>`}</td></tr>`).join('');}
function table(list){return `<div class="table-scroll"><table><thead><tr><th>CLIENTE / RUTA</th><th>FOLIO</th>${page==='cobranza'?'<th>FECHA DE VENTA</th>':''}<th>VENTA</th><th>SALDO</th><th>ESTADO</th><th>ACCIÓN</th></tr></thead><tbody>${rows(list)}</tbody></table>${list.length?'':'<div class="empty">No hay ventas que coincidan con estos filtros.</div>'}</div>`;}
function routeTitle(index){
 if(!liveMode())return 'Ruta '+String(index+1).padStart(2,'0');
 const group=ledger.groups[index],advisor=ledger.advisors.find(a=>a.id===group?.advisor);
 return advisor?.routeNumber?'Ruta '+advisor.routeNumber:'Ruta sin asignar';
}
function routeList(){return `<div class="panel"><div class="panel-head"><div><h2>Tus rutas</h2><p class="muted">Saldo pendiente por ruta</p></div><span class="pill green">${ledger.groups.length} rutas</span></div><div class="route-list">${routeNames.slice(0,4).map((r,i)=>`<a href="#cobranza" class="route-row" data-route="${i}"><span class="route-symbol">⌁</span><span class="route-label"><b>${esc(r)}</b><small>${esc(routeTitle(i))}</small></span><span class="route-total money">${mxn(sales.filter(s=>s.route===i).reduce((a,s)=>a+balance(s),0))}<small>Ver movimientos ↗</small></span></a>`).join('')}</div><a class="route-footer" href="#rutas">Explorar todas las rutas <span>→</span></a></div>`;}
function overview(){return head('Cada ruta, bajo control.','Una visión clara de tus ventas, abonos y cobranza.',button('↓ Exportar resumen','export','secondary')+button('<span>＋</span> Registrar cobro','payment'))+`<section class="welcome"><div><h2>Todo conectado. Todo más sencillo.</h2><p>Organiza tus rutas y consulta cada movimiento desde una sola plataforma, estés donde estés.</p></div><img class="brand-logo welcome-logo" src="amor-color.webp" width="711" height="684" alt="Joyería Amor de los Dos"></section>`+stats()+`<div class="content-grid"><section class="panel"><div class="panel-head"><div><h2>Seguimiento de cobranza</h2><p class="muted">${liveMode()?'Ventas disponibles':'Ventas de ejemplo'} · ${today()}</p></div><a class="text-link" href="#cobranza">Ver todas ↗</a></div>${filterBar()}<div id="table-container">${table(filtered().slice(0,6))}</div><div class="panel-foot"><span id="row-count">${Math.min(6,filtered().length)} de ${filtered().length} ventas</span><span>Importes en MXN</span></div></section><div class="aside-stack">${routeList()}<article class="insight"><p class="eyebrow">UNA OPERACIÓN MÁS ÁGIL</p><h3>La información que necesitas, a la mano.</h3><p>Consulta tus movimientos y descarga un resumen para revisar tu operación.</p><a href="#reportes" class="button gold">Explorar reportes <span>↗</span></a></article></div></div><div class="section-heading"><h2>Accesos rápidos</h2><span class="muted">Hecho para tu día a día</span></div><div class="quick-actions">${[['＋','Registrar un abono','Captura modalidad, devolución y pago','payment'],['⌁','Consultar mis rutas','Visualiza tus grupos de trabajo','rutas'],['↓','Descargar movimientos',liveMode()?'Descarga tus datos de operación':'Obtén tus datos de demostración','export']].map(([symbol,title,desc,action])=>`<button class="quick" data-action="${action}"><span class="quick-symbol">${symbol}</span><span><b>${title}</b><small>${desc}</small></span><span class="arrow">↗</span></button>`).join('')}</div>`;}
function routes(){return head('Tus rutas','Tus grupos, una sola vista. Elige una para consultar sus ventas.')+`<div class="route-grid">${routeNames.map((r,i)=>{const list=sales.filter(s=>s.route===i);return `<article class="panel route-card"><div class="route-card-top"><span class="eyebrow">${esc(routeTitle(i))}</span><span class="pill gray">${liveMode()?(ledger.groups[i]?.open?'Abierto':'Cerrado'):'Demostración'}</span></div><h3>${esc(r)}</h3><p class="muted">Ventas y seguimiento de cobranza</p><div class="route-summary"><span>Ventas<strong>${list.length}</strong></span><span>Saldo pendiente<strong class="money">${mxn(list.reduce((a,s)=>a+balance(s),0))}</strong></span></div><button class="button secondary" data-route="${i}">Ver cobranza de la ruta <span>↗</span></button></article>`;}).join('')}</div>`;}
const collectionCount=count=>`${count} ${count===1?'venta encontrada':'ventas encontradas'}`;
function collection(){
 const list=filtered();
 return head('Seguimiento de cobranza',liveMode()?'Busca una venta, consulta su saldo y registra cobros y abonos.':'Busca una venta, consulta su saldo y registra cobros y abonos de prueba.',button('↓ Exportar vista','export','secondary')+button('<span>＋</span> Registrar cobro','payment'))+stats()+`<section class="panel standalone-table">${filterBar()}${collectionDateFilter()}<div id="table-container">${table(list)}</div><div class="panel-foot"><span id="row-count">${collectionCount(list.length)}</span><span>${liveMode()?'Importes':'Datos de ejemplo'} · MXN</span></div></section>`;
}
function abonos(){return head('Historial de abonos',liveMode()?'Abonos y ajustes de tus grupos disponibles.':'Los movimientos de prueba que has registrado en este navegador.',button('<span>＋</span> Registrar cobro','payment'))+`<section class="panel"><div class="panel-head"><h2>Movimientos registrados</h2><span class="muted">${payments.length} abonos</span></div><div class="table-scroll"><table><thead><tr><th>CLIENTE</th><th>FECHA</th><th>IMPORTE</th><th>FORMA DE PAGO</th><th>OBSERVACIONES</th></tr></thead><tbody>${[...payments].reverse().map(p=>`<tr><td><strong>${esc(sales.find(s=>s.id===p.sale)?.name||'Venta no disponible')}</strong></td><td>${esc(new Date(p.date).toLocaleString('es-MX'))}</td><td>${mxn(p.amount)}</td><td>${p.correction?'Corrección · ':''}${esc(p.method)}</td><td>${esc(p.notes||'—')}</td></tr>`).join('')}</tbody></table></div>${payments.length?'':'<div class="empty">Aún no hay abonos registrados.</div>'}</section>`;}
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
 return head('Configuración',text,action)+account;
}
function availableSection(key){return !!sections[key]&&(key!=='usuarios'||window.AmorRemote?.admin);}
function render(){
 if(!availableSection(page))page='resumen';
 renderWorkspace();
 document.getElementById('breadcrumb').textContent=sections[page];
 document.getElementById('nav').innerHTML=Object.entries(sections).filter(([key])=>availableSection(key)).map(([key,title])=>`<a href="#${key}" class="${page===key?'active':''}" ${page===key?'aria-current="page"':''}>${svg(key)}${title}${key==='rutas'?`<span class="nav-count">${ledger.groups.length}</span>`:''}</a>`).join('');
 const views={resumen:overview,rutas:routes,grupos:groupsView,movimientos:auxiliaryView,cobranza:collection,abonos,comisiones:fullCommissionsView,bonos:bonosView,arqueos:cutView,reportes:reports,auditoria:auditView,configuracion:settings};
 document.getElementById('main').innerHTML=page==='importar'?importView():page==='usuarios'?usersView():views[page]();
}
function refreshTable(){const list=filtered(),visible=page==='resumen'?list.slice(0,6):list;document.getElementById('table-container').innerHTML=table(visible);document.getElementById('row-count').textContent=page==='resumen'?`${visible.length} de ${list.length} ventas`:collectionCount(list.length);}
function navigate(){
 const previous=page,hash=location.hash.slice(1);
 const next=({ventas:'cobranza',nuevaVenta:'cobranza','comisiones-pagadas':'reportes'})[hash]||hash;
 page=availableSection(next)?next:'resumen';
 if(page==='comisiones'&&previous!=='comisiones')resetCommissionView();
 if(hash==='comisiones-pagadas')clearReportFilters();
 document.body.classList.remove('menu-open');
 render();
 window.scrollTo(0,0);
}
function toast(msg){const el=document.getElementById('toast');el.textContent=msg;el.style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.style.display='none',4500);}
function openPayment(id){openOperation(id);}
function csv(filename,rows){const protect=v=>typeof v==='string'&&/^(?:[\t\r\n]|\s*[=+\-@])/.test(v)?"'"+v:v;const content='\uFEFF'+rows.map(row=>row.map(value=>'"'+String(protect(value??'')).replace(/"/g,'""')+'"').join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast(liveMode()?'Reporte descargado.':'Reporte de demostración descargado.');}
function exportSales(){csv(liveMode()?'SICAR_ventas.csv':'AMOR_ventas_DEMO.csv',[['Folio','Cliente','Ruta','Venta','Modalidad','Nota crédito','Ganancia vendedora','Ajuste','Comisión promotora','Abonado','Saldo','Estado','Fecha de cancelación'],...filtered().map(s=>[s.folio,s.name,routeLabel(s),s.amount,operationFor(s)?.tipo||'',operationFor(s)?.nota||0,operationFor(s)?.gananciaVendedora||0,operationFor(s)?.ajuste||0,operationFor(s)?.comisionPromotora||0,paid(s),balance(s),status(s),s.cancelledOn||''])]);}
document.addEventListener('click',event=>{const pay=event.target.closest('[data-pay]');if(pay){openPayment(pay.dataset.pay);return;}const route=event.target.closest('[data-route]');if(route){event.preventDefault();routeFilter=route.dataset.route;query='';statusFilter='';if(location.hash==='#cobranza'){page='cobranza';render();}else location.hash='cobranza';return;}const action=event.target.closest('[data-action]')?.dataset.action;if(action==='payment')openPayment();if(action==='rutas')location.hash='rutas';if(action==='export')exportSales();if(action==='export-payments')csv('AMOR_abonos_DEMO.csv',[['Folio','Cliente','Fecha','Monto','Forma','Observaciones'],...payments.map(p=>{const s=sales.find(s=>s.id===p.sale);return [s.folio,s.name,p.date,p.amount,p.method,p.notes];})]);if(action==='export-routes')csv('AMOR_rutas_DEMO.csv',[['Ruta','Ventas','Total vendido','Total abonado','Saldo'],...routeNames.map((r,i)=>{const list=sales.filter(s=>s.route===i);return [r,list.length,list.reduce((a,s)=>a+s.amount,0),list.reduce((a,s)=>a+paid(s),0),list.reduce((a,s)=>a+balance(s),0)];})]);if(action==='refresh'&&liveMode())window.AmorRemote.refresh().then(()=>toast('Datos actualizados.')).catch(error=>toast(error.message));if(action==='reset'&&!liveMode()&&confirm('¿Borrar los cobros, abonos y comisiones de demostración de este navegador?')){try{saveLedger({...ledger,operations:[],payments:[],commissions:[],differences:[],recoveries:[],enrollments:[],overdue:[],closings:[],audit:[],commands:[],groups:ledger.groups.map(g=>({...g,open:true,closedAt:null}))});render();toast('Demostración restablecida.');}catch{toast('No se pudo restablecer el almacenamiento.');}}});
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
document.addEventListener('input',event=>{if(event.target.id==='search'){query=event.target.value;refreshTable();}});
document.addEventListener('change',event=>{if(event.target.id==='route-filter'){routeFilter=event.target.value;refreshTable();}if(event.target.id==='status-filter'){statusFilter=event.target.value;refreshTable();}});
document.getElementById('menu').addEventListener('click',()=>document.body.classList.toggle('menu-open'));
document.addEventListener('keydown',event=>{if(event.key==='Escape')document.body.classList.remove('menu-open');});
window.addEventListener('hashchange',navigate);navigate();
