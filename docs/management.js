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
 cutGroup=group?.id??workGroups()[0]?.id;
 resetCommissionView();
 resetAuditPage();
 query='';
 routeFilter='';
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
 cutGroup=group.id;
 routeFilter='';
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
    ${window.AmorRemote?.admin&&!g.open&&g.closedAt?`<button class="table-action" data-admin-reopen="${g.id}">Reabrir corte</button>`:''}</div></td></tr>`).join('');
 return head('Grupos y asesores','Usa un grupo abierto o crea un corte nuevo. Los cortes cerrados conservan su historial.')
  +selector+(advisorForm||groupForm?`<div class="report-grid">${advisorForm}${groupForm}</div>`:'')+advisorRoutes
  +`<section class="panel"><div class="panel-head"><h2>Cortes registrados</h2><span>${ordered.length} grupos</span></div>
    <div class="table-scroll"><table><thead><tr><th>GRUPO</th><th>ASESOR</th><th>ESTADO</th><th>APERTURA</th><th>FECHA DE CIERRE</th>${canManage?'<th>RENOMBRAR</th>':''}<th>CONSULTAR</th></tr></thead>
    <tbody>${entries}</tbody></table></div></section>`;
}
const differenceTypes=['PXC','Garantía','Contado','Cartón','REGALO X VTA ESP','REGALO AUTORIZADO','CANCELACION N. CREDITO','DEVOLUCION N. CREDITO','Bono Invitada','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar','Bono de Casa','Bono en Efectivo'];
let auxiliaryTab='differences',auxiliaryQuery='';
function auxiliaryTotals(){
 const group=workGroup();
 const entries=kind=>workEntries(ledger[kind]).filter(e=>!group||e.group===group.id);
 return [['Contratos',entries('enrollments'),'amount'],['Comisiones atrasadas',entries('overdue'),'amount'],
  ['Recuperaciones',entries('recoveries'),'amount'],['Diferencias',entries('differences'),'paid']]
  .map(([label,list,key])=>[label,list.length,list.reduce((sum,x)=>sum+Math.round(Number(x[key]||0)*100),0)/100]);
}
function auxiliaryView(){
 const tabs={differences:'Diferencias',recoveries:'Recuperaciones',enrollments:'Inscripciones',overdue:'Comisiones atrasadas'};
 const common=groupSelect()+field('name','Cliente');
 let form='';
 if(auxiliaryTab==='differences')form=formBox('difference.create','Registrar diferencia',common+field('folio','Folio')+`<label>Concepto<select name="tipo">${differenceTypes.filter(t=>!window.AmorRemote?.live||!['Bono de Casa','Bono en Efectivo','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar'].includes(t)).map(t=>`<option>${esc(t)}</option>`).join('')}</select></label>`+field('amount','Monto otorgado','number',0,'min="0" step="0.01"')+field('paid','Pago recibido','number',0,'min="0" step="0.01"')+'<label>Observaciones<textarea name="notes" maxlength="300"></textarea></label><div class="summary-total"><span class="total-label">Diferencia</span><output class="total-amount money" data-difference-preview>$0.00</output></div>');
 if(auxiliaryTab==='recoveries')form=formBox('recovery.create','Registrar recuperación',common+field('folio','Folio')+field('amount','Abono recuperado','number','','min="0.01" step="0.01"')+field('month','Mes de origen')+field('originGroup','Grupo de origen')+'<label>Modalidad<select name="tipo"><option>Consigna</option><option>Especial</option></select></label>');
 if(auxiliaryTab==='enrollments')form=formBox('enrollment.create','Registrar inscripción',common+field('amount','Costo de inscripción','number',100,'min="1" step="0.01"'));
 if(auxiliaryTab==='overdue')form=formBox('overdue.create','Registrar comisión atrasada',common+field('folio','Grupo de referencia')+field('month','Mes de comisión')+field('amount','Comisión por pagar','number','','min="1" step="0.01"'));
 const list=workEntries(ledger[auxiliaryTab]).filter(x=>!workGroup()||x.group===workGroup().id)
  .filter(x=>!auxiliaryQuery||normalize([x.name,x.folio,x.tipo,x.notes].join(' ')).includes(normalize(auxiliaryQuery)));
 const totals=auxiliaryTotals();
 return head('Operaciones del corte','Cada movimiento queda asociado a su grupo y conserva su efecto financiero.')+`<div class="summary-strip">${totals.map(([label,count,amount])=>summaryTotal(label+' ('+count+')',amount)).join('')}</div>`+`<div class="page-actions module-tabs">${Object.entries(tabs).map(([key,title])=>`<button class="button ${key===auxiliaryTab?'primary':'secondary'}" data-aux-tab="${key}">${title}</button>`).join('')}</div>`+(operatorWorkspace()&&!workGroup()?workPrompt:form)+`<section class="panel"><div class="panel-head"><h2>${tabs[auxiliaryTab]} registradas</h2><span>${list.length} registros</span></div><form id="auxiliary-search" class="filters"><input name="query" placeholder="Buscar cliente, folio o concepto" value="${esc(auxiliaryQuery)}"><button class="button secondary" type="submit">Buscar</button></form><div class="table-scroll"><table><thead><tr><th>FECHA</th><th>GRUPO</th><th>CLIENTE</th><th>FOLIO / CONCEPTO</th><th>IMPORTE</th><th>DETALLE</th></tr></thead><tbody>${[...list].reverse().map(x=>`<tr><td>${esc(reportMoment(x.date))}</td><td>${esc(ledger.groups.find(g=>g.id===x.group)?.name||'')}</td><td>${esc(x.name)}</td><td>${esc(x.folio||'—')} · ${esc(x.tipo||'')}</td><td>${mxn(x.amount)}</td><td>${auxiliaryTab==='differences'?`Pago ${mxn(x.paid)} · Diferencia ${mxn(x.difference)}${x.notes?' · '+esc(x.notes):''}`:auxiliaryTab==='overdue'?x.paid?`Pagada · ${esc(x.paidAt)}`:`<div class="commission-actions">${stateBadge('Pendiente')}${canWriteInGroup(x.group)?`<button class="table-action" data-overdue-pay="${esc(x.id)}">Marcar pagada</button>`:''}</div>`:esc([x.month,x.originGroup].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table></div>${list.length?'':'<p class="empty">Aún no hay movimientos registrados.</p>'}</section>`;
}
let cutGroup=1;
function cutView(){
 const g=workGroups().find(g=>g.id===cutGroup)||workGroups()[0];
 if(!g)return head('Arqueo y cierres','Consulta los resultados por grupo.')+'<p class="empty">Aún no hay grupos disponibles.</p>';
 cutGroup=g.id;
 const close=ledger.closings.find(c=>c.group===g.id),r=close?.report||AmorWorkflow.summary(ledger,g.id);
 const label={cobros:'Cobros',differences:'Diferencias',commissions:'Comisiones pagadas',overdue:'Comisiones atrasadas',recoveries:'Recuperaciones',enrollments:'Inscripciones',total:'Importe del corte'};
 let html=head('Arqueo y cierres','El importe se calcula desde los movimientos del grupo; los gastos se restan antes de conciliar.')
  +`<section class="panel report-card"><label>Grupo / corte<select id="cut-group">${groupChoices(g.id)}</select></label>
    <dl class="calculation">${Object.entries(label).map(([k,name])=>`<div${k==='total'?' class="summary-total summary-total-primary"':''}><dt>${name}</dt><dd class="money">${mxn(r[k])}</dd></div>`).join('')}</dl></section>`;
 if(close){
  html+=`<section class="panel report-card" aria-labelledby="cut-closed-title">
   <h2 id="cut-closed-title" tabindex="-1">Corte cerrado</h2><p>${esc(reportMoment(close.date))}</p>
   <div class="commission-actions" role="group" aria-label="Descargar reporte del corte">
    <button class="button primary" data-export-cut="${g.id}" data-cut-format="xlsx">↓ Exportar corte a Excel</button>
    <button class="button secondary" data-export-cut="${g.id}" data-cut-format="pdf">↓ Exportar corte a PDF</button>
   </div>
   <dl class="calculation">${[['Efectivo',close.cash],['Depósitos',close.deposit],['Gastos',close.totalGastos],['Por entregar',close.esperado,true],['Total entregado',close.totalEntregado,true],['Diferencia',close.difference,true]].map(([k,v,top])=>`<div${top?' class="summary-total summary-total-primary"':''}><dt>${k}</dt><dd class="money">${mxn(v)}</dd></div>`).join('')}</dl>
   <ul>${close.expenses.map(e=>`<li>${esc(e.concept)}: ${mxn(e.monto)}</li>`).join('')}</ul></section>`;
 }
 else if(canWriteInGroup(g.id))html+=formBox('group.close','Cerrar corte',`<input type="hidden" name="group" value="${g.id}">`+field('cash','Efectivo entregado','number',0,'min="0" step="0.01"')+field('deposit','Depósitos entregados','number',0,'min="0" step="0.01"')+'<div class="expense-list"><h3>Gastos</h3><div id="expense-rows"></div><button type="button" class="button secondary" data-add-expense>＋ Agregar gasto</button></div>','Guardar arqueo y cerrar corte');
 return html;
}
document.addEventListener('submit',async event=>{
 const form=event.target;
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
    cutGroup=closedGroup;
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
   toast(remote?'Operación guardada en Supabase.':'Operación guardada en este navegador.');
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
document.addEventListener('change',event=>{if(event.target.id==='cut-group'){cutGroup=Number(event.target.value);render();}});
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
  if(target.dataset.auxTab){auxiliaryTab=target.dataset.auxTab;auxiliaryQuery='';render();}
  if(target.dataset.cut){if(!canViewWorkGroup(target.dataset.cut))throw new Error('Selecciona el asesor de este corte.');cutGroup=Number(target.dataset.cut);if(location.hash==='#arqueos'){page='arqueos';render();}else location.hash='arqueos';}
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
  toast('Operación guardada en Supabase.');
  return result;
 }
 return commitCommand(action,data);
}

let auditQuery={group:'',from:'',to:'',offset:0},auditResult=null,auditRequest=0;
function resetAuditPage(){auditResult=null;auditQuery={group:'',from:'',to:'',offset:0};auditRequest++;}
function auditView(){
 const entries=auditResult?workEntries(auditResult.entries):workEntries(ledger.audit).slice().reverse();
 const total=auditResult?.count??entries.length;
 const options='<option value="">Todos</option>'+groupChoices(auditQuery.group);
 const filters=liveMode()?'<section class="panel report-card"><form id="audit-filter"><div class="form-grid"><label>Grupo / corte<select name="group">'+options+'</select></label>'+
 '<label>Desde<input type="date" name="from" value="'+esc(auditQuery.from)+'"></label><label>Hasta<input type="date" name="to" value="'+esc(auditQuery.to)+'"></label></div>'+
 '<div class="dialog-actions"><button class="button primary" type="submit">Consultar historial completo</button></div><p role="alert" class="management-error"></p></form></section>':'';
 const rows=entries.map(a=>'<tr><td>'+esc(reportMoment(a.date))+'</td><td>'+esc(a.action)+'</td><td>'+esc(ledger.groups.find(g=>g.id===a.group)?.name||'General')+'</td><td>'+
 (a.actor?'<details><summary>Ver detalle</summary><p>Usuario: '+esc(a.actor)+'</p><pre>'+esc(JSON.stringify({antes:a.before,después:a.after},null,2))+'</pre></details>':'')+'</td></tr>').join('');
 const pager=auditResult?'<div class="panel-foot"><button class="button secondary" data-audit-offset="'+Math.max(0,auditQuery.offset-100)+'" '+(auditQuery.offset===0?'disabled':'')+'>Anterior</button><span>'+total+' acciones · '+(total?auditQuery.offset+1:0)+' a '+Math.min(total,auditQuery.offset+entries.length)+'</span><button class="button secondary" data-audit-offset="'+(auditQuery.offset+100)+'" '+(auditQuery.offset+100>=total?'disabled':'')+'>Siguiente</button></div>':'';
 return head('Historial de operaciones',auditResult?'Consulta filtrada en Supabase.':'Últimas acciones. Utiliza la consulta para revisar todo el historial.')+filters+
 '<section class="panel"><div class="table-scroll"><table><thead><tr><th>FECHA</th><th>ACCIÓN</th><th>GRUPO</th><th>CAMBIOS</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+
 (entries.length?'':'<p class="empty">No hay acciones con estos filtros.</p>')+pager+'</section>';
}
async function loadAuditPage(filters){
 if(filters.from&&filters.to&&filters.from>filters.to)throw new Error('La fecha Desde debe ser anterior o igual a Hasta.');
 const request=++auditRequest;
 const result=await window.AmorRemote.auditPage(filters);
 if(request!==auditRequest||page!=='auditoria')return;
 auditQuery=filters;auditResult=result;render();
}
document.addEventListener('submit',async event=>{
 const form=event.target;if(form.id!=='audit-filter')return;
 event.preventDefault();
 const button=form.querySelector('button');if(button.disabled)return;
 button.disabled=true;
 try{await loadAuditPage({...Object.fromEntries(new FormData(form)),offset:0});}
 catch(error){form.querySelector('.management-error').textContent=error.message;}
 finally{button.disabled=false;}
});
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-audit-offset]');
 if(!button||button.disabled)return;
 button.disabled=true;
 try{await loadAuditPage({...auditQuery,offset:Number(button.dataset.auditOffset)});}
 catch(error){toast(error.message);}finally{button.disabled=false;}
});
