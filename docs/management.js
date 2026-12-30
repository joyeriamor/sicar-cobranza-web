'use strict';
function initializeWorkflow(){
 ledger=AmorWorkflow.normalize(ledger);
 if(!ledger.groups.length)ledger.groups=routeNames.map((name,i)=>({id:i+1,name,advisor:'demo-advisor',open:true,special:false}));
 if(!ledger.advisors.length)ledger.advisors=[{id:'demo-advisor',name:'Asesor de demostración'}];
 if(!ledger.sales.length)ledger.sales=sales;
 sales=ledger.sales;
 for(const o of ledger.operations)o.group??=(sales.find(s=>s.id===o.sale)?.route??0)+1;
 for(const p of ledger.payments)p.group??=(sales.find(s=>s.id===p.sale)?.route??0)+1;
 for(const c of ledger.commissions){c.group??=(sales.find(s=>s.id===c.sale)?.route??0)+1;c.id??='sale-'+c.sale;c.paid??=false;}
 syncCatalogs();
}
function syncCatalogs(){sales=ledger.sales;routeNames.splice(0,routeNames.length,...ledger.groups.map(groupCaption));}
function commitCommand(type,data,id=crypto.randomUUID()){
 const next=AmorWorkflow.apply(ledger,{id,type,data});saveLedger(next);syncCatalogs();render();return next;
}
let activeGroupId=null;
let workAdvisorId=null,workSelectionComplete=false;
const operatorWorkspace=()=>window.AmorRemote?.live&&!window.AmorRemote.admin;
// Scope every work view to the selected advisor within the authorized snapshot.
const workGroups=()=>operatorWorkspace()?ledger.groups.filter(g=>workAdvisorId&&g.advisor===workAdvisorId):ledger.groups;
const canViewWorkGroup=id=>!operatorWorkspace()||workGroups().some(g=>g.id===Number(id));
const workEntries=list=>{if(!operatorWorkspace())return list;const ids=new Set(workGroups().map(g=>g.id));return list.filter(x=>ids.has(x.group));};
const workGroup=()=>workGroups().find(g=>g.id===activeGroupId&&g.open);
const canWriteInGroup=id=>!operatorWorkspace()||workGroup()?.id===Number(id);
const workPrompt='<p class="empty">Selecciona un grupo de trabajo para registrar movimientos. <button type="button" class="button secondary" data-open-work>Cambiar asesor o grupo</button></p>';
const workSales=()=>operatorWorkspace()?sales.filter(s=>workAdvisorId&&s.advisor===workAdvisorId):sales;

function resetWorkspace(){
 if(typeof resetPendingWorkspace==='function')resetPendingWorkspace();
 cutAdvisorFilter='';
 resetCutHistory();
 workAdvisorId=null;
 activeGroupId=null;
 workSelectionComplete=false;
 const dialog=document.getElementById('work-dialog');
 if(dialog?.open)dialog.close();
}

function renderWorkspace(){
 const bar=document.getElementById('work-context');
 bar.hidden=!operatorWorkspace()||!workSelectionComplete;
 if(bar.hidden){bar.innerHTML='';return;}
 const advisor=ledger.advisors.find(a=>a.id===workAdvisorId);
 bar.innerHTML=`<span>${advisor?`<strong>${esc(advisorCaption(advisor))}</strong> · `:''}${esc(workGroup()?.name||'Sin grupo activo')}</span>
  <button type="button" class="button secondary" data-open-work>Cambiar asesor o grupo</button>`;
}

function openWorkspace(required=false){
 const dialog=document.getElementById('work-dialog');
 if(dialog.open||!operatorWorkspace())return;
 const form=dialog.querySelector('form');
 form.dataset.required=String(required);
 renderWorkspaceStep(form,'advisor',workAdvisorId);
 dialog.showModal();
 form.querySelector('select,button').focus();
}

function requireWorkspace(role){
 if(role==='usuario'&&!workSelectionComplete)openWorkspace(true);
}

function renderWorkspaceStep(form,step,advisorId){
 form.dataset.step=step;
 form.dataset.advisor=advisorId??'';
 const advisor=ledger.advisors.find(a=>a.id===advisorId);
 const groups=ledger.groups.filter(g=>g.open&&g.advisor===advisorId);
 const title=step==='advisor'?'¿Con qué asesor vas a trabajar?':step==='create'?'Agregar grupo':'¿Con qué grupo vas a trabajar?';
 const cancel=form.dataset.required==='true'
  ?'<button type="button" class="button secondary" data-work-action="signout">Salir de la sesión</button>'
  :'<button type="button" class="button secondary" data-work-action="cancel">Cancelar</button>';
 const fieldset=step==='advisor'
  ?(ledger.advisors.length?`<label>Asesor<select name="advisor" required><option value="">Selecciona un asesor</option>
    ${ledger.advisors.map(a=>`<option value="${esc(a.id)}" ${a.id===advisorId?'selected':''}>${esc(advisorCaption(a))}</option>`).join('')}
    </select></label>`:'<p>No hay asesores disponibles para tu cuenta.</p>')
  :`<p class="muted">Asesor de trabajo <strong>${esc(advisorCaption(advisor))}</strong></p>`+
   (step==='create'?field('name','Nombre del grupo','text','','maxlength="100"'):
    groups.length?`<label>Grupo abierto<select name="group" required><option value="">Selecciona un grupo</option>
      ${groups.map(g=>`<option value="${g.id}" ${g.id===activeGroupId?'selected':''}>${esc(g.name)}</option>`).join('')}</select></label>`:
     '<p class="muted">Este asesor aún no tiene grupos abiertos disponibles.</p>');
 const actions=step==='advisor'
  ?cancel+(ledger.advisors.length?'<button type="submit" class="button primary">Continuar</button>':'<button type="button" class="button primary" data-work-action="without">Entrar sin grupo</button>')
  :step==='group'?
   '<button type="button" class="button secondary" data-work-action="advisor">Volver</button><button type="button" class="button secondary" data-work-action="without">Entrar sin grupo</button><button type="button" class="button secondary" data-work-action="create">Agregar grupo</button>'+
   (groups.length?'<button type="submit" class="button primary">Usar grupo</button>':'')
  :'<button type="button" class="button secondary" data-work-action="group">Volver</button><button type="submit" class="button primary">Guardar y usar grupo</button>';
 form.innerHTML=`<div class="dialog-head"><h2 id="work-title">${title}</h2></div>${fieldset}
  <p class="management-error" role="alert"></p><div class="dialog-actions">${actions}</div>`;
}

function setWorkspace(advisorId,groupId=null){
 if(typeof resetPendingWorkspace==='function')resetPendingWorkspace();
 const group=ledger.groups.find(g=>g.id===Number(groupId)&&g.open);
 if(groupId&&!group)throw new Error('El grupo ya no está disponible. Vuelve a seleccionar un grupo abierto.');
 if(group&&group.advisor!==advisorId){
  const advisor=ledger.advisors.find(a=>a.id===group.advisor);
  throw new Error(`El grupo abierto ya pertenece a ${advisor?.name||'otro asesor'}. Vuelve y selecciona ese asesor para usarlo.`);
 }
 if(advisorId&&!ledger.advisors.some(a=>a.id===advisorId))throw new Error('El asesor ya no está disponible para tu cuenta.');
 workAdvisorId=advisorId||null;
 activeGroupId=group?.id??null;
 workSelectionComplete=true;
 cutAdvisorFilter='';
 resetCutHistory();
 cutGroup=group?.id??workGroups()[0]?.id;
 resetCommissionView();
 resetAuditPage();
 query='';
 routeFilter='';
 collectionRouteFilter='';
 collectionGroupFilter='';
 statusFilter='';
 collectionFrom='';
 collectionTo='';
 collectionPage=1;
 if(typeof clearImportPreview==='function')clearImportPreview();
 if(typeof resetReportWorkspace==='function')resetReportWorkspace();
 document.getElementById('work-dialog').close();
 render();
 document.querySelector('#work-context [data-open-work]')?.focus();
}

document.getElementById('work-dialog').addEventListener('cancel',event=>{
 const {dataset}=event.currentTarget.querySelector('form');
 if(dataset.required==='true'||dataset.busy)event.preventDefault();
});

function groupDate(date){
 return date?new Date(date).toLocaleDateString('es-MX',{timeZone:'America/Mexico_City',day:'numeric',month:'short',year:'numeric'}):'—';
}
function groupCaption(group){
 return group.open?group.name:`${group.name} · cierre ${groupDate(group.closedAt)} · #${group.id}`;
}
function advisorCaption(advisor){
 return advisor?.routeNumber?`${advisor.name} · Ruta ${advisor.routeNumber}`:advisor?.name||'';
}
const groupChoices=(selected,openOnly=false)=>workGroups().filter(g=>!openOnly||g.open).map(g=>`<option value="${g.id}" ${Number(selected)===g.id?'selected':''}>${esc(groupCaption(g))}</option>`).join('');
function field(name,label,type='text',value='',extra=''){return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra} required></label>`;}
function groupSelect(selected=activeGroupId){
 if(operatorWorkspace()){
  const group=workGroup();
  return group?`<label>Grupo / corte<input value="${esc(group.name)}" readonly></label><input type="hidden" name="group" value="${group.id}">`:'';
 }
 return `<label>Grupo / corte<select name="group" required>${groupChoices(selected,true)}</select></label>`;
}
function formBox(type,title,fields,submit='Guardar'){return `<section class="panel report-card"><h2>${title}</h2><form data-command="${type}"><div class="form-grid">${fields}</div><p class="management-error" role="alert"></p><div class="dialog-actions"><button class="button primary">${submit}</button></div></form></section>`;}
function selectWorkGroup(id){
 const group=ledger.groups.find(g=>g.id===Number(id)&&g.open);
 if(!group)throw new Error('Selecciona un grupo abierto que esté disponible para tu cuenta.');
 activeGroupId=group.id;
 pickCutGroup(group.id);
 routeFilter='';
 collectionRouteFilter='';
 collectionGroupFilter='';
 render();
 return group;
}

function groupsView(){
 const canManage=!operatorWorkspace();
 const active=ledger.groups.find(g=>g.id===activeGroupId&&g.open);
 const hasOpenGroup=ledger.groups.some(g=>g.open);
 const advisors=ledger.advisors.map(a=>`<option value="${esc(a.id)}">${esc(advisorCaption(a))}</option>`).join('');
 const routeInput='inputmode="numeric" pattern="[0-9]{1,12}" maxlength="12"';
 const advisorForm=canManage?formBox('advisor.create','Nuevo asesor',
  field('name','Nombre','text','','maxlength="100"')+field('routeNumber','Número de ruta','text','',routeInput)):'';
 const advisorRoutes=canManage&&ledger.advisors.length?`<section class="panel">
  <div class="panel-head"><h2>Asesores y rutas</h2></div><div class="table-scroll"><table>
  <thead><tr><th>Asesor</th><th>Número de ruta</th>${window.AmorRemote?.admin?'<th>Acción</th>':''}</tr></thead><tbody>
  ${ledger.advisors.map(a=>`<tr><td>${esc(a.name)}</td><td><form data-command="advisor.route" class="inline-form">
    <input type="hidden" name="advisor" value="${esc(a.id)}">
    <input name="routeNumber" aria-label="Número de ruta de ${esc(a.name)}" value="${esc(a.routeNumber??'')}"
      ${routeInput} placeholder="Sin asignar" required>
    <button class="button secondary" type="submit">Guardar</button><p class="management-error" role="alert"></p>
  </form></td>${window.AmorRemote?.admin?`<td><button class="table-action" data-admin-advisor-remove="${esc(a.id)}">Eliminar asesor</button></td>`:''}</tr>`).join('')}</tbody></table></div></section>`:'';
 const groupForm=operatorWorkspace()?'':formBox('group.create','Nuevo grupo',
  field('name','Nombre del grupo','text','','maxlength="100"')
  +`<label>Asesor para un grupo nuevo<select name="advisor"><option value="">Selecciona un asesor</option>${advisors}</select></label>`);
 const selector=hasOpenGroup&&!operatorWorkspace()?`<section class="panel report-card"><h2>Grupo de trabajo</h2>
  ${active?`<p>Grupo activo: <strong>${esc(active.name)}</strong></p>`:''}
  <form id="select-active-group"><div class="form-grid">${groupSelect()}</div>
   <div class="dialog-actions"><button class="button secondary" type="submit">Usar grupo</button></div>
  </form></section>`:'';
 const ordered=[...workGroups()].sort((a,b)=>Number(b.open)-Number(a.open)||String(b.closedAt||'').localeCompare(String(a.closedAt||''))||b.id-a.id);
 const entries=ordered.map(g=>`<tr><td>${esc(g.name)}</td>
  <td>${esc(advisorCaption(ledger.advisors.find(a=>a.id===g.advisor)))}</td>
  <td><span class="pill ${g.open?'green':'gray'}">${g.open?'Abierto':'Cerrado'}</span></td>
  <td>${esc(groupDate(g.date))}</td><td>${esc(groupDate(g.closedAt))}</td>
  ${canManage?`<td>${g.open?`<form data-command="group.rename" class="inline-form">
    <input type="hidden" name="group" value="${g.id}"><input name="name" aria-label="Nuevo nombre de ${esc(g.name)}" required maxlength="100">
    <button class="button secondary">Guardar</button><p class="management-error" role="alert"></p></form>`:'Bloqueado'}</td>`:''}
  <td><div class="commission-actions"><button class="table-action" data-cut="${g.id}">Ver corte ↗</button>
    ${window.AmorRemote?.admin?`<button class="table-action" data-admin-cut="${g.id}">Editar corte</button>`:''}
    ${window.AmorRemote?.admin&&!g.open&&g.closedAt?`<button class="table-action" data-admin-reopen="${g.id}">Reabrir corte</button>`:''}</div></td></tr>`).join('');
 return head('Grupos y asesores','Usa un grupo abierto o crea un corte nuevo. Los cortes cerrados conservan su historial.')
  +selector+(advisorForm||groupForm?`<div class="report-grid">${advisorForm}${groupForm}</div>`:'')+advisorRoutes
  +`<section class="panel"><div class="panel-head"><h2>Cortes registrados</h2><span>${ordered.length} grupos</span></div>
    <div class="table-scroll"><table><thead><tr><th>GRUPO</th><th>ASESOR</th><th>ESTADO</th><th>APERTURA</th><th>FECHA DE CIERRE</th>${canManage?'<th>RENOMBRAR</th>':''}<th>CONSULTAR</th></tr></thead>
    <tbody>${entries}</tbody></table></div></section>`;
}
const differenceTypes=['PXC','Garantía','Contado','Cartón','REGALO X VTA ESP','REGALO AUTORIZADO','CANCELACION N. CREDITO','DEVOLUCION N. CREDITO','Bono Invitada','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar','Bono de Casa','Bono en Efectivo'];
const auxiliaryTabs={differences:'Diferencias',enrollments:'Inscripciones',overdue:'Comisiones atrasadas'};
let auxiliaryTab='differences',auxiliaryQuery='';
function auxiliaryTotals(){
 const group=workGroup();
 const entries=kind=>workEntries(ledger[kind]).filter(e=>!group||e.group===group.id);
 return [['Contratos',entries('enrollments'),'amount'],['Comisiones atrasadas',entries('overdue'),'amount'],
  ['Diferencias',entries('differences'),'paid']]
  .map(([label,list,key])=>[label,list.length,list.reduce((sum,x)=>sum+Math.round(Number(x[key]||0)*100),0)/100]);
}
function auxiliaryView(){
 const tabs=auxiliaryTabs;
 if(!Object.hasOwn(tabs,auxiliaryTab))auxiliaryTab='differences';
 const common=groupSelect()+field('name','Cliente');
 let form='';
 if(auxiliaryTab==='differences')form=formBox('difference.create','Registrar diferencia',common+field('folio','Folio')+`<label>Concepto<select name="tipo">${differenceTypes.filter(t=>!window.AmorRemote?.live||!['Bono de Casa','Bono en Efectivo','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar'].includes(t)).map(t=>`<option>${esc(t)}</option>`).join('')}</select></label>`+field('amount','Monto otorgado','number',0,'min="0" step="0.01"')+field('paid','Pago recibido','number',0,'min="0" step="0.01"')+'<label>Observaciones<textarea name="notes" maxlength="300"></textarea></label><div class="summary-total"><span class="total-label">Diferencia</span><output class="total-amount money" data-difference-preview>$0.00</output></div>');
 if(auxiliaryTab==='enrollments')form=formBox('enrollment.create','Registrar inscripción',common+field('amount','Costo de inscripción','number',100,'min="1" step="0.01"'));
 if(auxiliaryTab==='overdue')form=formBox('overdue.create','Registrar comisión atrasada',common+field('folio','Grupo de referencia')+field('month','Mes de comisión')+field('amount','Comisión por pagar','number','','min="1" step="0.01"'));
 const list=workEntries(ledger[auxiliaryTab]).filter(x=>!workGroup()||x.group===workGroup().id)
  .filter(x=>!auxiliaryQuery||normalize([x.name,x.folio,x.tipo,x.notes].join(' ')).includes(normalize(auxiliaryQuery)));
 const totals=auxiliaryTotals();
 return head('Operaciones del corte','Cada movimiento queda asociado a su grupo y conserva su efecto financiero.')+`<div class="summary-strip">${totals.map(([label,count,amount])=>summaryTotal(label+' ('+count+')',amount)).join('')}</div>`+`<div class="page-actions module-tabs">${Object.entries(tabs).map(([key,title])=>`<button class="button ${key===auxiliaryTab?'primary':'secondary'}" data-aux-tab="${key}">${title}</button>`).join('')}</div>`+(operatorWorkspace()&&!workGroup()?workPrompt:form)+`<section class="panel"><div class="panel-head"><h2>${tabs[auxiliaryTab]} registradas</h2><span>${list.length} registros</span></div><form id="auxiliary-search" class="filters"><input name="query" placeholder="Buscar cliente, folio o concepto" value="${esc(auxiliaryQuery)}"><button class="button secondary" type="submit">Buscar</button></form><div class="table-scroll"><table><thead><tr><th>FECHA</th><th>GRUPO</th><th>CLIENTE</th><th>FOLIO / CONCEPTO</th><th>IMPORTE</th><th>DETALLE</th></tr></thead><tbody>${[...list].reverse().map(x=>`<tr><td>${esc(reportMoment(x.date))}</td><td>${esc(ledger.groups.find(g=>g.id===x.group)?.name||'')}</td><td>${esc(x.name)}</td><td>${esc(x.folio||'—')} · ${esc(x.tipo||'')}</td><td>${mxn(x.amount)}</td><td>${auxiliaryTab==='differences'?`Pago ${mxn(x.paid)} · Diferencia ${mxn(x.difference)}${x.notes?' · '+esc(x.notes):''}`:auxiliaryTab==='overdue'?x.paid?`Pagada · ${esc(x.paidAt)}`:`<div class="commission-actions">${stateBadge('Pendiente')}${canWriteInGroup(x.group)?`<button class="table-action" data-overdue-pay="${esc(x.id)}">Marcar pagada</button>`:''}</div>`:esc([x.month,x.originGroup].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table></div>${list.length?'':'<p class="empty">Aún no hay movimientos registrados.</p>'}</section>`;
}
let cutGroup=1,cutAdvisorFilter='';
function pickCutGroup(id){
 const group=workGroups().find(g=>g.id===Number(id));
 if(!group)throw new Error('Selecciona el asesor de este corte.');
 cutGroup=group.id;
 // Opening a specific cut from Grupos or Resumen must not select another cut.
 if(cutAdvisorFilter&&cutAdvisorFilter!==String(group.advisor))cutAdvisorFilter=String(group.advisor);
 return group;
}
// Un folio es una referencia textual (no un número): conserva ceros iniciales.
function cutDepositRow(deposit={}){
 return `<div class="deposit-row" data-deposit-row>
  <label>Folio<input name="depositFolio" type="text" required maxlength="80" value="${esc(deposit.folio??'')}" autocomplete="off" placeholder="Ej. 5678"></label>
  <label>Monto<input name="depositAmount" type="number" required min="0.01" step="0.01" value="${esc(deposit.monto??'')}" placeholder="0.00"></label>
  <button type="button" class="button secondary" data-remove-deposit>Quitar</button></div>`;
}
function cutDepositEditor(group,close=null){
 const legacy=close&&close.deposits==null&&Number(close.deposit)>0;
 const items=close?.deposits||[];
 return `<div class="deposit-editor" data-deposit-editor data-deposit-group="${esc(group)}">
  <h3>Depósitos</h3>
  ${legacy?`<div data-legacy-deposit data-legacy-amount="${esc(close.deposit)}"><p class="muted">Depósito anterior sin folio: <strong>${mxn(close.deposit)}</strong>. Se conservará si solo corriges el efectivo o los gastos.</p>
    <button type="button" class="button secondary" data-replace-legacy-deposit>Desglosar con folios</button></div>`:''}
  <div data-deposit-rows>${items.map(cutDepositRow).join('')}</div>
  <button type="button" class="button secondary" data-add-deposit ${legacy?'disabled':''}>＋ Agregar depósito</button>
  <div class="summary-total deposit-total"><strong>Total depósitos</strong><strong class="money" data-deposit-total>${mxn(close?.deposit||0)}</strong></div>
  <p class="deposit-warning" data-deposit-warning role="status" aria-live="polite"></p></div>`;
}
function cutDepositTable(close){
 const items=close.deposits??(Number(close.deposit)>0?[{folio:'Sin folio (registro anterior)',monto:close.deposit}]:[]);
 if(!items.length)return '';
 return `<div class="deposit-detail"><h3>Detalle de depósitos</h3><div class="table-scroll"><table><thead><tr><th>Folio</th><th>Monto</th></tr></thead>
  <tbody>${items.map(d=>`<tr><td>${esc(d.folio)}</td><td class="money">${mxn(d.monto)}</td></tr>`).join('')}</tbody>
  <tfoot><tr><th>Total depósitos</th><th class="money">${mxn(close.deposit)}</th></tr></tfoot></table></div></div>`;
}
function depositRows(editor){
 return [...editor.querySelectorAll('[data-deposit-row]')].map(r=>({folio:r.querySelector('[name="depositFolio"]').value,
  monto:r.querySelector('[name="depositAmount"]').value}));
}
function depositWarningText(matches){
 return matches.map(m=>`Folio ${m.folio}: ya registrado en ${m.name} · corte #${m.group}${m.date?' · '+groupDate(m.date):''}.`).join('\n');
}
async function lookupDepositConflicts(group,folios){
 if(!folios.length)return [];
 return window.AmorRemote?.live?window.AmorRemote.verifyDeposits(group,folios):AmorWorkflow.depositConflicts(ledger,group,folios);
}
function refreshDepositTotal(editor){
 const total=editor.querySelector('[data-deposit-total]');
 try{
  const legacy=editor.querySelector('[data-legacy-deposit]');
  total.textContent=mxn(legacy?Number(legacy.dataset.legacyAmount):depositRows(editor).reduce((s,d)=>s+AmorRules.centavos(d.monto||0),0)/100);
 }catch{total.textContent='—';}
}
const depositLookupTickets=new WeakMap();
async function previewDepositFolios(editor){
 const warning=editor.querySelector('[data-deposit-warning]');
 const ticket=(depositLookupTickets.get(editor)||0)+1;
 depositLookupTickets.set(editor,ticket);
 try{
  const values=depositRows(editor).filter(d=>d.folio.trim()).map(d=>AmorWorkflow.normalizeDepositFolio(d.folio));
  if(new Set(values).size!==values.length){warning.textContent='Un folio se repite en este corte. Corrige los registros.';return;}
  warning.textContent=values.length?'Verificando folios…':'';
  const matches=await lookupDepositConflicts(Number(editor.dataset.depositGroup),values);
  if(depositLookupTickets.get(editor)===ticket&&editor.isConnected)warning.textContent=matches.length?'Verifica estos depósitos:\n'+depositWarningText(matches):'';
 }catch(e){if(depositLookupTickets.get(editor)===ticket&&editor.isConnected)warning.textContent=e.message;}
}
async function prepareCutDeposits(form,data){
 const editor=form.querySelector('[data-deposit-editor]');
 if(!editor)throw new Error('Actualiza la página para registrar los folios de depósito.');
 delete data.depositFolio;delete data.depositAmount;
 const legacy=editor.querySelector('[data-legacy-deposit]');
 if(legacy){data.deposit=Number(legacy.dataset.legacyAmount);return true;}
 const items=AmorWorkflow.normalizeDeposits(depositRows(editor));
 const signature=JSON.stringify(items);
 const matches=await lookupDepositConflicts(Number(editor.dataset.depositGroup),items.map(d=>d.folio));
 if(!form.isConnected||signature!==JSON.stringify(AmorWorkflow.normalizeDeposits(depositRows(editor))))
  throw new Error('Los depósitos cambiaron. Revisa y vuelve a guardar.');
 const warning=editor.querySelector('[data-deposit-warning]');
 warning.textContent=matches.length?'Verifica estos depósitos:\n'+depositWarningText(matches):'';
 if(matches.length&&!confirm('Verifica los folios de depósito antes de continuar:\n\n'+depositWarningText(matches)+'\n\n¿Confirmas que son depósitos válidos para este corte?'))return false;
 data.deposits=items;
 data.deposit=AmorWorkflow.totalDeposits(items);
 data.depositConflicts=matches.map(m=>({folio:m.folio,group:m.group}));
 return true;
}
document.addEventListener('click',event=>{
 const target=event.target.closest('[data-add-deposit],[data-remove-deposit],[data-replace-legacy-deposit]');
 if(!target)return;
 const editor=target.closest('[data-deposit-editor]');if(!editor)return;
 const rows=editor.querySelector('[data-deposit-rows]');
 if(target.hasAttribute('data-add-deposit')){
  if(depositRows(editor).length>=100){toast('Captura hasta 100 depósitos por corte.');return;}
  rows.insertAdjacentHTML('beforeend',cutDepositRow());
  rows.lastElementChild?.querySelector('input')?.focus();
 }else if(target.hasAttribute('data-remove-deposit')){
  target.closest('[data-deposit-row]').remove();void previewDepositFolios(editor);
 }else{
  const legacy=editor.querySelector('[data-legacy-deposit]'),amount=Number(legacy.dataset.legacyAmount);
  legacy.remove();editor.querySelector('[data-add-deposit]').disabled=false;
  rows.insertAdjacentHTML('beforeend',cutDepositRow({monto:amount}));
  rows.lastElementChild?.querySelector('input')?.focus();
 }
 refreshDepositTotal(editor);
});
document.addEventListener('input',event=>{
 const editor=event.target.closest?.('[data-deposit-editor]');
 if(!editor)return;
 if(event.target.name==='depositAmount')refreshDepositTotal(editor);
 if(event.target.name==='depositFolio'){
  depositLookupTickets.set(editor,(depositLookupTickets.get(editor)||0)+1);
  editor.querySelector('[data-deposit-warning]').textContent='';
 }
});
document.addEventListener('change',event=>{
 const editor=event.target.closest?.('[data-deposit-editor]');
 if(editor&&event.target.name==='depositFolio')void previewDepositFolios(editor);
});

function closedCutPanel(g,close,history=false){
 return `<section class="panel report-card" aria-labelledby="cut-closed-title">
   <h2 id="cut-closed-title" tabindex="-1">Corte cerrado${history?' · '+esc(g.name):''}</h2><p>${esc(reportMoment(close.date))}${history?' · #'+esc(g.id):''}</p>
   <div class="commission-actions" role="group" aria-label="Descargar reporte del corte">
    ${history&&window.AmorRemote?.admin?`<button class="button secondary" data-admin-cut="${g.id}">Editar corte</button>`:''}
    <button class="button primary" data-export-cut="${g.id}" data-cut-format="xlsx">↓ Exportar corte a Excel</button>
    <button class="button secondary" data-export-cut="${g.id}" data-cut-format="pdf">↓ Exportar corte a PDF</button>
   </div>
   <dl class="calculation">${[['Efectivo',close.cash],['Depósitos',close.deposit],['Gastos',close.totalGastos],['Por entregar',close.esperado,true],['Total entregado',close.totalEntregado,true],['Diferencia',close.difference,true]].map(([k,v,top])=>`<div${top?' class="summary-total summary-total-primary"':''}><dt>${k}</dt><dd class="money">${mxn(v)}</dd></div>`).join('')}</dl>
   ${cutDepositTable(close)}<ul>${close.expenses.map(e=>`<li>${esc(e.concept)}: ${mxn(e.monto)}</li>`).join('')}</ul></section>`;
}

let cutHistoryFilters={advisor:'',query:'',from:'',to:''},cutHistorySelected=null;
function resetCutHistory(){
 cutHistoryFilters={advisor:'',query:'',from:'',to:''};cutHistorySelected=null;
}
function cutHistoryRows(filters=cutHistoryFilters){
 const groups=new Map(workGroups().filter(g=>!g.open).map(g=>[g.id,g]));
 const term=normalize(filters.query.trim());
 return ledger.closings.flatMap(close=>{
  const group=groups.get(close.group);
  if(!group||filters.advisor&&String(group.advisor)!==filters.advisor)return [];
  const date=reportDate(close.date);
  if(filters.from&&date<filters.from||filters.to&&date>filters.to)return [];
  if(term&&!normalize([group.name,group.id,...(close.deposits||[]).map(d=>d.folio)].join(' ')).includes(term))return [];
  return [{group,close}];
 }).sort((a,b)=>String(b.close.date).localeCompare(String(a.close.date))||b.group.id-a.group.id);
}
function openCutHistory(id){
 const found=workGroups().find(g=>g.id===Number(id)&&!g.open&&ledger.closings.some(c=>c.group===g.id));
 if(!found)throw new Error('El corte no está disponible para tu asesor.');
 resetCutHistory();cutHistorySelected=found.id;
 if(location.hash==='#cortes'){page='cortes';render();}else location.hash='cortes';
}
function cutHistoryView(){
 const limited=operatorWorkspace();
 const advisors=ledger.advisors.filter(a=>!limited||a.id===workAdvisorId);
 if(limited)cutHistoryFilters.advisor=String(workAdvisorId??'');
 else if(cutHistoryFilters.advisor&&!advisors.some(a=>String(a.id)===cutHistoryFilters.advisor))cutHistoryFilters.advisor='';
 const f=cutHistoryFilters,rows=cutHistoryRows(f);
 const selection=rows.find(r=>r.group.id===cutHistorySelected);
 if(!selection)cutHistorySelected=null;
 const filters=`<section class="panel report-card"><form id="cut-history-filter"><div class="form-grid cut-history-filters">
  <label>Asesor<select name="advisor" ${limited?'disabled':''}>${limited?(advisors.length?'':'<option value="">Selecciona un asesor de trabajo</option>'):'<option value="">Todos los asesores</option>'}${advisors.map(a=>`<option value="${esc(a.id)}" ${f.advisor===String(a.id)?'selected':''}>${esc(advisorCaption(a))}</option>`).join('')}</select></label>
  <label>Grupo o folio de depósito<input name="query" type="search" value="${esc(f.query)}" maxlength="200" placeholder="Buscar"></label>
  <label>Desde<input name="from" type="date" value="${esc(f.from)}"></label><label>Hasta<input name="to" type="date" value="${esc(f.to)}"></label>
  </div><p class="management-error" role="alert"></p><div class="dialog-actions"><button type="button" class="button secondary" data-cut-history-clear>Limpiar</button><button class="button primary" type="submit">Buscar</button></div></form></section>`;
 const details=selection?closedCutPanel(selection.group,selection.close,true):'';
 const table=`<section class="panel cut-history-panel"><div class="panel-head"><h2>Cortes cerrados</h2><strong>${rows.length} ${rows.length===1?'corte':'cortes'}</strong></div>
  ${rows.length?`<div class="table-scroll"><table><thead><tr><th>Fecha de cierre</th><th>Grupo</th><th>Asesor</th><th>Por entregar</th><th>Depósitos</th><th>Total entregado</th><th>Diferencia</th><th>Acciones</th></tr></thead><tbody>
  ${rows.map(({group:g,close:c})=>`<tr ${g.id===cutHistorySelected?'class="cut-history-selected"':''}><td>${esc(reportDay(c.date))}</td><td><strong>${esc(g.name)}</strong><small class="muted cut-history-id">Corte #${esc(g.id)}</small></td><td>${esc(advisorCaption(advisors.find(a=>a.id===g.advisor))||'—')}</td>
   <td class="money">${mxn(c.esperado)}</td><td class="money">${mxn(c.deposit)}</td><td class="money">${mxn(c.totalEntregado)}</td><td class="money">${mxn(c.difference)}</td>
   <td><div class="commission-actions"><button type="button" class="table-action" data-cut-history-detail="${g.id}">Ver detalle</button><button type="button" class="table-action" data-export-cut="${g.id}" data-cut-format="xlsx">Excel</button><button type="button" class="table-action" data-export-cut="${g.id}" data-cut-format="pdf">PDF</button>
    ${window.AmorRemote?.admin?`<button type="button" class="table-action" data-admin-cut="${g.id}">Editar corte</button>`:''}</div></td></tr>`).join('')}
  </tbody></table></div>`:'<p class="empty">No se encontraron cortes cerrados con estos filtros.</p>'}</section>`;
 return head('Cortes','Consulta los cortes realizados, sus depósitos y reportes.')+filters+details+table;
}
function cutView(){
 const limited=operatorWorkspace();
 const advisors=ledger.advisors.filter(a=>!limited||a.id===workAdvisorId);
 if(limited)cutAdvisorFilter=String(workAdvisorId??'');
 else if(cutAdvisorFilter&&!advisors.some(a=>String(a.id)===cutAdvisorFilter))cutAdvisorFilter='';
 const groups=workGroups().filter(g=>!cutAdvisorFilter||String(g.advisor)===cutAdvisorFilter);
 const g=groups.find(g=>g.id===cutGroup)||groups[0];
 cutGroup=g?.id??null;
 const controls=`<div class="form-grid cut-filters">
  <label>Asesor<select id="cut-advisor" ${limited?'disabled':''}>${limited?(advisors.length?'':'<option value="">Selecciona un asesor de trabajo</option>'):'<option value="">Todos los asesores</option>'}${advisors.map(a=>`<option value="${esc(a.id)}" ${cutAdvisorFilter===String(a.id)?'selected':''}>${esc(advisorCaption(a))}</option>`).join('')}</select></label>
  <label>Grupo / corte<select id="cut-group" ${g?'':'disabled'}>${groups.length?groups.map(item=>`<option value="${esc(item.id)}" ${item.id===cutGroup?'selected':''}>${esc(groupCaption(item))}</option>`).join(''):'<option value="">Sin cortes disponibles</option>'}</select></label>
 </div>`;
 let html=head('Arqueo y cierres','El importe se calcula desde los movimientos del grupo; los gastos se restan antes de conciliar.',g&&window.AmorRemote?.admin?`<button class="button primary" data-admin-cut="${g.id}">Editar corte</button>`:'')
  +`<section class="panel report-card">${controls}`;
 if(!g)return html+'<p class="empty">No hay grupos disponibles para el asesor seleccionado.</p></section>';
 const close=ledger.closings.find(c=>c.group===g.id),r=close?.report||AmorWorkflow.summary(ledger,g.id);
 const label={cobros:'Cobros',differences:'Diferencias',commissions:'Comisiones pagadas',overdue:'Comisiones atrasadas',recoveries:'Recuperaciones',enrollments:'Inscripciones',total:'Importe del corte'};
 html+=`<dl class="calculation">${Object.entries(label).map(([k,name])=>`<div${k==='total'?' class="summary-total summary-total-primary"':''}><dt>${name}</dt><dd class="money">${mxn(r[k])}</dd></div>`).join('')}</dl></section>`;
 if(close)html+=closedCutPanel(g,close);
 else if(canWriteInGroup(g.id))html+=formBox('group.close','Cerrar corte',`<input type="hidden" name="group" value="${g.id}">`+field('cash','Efectivo entregado','number',0,'min="0" step="0.01"')+cutDepositEditor(g.id)+'<div class="expense-list"><h3>Gastos</h3><div id="expense-rows"></div><button type="button" class="button secondary" data-add-expense>＋ Agregar gasto</button></div>','Guardar arqueo y cerrar corte');
 return html;
}
document.addEventListener('submit',async event=>{
 const form=event.target;
 if(form.id==='cut-history-filter'){
  event.preventDefault();
  const data=new FormData(form),from=String(data.get('from')||''),to=String(data.get('to')||'');
  if(from&&to&&from>to){form.querySelector('.management-error').textContent='La fecha Desde debe ser anterior o igual a Hasta.';return;}
  cutHistoryFilters={advisor:String(data.get('advisor')||''),query:String(data.get('query')||'').trim(),from,to};
  cutHistorySelected=null;render();return;
 }
 if(form.id==='auxiliary-search'){event.preventDefault();auxiliaryQuery=new FormData(form).get('query')||'';render();return;}
 if(form.id==='work-form'){
  event.preventDefault();
  if(form.dataset.busy)return;
  const {step,advisor}=form.dataset;
  const data=new FormData(form);
  const error=form.querySelector('.management-error');
  error.textContent='';
  try{
   if(step==='advisor'){
    const selected=data.get('advisor');
    if(!ledger.advisors.some(a=>a.id===selected))throw new Error('Selecciona un asesor disponible.');
    renderWorkspaceStep(form,'group',selected);
    form.querySelector('select,button').focus();
   }else if(step==='group'){
    const group=Number(data.get('group'));
    if(!group)throw new Error('Selecciona un grupo abierto.');
    setWorkspace(advisor,group);
   }else{
    const buttons=[...form.querySelectorAll('button')];
    const name=data.get('name').trim();
    if(!name)throw new Error('Escribe el nombre del grupo.');
    form.dataset.busy='true';
    buttons.forEach(button=>button.disabled=true);
    try{
     const result=await window.AmorRemote.command('group.create',{name,advisor});
     setWorkspace(advisor,result.id);
     toast(result.reutilizado?'Se seleccionó el grupo existente.':'Grupo creado y seleccionado.');
    }finally{
     delete form.dataset.busy;
     buttons.forEach(button=>button.disabled=false);
    }
   }
  }catch(e){error.textContent=e.message;}
  return;
 }
 if(form.id==='select-active-group'){
  event.preventDefault();
  try{selectWorkGroup(new FormData(form).get('group'));}catch(error){toast(error.message);}
  return;
 }
 const action=form.dataset?.command;
 if(!action)return;
 event.preventDefault();
 const save=form.querySelector('button[type=submit],button:not([type])');
 if(save?.disabled)return;
 try{
  if(action==='recovery.create')throw new Error('Registra las recuperaciones desde el módulo Pendientes.');
  const data=Object.fromEntries(new FormData(form));
  if(action==='admin.record.edit'&&data.kind==='commissions'&&form.elements.paid){
   if(form.elements.paid.checked&&!data.paidAt)throw new Error('Captura la fecha de pago o desmarca Comisión pagada.');
   if(!form.elements.paid.checked)data.paidAt='';
   delete data.paid;
  }
  if(action==='group.rename'&&operatorWorkspace())throw new Error('Esta acción requiere acceso de administrador.');
  if(data.group&&!canWriteInGroup(data.group))throw new Error('Selecciona este grupo como grupo de trabajo.');
  if(action==='admin.group.move'&&!confirm('¿Mover este movimiento al grupo seleccionado?'))return;
  if(action==='bonus.register'&&!confirm('¿Registrar el bono completo para este grupo?'))return;
  if(action==='group.close'){
   data.expenses=[...form.querySelectorAll('[data-expense-row]')].map(row=>({concept:row.querySelector('[name="expenseConcept"]').value,monto:row.querySelector('[name="expenseAmount"]').value}));
   if(save)save.disabled=true;
   if(!await prepareCutDeposits(form,data))return;
   if(!confirm('¿Guardar el arqueo y cerrar este corte? Los movimientos del grupo quedarán bloqueados.'))return;
  }
  const remote=window.AmorRemote?.live;
  let result;
  if(remote){
   if(save)save.disabled=true;
   result=await window.AmorRemote.command(action,data);
  }else{
   form.dataset.commandId??=crypto.randomUUID();
   commitCommand(action,data,form.dataset.commandId);
  }
  if(action==='group.close'){
   const closedGroup=Number(data.group);
   if(cutGroup!==closedGroup){
    pickCutGroup(closedGroup);
    if(page==='arqueos')render();
   }
   if(page==='arqueos')document.getElementById('cut-closed-title')?.focus();
   toast('Corte cerrado. Descarga el reporte en Excel o PDF.');
  }else if(remote&&action==='group.create'){
   selectWorkGroup(result.id);
   toast(result.reutilizado?'Se seleccionó el grupo existente.':'Grupo creado y seleccionado.');
  }else if(action==='admin.group.move'){
   toast('Movimiento asignado al grupo seleccionado.');
  }else if(action==='admin.group.remove'){
   toast('Grupo eliminado. Los folios originales siguen disponibles para cobrar.');
  }else{
   toast(remote?'Operación guardada correctamente.':'Operación guardada en este navegador.');
  }
  if(remote&&action==='profile.set')void loadUsers().catch(error=>toast(error.message));
 }catch(e){form.querySelector('.management-error').textContent=e.message;}
 finally{if(save)save.disabled=false;}
});
function previewDifference(form,changed){
 const {tipo,amount,paid}=form.elements;
 if(changed==='tipo'){
  amount.value=tipo.value==='Bono Invitada'?'700':'0';
  paid.value=amount.value;
 }
 if(changed==='amount'&&['Bono Invitada','CANCELACION N. CREDITO','DEVOLUCION N. CREDITO'].includes(tipo.value))paid.value=amount.value;
 form.querySelector('[data-difference-preview]').textContent=mxn((Math.round(Number(paid.value)*100)-Math.round(Number(amount.value)*100))/100);
}
document.addEventListener('input',event=>{
 const form=event.target.form;
 if(form?.dataset.command==='difference.create'&&['tipo','amount','paid'].includes(event.target.name))previewDifference(form,event.target.name);
});
document.addEventListener('change',event=>{
 if(event.target.id==='cut-advisor'&&!operatorWorkspace()){cutAdvisorFilter=event.target.value;render();}
 if(event.target.id==='cut-group'){pickCutGroup(event.target.value);render();}
});
document.addEventListener('click',async event=>{
 const target=event.target.closest('button');if(!target)return;
 try{
  if(target.hasAttribute('data-open-work'))openWorkspace();
  if(target.dataset.workAction){
   const form=target.form,action=target.dataset.workAction;
   if(form.dataset.busy)return;
   if(action==='signout')document.getElementById('sign-out').click();
   else if(action==='cancel')document.getElementById('work-dialog').close();
   else if(action==='without')setWorkspace(form.dataset.advisor);
   else{
    renderWorkspaceStep(form,action,form.dataset.advisor);
    form.querySelector('select,input,button').focus();
   }
  }
  if(Object.hasOwn(auxiliaryTabs,target.dataset.auxTab)){auxiliaryTab=target.dataset.auxTab;auxiliaryQuery='';render();}
  if(target.dataset.cut){
   const g=pickCutGroup(target.dataset.cut);
   if(!g.open&&ledger.closings.some(c=>c.group===g.id))openCutHistory(g.id);
   else if(location.hash==='#arqueos'){page='arqueos';render();}else location.hash='arqueos';
  }
  if(target.hasAttribute('data-cut-history-clear')){resetCutHistory();render();}
  if(target.dataset.cutHistoryDetail){
   const row=cutHistoryRows().find(r=>r.group.id===Number(target.dataset.cutHistoryDetail));
   if(!row)throw new Error('Este corte ya no está disponible.');
   cutHistorySelected=row.group.id;render();document.getElementById('cut-closed-title')?.focus();
  }
  if(target.hasAttribute('data-add-expense'))document.getElementById('expense-rows').insertAdjacentHTML('beforeend',`<div data-expense-row class="expense-row"><input name="expenseConcept" placeholder="Concepto" aria-label="Concepto del gasto" required><input name="expenseAmount" type="number" min="0.01" step="0.01" placeholder="0.00" aria-label="Importe del gasto" required><button type="button" class="button secondary" data-remove-expense>Quitar</button></div>`);
  if(target.hasAttribute('data-remove-expense'))target.closest('[data-expense-row]').remove();
  if(target.dataset.overduePay&&confirm('¿Marcar la comisión atrasada como pagada?'))await runManagementCommand('overdue.pay',{id:target.dataset.overduePay});
  if(target.dataset.exportCut){
   if(target.disabled)return;
   target.disabled=true;
   try{await exportCutFile(Number(target.dataset.exportCut),target.dataset.cutFormat);}
   finally{target.disabled=false;}
  }
 }catch(e){toast(e.message);}
});

async function runManagementCommand(action,data){
 if(window.AmorRemote?.live){
  const record=(action==='overdue.pay'?ledger.overdue:ledger.commissions).find(row=>row.id===data.id);
  if(!canWriteInGroup(record?.group))throw new Error('Selecciona este grupo como grupo de trabajo.');
  const result=await window.AmorRemote.command(action,data);
  toast('Operación guardada correctamente.');
  return result;
 }
 return commitCommand(action,data);
}

// Translate the existing audit records without modifying the stored history.
const auditActions=Object.freeze({
 'advisor.create':'Alta de asesor','advisor.route':'Cambio de ruta del asesor','admin.advisor.remove':'Eliminación de asesor',
 'group.create':'Apertura de corte','group.rename':'Cambio de nombre del grupo','group.close':'Cierre de corte',
 'group.assign':'Cambio de acceso al grupo','admin.group.reopen':'Reapertura de corte','admin.group.remove':'Eliminación de grupo',
 'admin.group.move':'Traslado de registro entre grupos','sale.create':'Registro de folio','sale.import':'Importación de reporte',
 'sale.informative':'Asignación de folio informativo','sale.attendance':'Registro de asistencia','cobro.guardar':'Registro de cobro','cobro.corregir':'Corrección de cobro',
 'commission.mark':'Marcación de comisión','commission.select':'Selección de comisión','commission.pay':'Pago de comisión',
 'commission.batch_select':'Selección de comisiones','commission.batch_pay':'Pago de comisiones',
 'pending.import':'Importación de pendientes','pending.pay':'Abono de pendiente',
 'difference.create':'Registro de diferencia','recovery.create':'Registro de recuperación','enrollment.create':'Registro de inscripción',
 'overdue.create':'Registro de comisión atrasada','overdue.pay':'Pago de comisión atrasada','bonus.register':'Registro de bono',
 'profile.bootstrap':'Activación del administrador','profile.create':'Alta de usuario','profile.set':'Cambio de permisos de usuario',
 'admin.tickets':'Cambio de configuración de tickets','admin.record.edit':'Corrección administrativa',
 'admin.cut.edit':'Edición de corte','admin.cut.delete':'Eliminación administrativa del corte','admin.record.delete':'Eliminación de registro','operation.reset':'Reinicio de datos de operación'
});
const auditLabels=Object.freeze({
 cobranza:'Cobro',cobro:'Cobro',comision:'Comisión',comisiones:'Comisiones',abono:'Abono',movimiento:'Importe del movimiento',
 nombre:'Nombre',cliente_nombre:'Cliente',usuario:'Usuario',rol:'Nivel de acceso',activo:'Cuenta activa',
 folio:'Folio',folio_nota_credito:'Folio de nota de crédito',tipo:'Modalidad / tipo',concepto:'Concepto',
 monto:'Importe',monto_neto:'Monto neto',monto_base:'Base del cobro',monto_consigna_mixta:'Consigna mixta',
 monto_especial_mixta:'Especial mixto',nota_credito:'Nota de crédito',ganancia_vendedora:'Ganancia vendedora',
 porcentaje_ganancia:'Porcentaje de ganancia',comision_promotora:'Comisión promotora',pago_cliente:'Pago acumulado',
 saldo:'Saldo pendiente',ajuste:'Ajuste',pase_cambio:'Pase a cambio',es_dev_todo:'Devolución total',
 observaciones:'Observaciones',pagada:'Pagada',preseleccionada:'Marcada para pago',pago_promotora:'Comisión pagada',
 porcentaje:'Porcentaje',fecha_pago:'Fecha de pago',fecha_generacion:'Fecha de generación',fecha:'Fecha',
 fecha_cancelacion:'Fecha de cancelación',cancelada_el:'Fecha de cancelación',forma_pago:'Forma de pago',
 abierto:'Corte abierto',cerrado_en:'Fecha de cierre',efectivo:'Efectivo',deposito:'Depósito',depositos:'Depósitos con folio',importe_corte:'Importe del corte',
 total_entregado:'Total entregado',total_gastos:'Total de gastos',diferencia:'Diferencia',resumen:'Resumen del corte',
 cantidad:'Cantidad de registros',total:'Total',insertadas:'Folios nuevos',duplicadas:'Folios repetidos',
 canceladas:'Folios cancelados',numero_ruta:'Número de ruta',no_llego:'No llegó',venta:'Folio',
 grupo:'Grupo / corte',grupo_origen:'Grupo de origen',destino:'Grupo de destino',grupo_eliminado:'Grupo eliminado',
 asesor:'Asesor',monto_otorgado:'Monto otorgado',pago:'Pago',total_deuda:'Total de deuda',
 saldo_restante:'Saldo restante',monto_abono:'Importe del abono',costo:'Costo',mes:'Mes',
 motivo:'Motivo de corrección',tipo_registro:'Tipo de registro',registro:'Registro',clave_bono:'Clave de bono',guardado:'Guardado',id_venta:'Folio',id_grupo:'Grupo / corte',
 id_asesor:'Asesor',id_cobranza:'Folio del cobro',id_diferencia:'Folio de la diferencia',
 es_correccion:'Corrección',cobro_movido:'Cobro trasladado',comision_espera_liquidacion:'Comisión en espera de liquidación'
});
const auditMoney=new Set(['movimiento','monto','monto_neto','monto_base','monto_consigna_mixta','monto_especial_mixta','nota_credito','ganancia_vendedora','comision_promotora','pago_cliente','saldo','ajuste','pase_cambio','efectivo','deposito','importe_corte','total_entregado','total_gastos','diferencia','total','monto_otorgado','pago','total_deuda','saldo_restante','monto_abono','costo']);
const auditReferenceKeys=new Set(['id_venta','id_cobranza','id_diferencia','id_grupo','id_asesor']);
const auditHidden=new Set(['id','id_usuario','id_operacion','version','creado_en','actualizado_en','cerrado_por','email','password','contraseña','token','comision_especial','comision20_manual']);
const auditFind=(list,id)=>list.find(r=>String(r.id)===String(id));
function auditLabel(key){return auditLabels[key]||key.replace(/_/g,' ').replace(/^./,c=>c.toUpperCase());}
function auditGroup(id){const g=auditFind(ledger.groups,id);return g?g.name+' · corte #'+g.id:id?'Corte #'+id:'General';}
function auditValue(key,value){
 if(value===null||value===undefined)return '—';
 if(typeof value==='boolean')return value?'Sí':'No';
 if(key==='rol')return value==='admin'?'Administrador':value==='usuario'?'Usuario':String(value);
 if(['id_venta','venta'].includes(key))return auditFind(ledger.sales,value)?.folio||'Folio no disponible';
 if(key==='id_cobranza'){const o=auditFind(ledger.operations,value);return auditFind(ledger.sales,o?.sale)?.folio||'Folio no disponible';}
 if(key==='id_diferencia')return auditFind(ledger.differences,value)?.folio||'Folio no disponible';
 if(['id_grupo','grupo','grupo_origen','destino','grupo_eliminado'].includes(key))return auditGroup(value);
 if(['asesor','id_asesor'].includes(key))return auditFind(ledger.advisors,value)?.name||'Asesor no disponible';
 if(auditMoney.has(key)&&value!==''&&Number.isFinite(Number(value)))return mxn(Number(value));
 if(['porcentaje','porcentaje_ganancia'].includes(key))return value+' %';
 if(/^\d{4}-\d{2}-\d{2}T/.test(String(value)))return reportMoment(value);
 if(/^\d{4}-\d{2}-\d{2}$/.test(String(value)))return String(value).split('-').reverse().join('/');
 return String(value);
}
function auditFields(value,path=[],out=new Map()){
 if(value&&typeof value==='object'){
  if(Array.isArray(value))value.forEach((item,i)=>auditFields(item,[...path,String(i+1)],out));
  else for(const [key,item] of Object.entries(value))if(!auditHidden.has(key)&&(!key.startsWith('id_')||auditReferenceKeys.has(key)))auditFields(item,[...path,key],out);
 }else if(path.length&&value!==null&&value!==undefined){
  const key=path[path.length-1];out.set(path.join('.'),{label:path.map(auditLabel).join(' · '),value:auditValue(key,value),raw:value});
 }
 return out;
}
function auditReference(a){
 const d=a.after?.registro||a.after||{},b=a.before?.registro||a.before||{},c=d.cobranza||d.cobro||b.cobranza||b.cobro||d.abono||b.abono||d;
 const commission=d.comision||b.comision||d;
 const operation=auditFind(ledger.operations,commission.id_cobranza);
 const sale=auditFind(ledger.sales,c.id_venta??d.venta??operation?.sale??b.id_venta);
 const difference=auditFind(ledger.differences,commission.id_diferencia);
 const folio=c.folio||sale?.folio||difference?.folio||d.folio||b.folio;
 const client=c.cliente_nombre||commission.cliente_nombre||sale?.name||difference?.name||b.cliente_nombre;
 return [folio?'Folio '+folio:'',client||''].filter(Boolean).join(' · ');
}
function auditSummary(a){
 const d=a.after||{},b=a.before||{},c=d.cobranza||d.cobro||{},parts=[];
 const ref=auditReference(a);if(ref)parts.push(ref);
 const add=(name,value)=>{if(value!==undefined&&value!==null)parts.push(name+' '+mxn(Number(value)));};
 switch(a.action){
  case 'cobro.guardar':case 'cobro.corregir':
   add('Movimiento:',d.movimiento);add('Pago acumulado:',c.pago_cliente);add('Saldo:',c.saldo);if(b.comision&&!d.comision)parts.push('Comisión retirada');else if(!b.comision&&d.comision)parts.push('Comisión generada');break;
  case 'admin.cut.edit':case 'admin.cut.delete':
   if(d.motivo)parts.push('Motivo: '+d.motivo);if(d.arqueo)add('Importe actualizado:',d.arqueo.importe_corte);break;
  case 'group.close':add('Importe del corte:',d.importe_corte);add('Total entregado:',d.total_entregado);break;
  case 'commission.batch_pay':case 'commission.batch_select':
   if(d.cantidad!=null)parts.push(d.cantidad+' comisiones');add('Total:',d.total);break;
  case 'sale.import':
   if(d.insertadas!=null)parts.push(d.insertadas+' nuevos · '+(d.duplicadas??0)+' repetidos · '+(d.canceladas??0)+' cancelados');if(d.informativas)parts.push(d.informativas+' informativos');if(d.informativas_por_revisar)parts.push(d.informativas_por_revisar+' coincidencias por revisar');break;
  case 'sale.informative':parts.push('Informativo sin ingreso ni comisión nueva');break;
  case 'group.rename':if(b.nombre&&d.nombre)parts.push(b.nombre+' → '+d.nombre);break;
  case 'sale.attendance':if(d.no_llego!=null)parts.push(d.no_llego?'No llegó':'Asistencia restablecida');break;
  case 'commission.mark':case 'commission.select':
   if(d.preseleccionada!=null)parts.push(d.preseleccionada?'Marcada para pago':'Marca retirada');add('Importe:',d.monto);break;
  default:if(!ref&&d.nombre)parts.push(d.nombre);add('Importe:',d.monto??d.monto_otorgado??d.monto_abono??d.costo);
 }
 return parts.join(' · ')||'Movimiento registrado';
}
function auditDetail(a){
 // A closing stores a prior group and a subsequent cash reconciliation, not two versions of one object.
 const before=a.action==='group.close'?new Map():auditFields(a.before),after=auditFields(a.after);
 const keys=[...new Set([...before.keys(),...after.keys()])];
 const changes=keys.filter(key=>!before.has(key)||!after.has(key)||before.get(key).raw!==after.get(key).raw);
 if(!changes.length)return '<span class="muted">Sin cambios adicionales registrados</span>';
 const both=before.size>0&&after.size>0;
 const differentRecords=['sale.attendance','group.assign','admin.group.move','admin.group.remove','admin.record.delete','admin.advisor.remove'].includes(a.action);
 const rows=changes.map(key=>{
  const b=before.get(key),d=after.get(key);
  return '<div class="audit-change"><strong>'+esc((d||b).label)+'</strong><div>'+
   (both?(differentRecords&&(!b||!d)?(b?'Registro anterior: ':'Resultado: ')+esc((d||b).value):'<span class="muted">Antes: '+esc(b?.value??'—')+'</span><span>Después: '+esc(d?.value??'—')+'</span>'):esc((d||b).value))+
   '</div></div>';
 }).join('');
 return '<details class="audit-detail"><summary>Ver '+(both?'cambios':'detalle')+'</summary><div class="audit-changes">'+rows+'</div></details>';
}
let auditQuery={group:'',action:'',from:'',to:'',offset:0},auditResult=null,auditRequest=0,auditAttempted=false,auditLoading=false,auditError='';
function resetAuditPage(){auditResult=null;auditQuery={group:'',action:'',from:'',to:'',offset:0};auditRequest++;auditAttempted=false;auditLoading=false;auditError='';}
function auditView(){
 const entries=auditResult?workEntries(auditResult.entries):workEntries(ledger.audit).slice().reverse();
 const total=auditResult?.count??entries.length;
 const options='<option value="">Todos</option>'+groupChoices(auditQuery.group);
 const actions='<option value="">Todas</option>'+Object.entries(auditActions).sort((a,b)=>a[1].localeCompare(b[1],'es')).map(([code,label])=>'<option value="'+esc(code)+'" '+(code===auditQuery.action?'selected':'')+'>'+esc(label)+'</option>').join('');
 const filters=liveMode()?'<section class="panel audit-filters"><form id="audit-filter"><div class="audit-filter-grid"><label>Grupo / corte<select name="group">'+options+'</select></label>'+
 '<label>Acción<select name="action">'+actions+'</select></label><label>Desde<input type="date" name="from" value="'+esc(auditQuery.from)+'"></label><label>Hasta<input type="date" name="to" value="'+esc(auditQuery.to)+'"></label></div>'+
 '<div class="dialog-actions"><button class="button secondary" type="button" data-audit-clear>Limpiar filtros</button><button class="button primary" type="submit" '+(auditLoading?'disabled':'')+'>Consultar bitácora</button></div><p role="alert" class="management-error">'+esc(auditError)+'</p></form></section>':'';
 const rows=entries.map(a=>'<tr><td class="audit-date">'+esc(reportMoment(a.date))+'</td><td><strong>'+esc(a.actorName||(a.actor?'Usuario no disponible':'Usuario no registrado'))+'</strong>'+
 (a.actorUsername&&a.actorUsername!==a.actorName?'<small class="audit-user">'+esc(a.actorUsername)+'</small>':'')+'</td>'+
 '<td><strong>'+esc(auditActions[a.action]||'Otra operación')+'</strong></td><td>'+esc(auditGroup(a.group))+'</td><td class="audit-description"><div>'+esc(auditSummary(a))+'</div>'+auditDetail(a)+'</td></tr>').join('');
 const pager=auditResult?'<div class="panel-foot"><button class="button secondary" data-audit-offset="'+Math.max(0,auditQuery.offset-100)+'" '+(auditQuery.offset===0||auditLoading?'disabled':'')+'>Anterior</button><span>'+total+' movimientos · '+(total?auditQuery.offset+1:0)+' a '+Math.min(total,auditQuery.offset+entries.length)+'</span><button class="button secondary" data-audit-offset="'+(auditQuery.offset+100)+'" '+(auditQuery.offset+100>=total||auditLoading?'disabled':'')+'>Siguiente</button></div>':'';
 const loading=liveMode()&&(!auditAttempted||auditLoading)&&!auditResult;
 return head('Bitácora de operaciones','Consulta quién hizo cada movimiento, cuándo y qué cambió.')+filters+
 '<section class="panel"><div class="table-scroll"><table class="audit-table"><thead><tr><th>Fecha y hora</th><th>Usuario</th><th>Acción</th><th>Grupo / corte</th><th>Descripción y cambios</th></tr></thead><tbody>'+(loading?'':rows)+'</tbody></table></div>'+
 (loading?'<p class="empty" role="status">Cargando bitácora…</p>':entries.length?'':'<p class="empty">No hay movimientos con estos filtros.</p>')+pager+'</section>';
}
function ensureAuditPage(){
 if(!liveMode()||auditAttempted||typeof window.AmorRemote.auditPage!=='function'||(operatorWorkspace()&&!workSelectionComplete))return;
 auditAttempted=true;
 void loadAuditPage(auditQuery);
}
async function loadAuditPage(filters){
 if(filters.from&&filters.to&&filters.from>filters.to)throw new Error('La fecha Desde debe ser anterior o igual a Hasta.');
 const request=++auditRequest;auditAttempted=true;auditLoading=true;auditError='';
 try{
  const result=await window.AmorRemote.auditPage(filters);
  if(request!==auditRequest||page!=='auditoria')return;
  auditQuery=filters;auditResult=result;
 }catch(error){
  if(request!==auditRequest||page!=='auditoria')return;
  auditError=error.message||'No fue posible consultar la bitácora.';
 }finally{
  if(request===auditRequest&&page==='auditoria'){auditLoading=false;render();}
 }
}
document.addEventListener('submit',async event=>{
 const form=event.target;if(form.id!=='audit-filter')return;
 event.preventDefault();
 const button=form.querySelector('button[type="submit"]');if(button.disabled||auditLoading)return;
 button.disabled=true;
 try{await loadAuditPage({...Object.fromEntries(new FormData(form)),offset:0});}
 catch(error){form.querySelector('.management-error').textContent=error.message;}
 finally{button.disabled=false;}
});
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-audit-offset],[data-audit-clear]');
 if(!button||button.disabled||auditLoading)return;
 button.disabled=true;
 try{await loadAuditPage(button.hasAttribute('data-audit-clear')?{group:'',action:'',from:'',to:'',offset:0}:{...auditQuery,offset:Number(button.dataset.auditOffset)});}
 catch(error){toast(error.message);}finally{button.disabled=false;}
});
