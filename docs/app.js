'use strict';
const sections={inicio:'Búsqueda de clientes',rutas:'Rutas',grupos:'Grupos y asesores',nuevaVenta:'Registrar venta',importar:'Importar Excel',movimientos:'Operaciones',cobros:'Cobros',cierres:'Cierres','cerrar-corte':'Cerrar corte',seleccionar:'Seleccionar',abonos:'Abonos',comisiones:'Comisiones',bonos:'Bonos',arqueos:'Arqueos',reportes:'Reportes',auditoria:'Historial de operaciones',configuracion:'Mi contraseña',usuarios:'Admin'};
const mainMenu=['importar','movimientos','bonos','cobros','cierres','cerrar-corte','seleccionar','usuarios'];
const legacyHome=new Set(['resumen','ventas','cobranza']);
const routeNames=['Minatitlán Centro','Coatzacoalcos','Cosoleacaque','Jáltipan','Acayucan','Nanchital','Agua Dulce','Las Choapas','Oteapan','Chinameca'];
const names=['María López','Ana Martínez','Gabriela Torres','Lucía Hernández','Sofía Ramírez','Carmen Morales','Elena Cruz','Patricia Reyes','Daniela Méndez','Rosa Jiménez','Claudia Santos','Andrea Ruiz','Martha Castro','Laura Ortiz','Isabel Flores','Teresa Aguilar','Beatriz Díaz','Silvia Romero','Verónica Ramos','Adriana Vega'];
let sales=names.map((name,i)=>({id:i+1,name,folio:`V-${String(1042+i).padStart(5,'0')}`,route:i%10,amount:Math.round((1800+i*183)/50)*50,basePaid:0}));
initializeWorkflow();
let payments=ledger.payments;
let page='inicio',query='',routeFilter='',statusFilter='',saleFrom='',saleTo='',paymentSaleId=null;
const mxn=n=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN',maximumFractionDigits:2}).format(n);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const normalize=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const paid=s=>operationFor(s)?.pagoCliente||0;
const balance=s=>s.cancelledOn?0:operationFor(s)?.saldo??s.amount;
const status=s=>s.cancelledOn?'Cancelado':balance(s)===0?'Liquidado':paid(s)>0?'Con abonos':'Pendiente';
const initials=s=>String(s).trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('');
const routeLabel=sale=>routeNames[sale.route]||ledger.advisors.find(a=>a.id===sale.advisor)?.name||'Sin grupo asignado';
const liveMode=()=>!!window.AmorRemote?.live;
const filtered=()=>workSales().filter(s=>(!query||normalize(s.name+' '+s.folio).includes(normalize(query)))&&(routeFilter===''||s.route===Number(routeFilter))&&(!statusFilter||status(s)===statusFilter)&&(!saleFrom||s.date>=saleFrom)&&(!saleTo||s.date<=saleTo));
const button=(label,action,style='primary')=>`<button class="button ${style}" data-action="${action}">${label}</button>`;
const head=(title,description,actions='')=>`<section class="page-top"><div><h1>${title}</h1>${description?`<p class="subtitle">${description}</p>`: ''}</div><div class="page-actions">${actions}</div></section>`;
function filterBar(){
 return `<div class="filters client-filters">
  <label>Buscar cliente o folio<input id="search" type="search" value="${esc(query)}"></label>
  <label>Desde<input id="sale-from" type="date" value="${esc(saleFrom)}"></label>
  <label>Hasta<input id="sale-to" type="date" value="${esc(saleTo)}"></label>
  <label>Estado<select id="status-filter"><option value="">Todos</option>${['Pendiente','Con abonos','Liquidado','Cancelado'].map(s=>`<option ${statusFilter===s?'selected':''}>${s}</option>`).join('')}</select></label>
 </div>`;
}
function rows(list){const salesWithPayments=new Set(payments.map(p=>p.sale));return list.map(s=>`<tr><td><div class="client"><span class="initials">${esc(initials(s.name))}</span><div><strong>${esc(s.name)}</strong><small>${esc(routeLabel(s))}</small></div></div></td><td>${esc(s.folio)}</td><td class="money">${mxn(s.amount)}</td><td class="money"><strong>${mxn(balance(s))}</strong></td><td><span class="pill ${s.cancelledOn?'cancelled':balance(s)===0?'green':paid(s)>0?'gray':''}">${status(s)}</span></td><td>${s.cancelledOn?'—':`<button class="table-action" data-pay="${s.id}">${operationFor(s)?'Ver cobro ↗':'Registrar cobro ↗'}</button>`}</td></tr>`).join('');}
function table(list){return `<div class="table-scroll"><table><thead><tr><th>CLIENTE / GRUPO</th><th>FOLIO</th><th>VENTA</th><th>SALDO</th><th>ESTADO</th><th>ACCIÓN</th></tr></thead><tbody>${rows(list)}</tbody></table>${list.length?'':'<div class="empty">No hay ventas que coincidan con estos filtros.</div>'}</div>`;}
function routes(){return head('Tus rutas','Tus grupos, una sola vista. Elige una para consultar sus ventas.')+`<div class="route-grid">${routeNames.map((r,i)=>{const list=sales.filter(s=>s.route===i);return `<article class="panel route-card"><div class="route-card-top"><span class="eyebrow">RUTA ${String(i+1).padStart(2,'0')}</span><span class="pill gray">${liveMode()?(ledger.groups[i]?.open?'Abierto':'Cerrado'):'Demostración'}</span></div><h3>${esc(r)}</h3><p class="muted">Ventas y seguimiento de cobranza</p><div class="route-summary"><span>Ventas<strong>${list.length}</strong></span><span>Saldo pendiente<strong class="money">${mxn(list.reduce((a,s)=>a+balance(s),0))}</strong></span></div><button class="button secondary" data-route="${i}">Ver cobranza de la ruta <span>↗</span></button></article>`;}).join('')}</div>`;}
function collection(){
 const list=filtered();
 return head('Búsqueda de clientes','',button('Descargar CSV','export','secondary'))
  +`<section class="panel standalone-table">${filterBar()}<div id="table-container">${table(list)}</div>
   <div class="panel-foot"><span id="row-count">${list.length} notas</span><span>MXN</span></div></section>`;
}
function abonos(){
 const sale=sales.find(s=>s.id===paymentSaleId);
 const list=payments.filter(p=>!sale||p.sale===sale.id);
 return head('Historial de abonos',sale?esc(sale.name+' · '+sale.folio):'',`<a class="button secondary" href="#inicio">Volver</a>`)
  +`<section class="panel"><div class="table-scroll"><table><thead><tr><th>CLIENTE</th><th>FECHA</th><th>IMPORTE</th><th>FORMA DE PAGO</th><th>OBSERVACIONES</th></tr></thead>
  <tbody>${[...list].reverse().map(p=>`<tr><td>${esc(sales.find(s=>s.id===p.sale)?.name||'Venta no disponible')}</td><td>${esc(new Date(p.date).toLocaleString('es-MX'))}</td><td>${mxn(p.amount)}</td><td>${p.correction?'Corrección · ':''}${esc(p.method)}</td><td>${esc(p.notes||'—')}</td></tr>`).join('')}</tbody></table></div>${list.length?'':'<div class="empty">Aún no hay abonos registrados.</div>'}</section>`;
}
function reports(){if(liveMode()||typeof detailedReportsView==='function'&&['cobros','cierres'].includes(page))return detailedReportsView();return head('Reportes claros, mejores decisiones.','Descarga la información de demostración para revisar ventas y abonos.')+`<div class="report-grid">${[['Ventas y saldos','Todas las ventas de ejemplo con importes, abonos y saldo pendiente.','export'],['Abonos registrados','Los abonos de prueba capturados en este navegador.','export-payments'],['Resumen por ruta','Totales de venta, cobranza y saldo para cada uno de tus grupos.','export-routes']].map(([title,desc,action])=>`<article class="panel report-card"><p class="eyebrow">ARCHIVO CSV · EXCEL</p><h2>${title}</h2><p class="muted">${desc}</p>${button('↓ Descargar reporte',action,'secondary')}</article>`).join('')}</div>`;}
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
function availableSection(key){
 if(!Object.hasOwn(sections,key))return false;
 if(key==='usuarios')return !!window.AmorRemote?.admin;
 if(key==='movimientos'||key==='bonos')return !liveMode()||!!workGroup();
 return true;
}
function render(){
 if(legacyHome.has(page)||!availableSection(page))page='inicio';
 renderWorkspace();
 document.getElementById('breadcrumb').textContent=sections[page];
 document.getElementById('nav').innerHTML=mainMenu.filter(availableSection).map(key=>key==='seleccionar'
  ?'<button type="button" data-open-work>Seleccionar</button>'
  :`<a href="#${key}" ${page===key?'aria-current="page"':''}>${sections[key]}</a>`).join('');
 const views={inicio:collection,rutas:routes,grupos:groupsView,nuevaVenta:salesEntryView,movimientos:auxiliaryView,
  cobros:reports,cierres:reports,'cerrar-corte':()=>cutView(true),seleccionar:groupsView,
  abonos,comisiones:fullCommissionsView,bonos:bonosView,arqueos:cutView,reportes:reports,auditoria:auditView,
  configuracion:settings,importar:()=>importView(),usuarios:()=>usersView()};
 document.getElementById('main').innerHTML=views[page]();
}
function refreshTable(){
 const list=filtered();
 document.getElementById('table-container').innerHTML=table(list);
 document.getElementById('row-count').textContent=`${list.length} notas`;
}
function navigate(){
 const next=location.hash.slice(1)||'inicio';
 const previous=page;
 page=availableSection(next)?next:'inicio';
 if(next!=='abonos')paymentSaleId=null;
 if(next==='inicio'&&previous!=='inicio')routeFilter='';
 render();
 if(next==='cerrar-corte'&&liveMode()&&!workGroup())openWorkspace();
 window.scrollTo(0,0);
}
function toast(msg){const el=document.getElementById('toast');el.textContent=msg;el.style.display='block';clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.style.display='none',4500);}
function openPayment(id){openOperation(id);}
function csv(filename,rows){const protect=v=>typeof v==='string'&&/^(?:[\t\r\n]|\s*[=+\-@])/.test(v)?"'"+v:v;const content='\uFEFF'+rows.map(row=>row.map(value=>'"'+String(protect(value??'')).replace(/"/g,'""')+'"').join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8;'}));const a=document.createElement('a');a.href=url;a.download=filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);toast(liveMode()?'Reporte descargado.':'Reporte de demostración descargado.');}
function exportSales(){csv(liveMode()?'SICAR_ventas.csv':'AMOR_ventas_DEMO.csv',[['Folio','Cliente','Ruta','Venta','Modalidad','Nota crédito','Ganancia vendedora','Ajuste','Comisión promotora','Abonado','Saldo','Estado','Fecha de cancelación'],...filtered().map(s=>[s.folio,s.name,routeLabel(s),s.amount,operationFor(s)?.tipo||'',operationFor(s)?.nota||0,operationFor(s)?.gananciaVendedora||0,operationFor(s)?.ajuste||0,operationFor(s)?.comisionPromotora||0,paid(s),balance(s),status(s),s.cancelledOn||''])]);}
document.addEventListener('click',event=>{if(event.target.closest('a[href="#cerrar-corte"]')&&location.hash==='#cerrar-corte'&&!workGroup())openWorkspace();const pay=event.target.closest('[data-pay]');if(pay){openPayment(pay.dataset.pay);return;}const history=event.target.closest('[data-sale-payments]');if(history){paymentSaleId=Number(history.dataset.salePayments);if(page==='abonos')render();return;}const route=event.target.closest('[data-route]');if(route){event.preventDefault();routeFilter=route.dataset.route;query='';statusFilter='';if(location.hash==='#inicio'){page='inicio';render();}else location.hash='ventas';return;}const action=event.target.closest('[data-action]')?.dataset.action;if(action==='payment')openPayment();if(action==='rutas')location.hash='rutas';if(action==='export')exportSales();if(action==='export-payments')csv('AMOR_abonos_DEMO.csv',[['Folio','Cliente','Fecha','Monto','Forma','Observaciones'],...payments.map(p=>{const s=sales.find(s=>s.id===p.sale);return [s.folio,s.name,p.date,p.amount,p.method,p.notes];})]);if(action==='export-routes')csv('AMOR_rutas_DEMO.csv',[['Ruta','Ventas','Total vendido','Total abonado','Saldo'],...routeNames.map((r,i)=>{const list=sales.filter(s=>s.route===i);return [r,list.length,list.reduce((a,s)=>a+s.amount,0),list.reduce((a,s)=>a+paid(s),0),list.reduce((a,s)=>a+balance(s),0)];})]);if(action==='refresh'&&liveMode())window.AmorRemote.refresh().then(()=>toast('Datos actualizados.')).catch(error=>toast(error.message));if(action==='reset'&&!liveMode()&&confirm('¿Borrar los cobros, abonos y comisiones de demostración de este navegador?')){try{saveLedger({...ledger,operations:[],payments:[],commissions:[],differences:[],recoveries:[],enrollments:[],overdue:[],closings:[],audit:[],commands:[],groups:ledger.groups.map(g=>({...g,open:true,closedAt:null}))});render();toast('Demostración restablecida.');}catch{toast('No se pudo restablecer el almacenamiento.');}}});
document.addEventListener('input',event=>{if(event.target.id==='search'){query=event.target.value;refreshTable();}});
document.addEventListener('change',event=>{
 const field=event.target;
 if(field.id==='status-filter')statusFilter=field.value;
 else if(field.id==='sale-from')saleFrom=field.value;
 else if(field.id==='sale-to')saleTo=field.value;
 else return;
 refreshTable();
});
window.addEventListener('hashchange',navigate);navigate();
