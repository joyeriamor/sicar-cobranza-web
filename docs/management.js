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
const workGroup=()=>ledger.groups.find(g=>g.id===activeGroupId&&g.open);
const canWriteInGroup=id=>!operatorWorkspace()||workGroup()?.id===Number(id);
const workPrompt='<p class="empty">Selecciona un grupo de trabajo para registrar movimientos. <button type="button" class="button secondary" data-open-work>Seleccionar</button></p>';
const workSales=()=>operatorWorkspace()&&workAdvisorId?sales.filter(s=>s.advisor===workAdvisorId):sales;

function resetWorkspace(){
 workAdvisorId=null;
 activeGroupId=null;
 workSelectionComplete=false;
 const dialog=document.getElementById('work-dialog');
 if(dialog?.open)dialog.close();
}

function renderWorkspace(){
 const bar=document.getElementById('work-context');
 bar.hidden=!window.AmorRemote?.live;
 if(bar.hidden){bar.innerHTML='';return;}
 const group=workGroup();
 const advisor=ledger.advisors.find(a=>a.id===(workAdvisorId||group?.advisor));
 bar.innerHTML=`<span>${advisor?`<strong>${esc(advisor.name)}</strong> · `:''}${esc(group?.name||'Sin grupo activo')}</span>`;
}

function openWorkspace(required=false){
 const dialog=document.getElementById('work-dialog');
 if(dialog.open||!window.AmorRemote?.live)return;
 const form=dialog.querySelector('form');
 form.dataset.required=String(required);
 renderWorkspaceStep(form,'advisor',workAdvisorId||workGroup()?.advisor);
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
    ${ledger.advisors.map(a=>`<option value="${esc(a.id)}" ${a.id===advisorId?'selected':''}>${esc(a.name)}</option>`).join('')}
    </select></label>`:'<p>No hay asesores disponibles para tu cuenta.</p>')
  :`<p class="muted">Asesor de trabajo <strong>${esc(advisor?.name||'')}</strong></p>`+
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
 const manage=step==='advisor'&&window.AmorRemote?.admin?'<button type="button" class="button secondary" data-work-action="manage">Administrar asesores</button>':'';
 const rename=step==='group'&&groups.length&&form.dataset.required!=='true'
  ?'<button type="button" class="button secondary" data-work-action="groups">Renombrar grupo</button>':'';
 form.innerHTML=`<div class="dialog-head"><h2 id="work-title">${title}</h2></div>${fieldset}
  <p class="management-error" role="alert"></p><div class="dialog-actions">${manage}${rename}${actions}</div>`;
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
 if(group)cutGroup=group.id;
 query='';
 routeFilter='';
 statusFilter='';
 saleFrom='';
 saleTo='';
 if(typeof clearImportPreview==='function')clearImportPreview();
 document.getElementById('work-dialog').close();
 render();
 document.querySelector('#nav [data-open-work]')?.focus();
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
const groupChoices=(selected,openOnly=false)=>ledger.groups.filter(g=>!openOnly||g.open).map(g=>`<option value="${g.id}" ${Number(selected)===g.id?'selected':''}>${esc(groupCaption(g))}</option>`).join('');
function field(name,label,type='text',value='',extra=''){return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra} required></label>`;}
function groupSelect(selected=activeGroupId,workOnly=false){
 if(operatorWorkspace()||workOnly){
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
 const canCreateAdvisor=!window.AmorRemote?.live||window.AmorRemote.admin;
 const active=ledger.groups.find(g=>g.id===activeGroupId&&g.open);
 const hasOpenGroup=ledger.groups.some(g=>g.open);
 const advisors=ledger.advisors.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
 const advisorForm=canCreateAdvisor?formBox('advisor.create','Nuevo asesor',field('name','Nombre')):'';
 const groupForm=operatorWorkspace()?'':formBox('group.create','Nuevo grupo',
  field('name','Nombre del grupo','text','','maxlength="100"')
  +`<label>Asesor para un grupo nuevo<select name="advisor"><option value="">Selecciona un asesor</option>${advisors}</select></label>`);
 const selector=hasOpenGroup&&!operatorWorkspace()?`<section class="panel report-card"><h2>Grupo de trabajo</h2>
  ${active?`<p>Grupo activo: <strong>${esc(active.name)}</strong></p>`:''}
  <form id="select-active-group"><div class="form-grid">${groupSelect()}</div>
   <div class="dialog-actions"><button class="button secondary" type="submit">Usar grupo</button></div>
  </form></section>`:'';
 const ordered=[...ledger.groups].sort((a,b)=>Number(b.open)-Number(a.open)||String(b.closedAt||'').localeCompare(String(a.closedAt||''))||b.id-a.id);
 const entries=ordered.map(g=>`<tr><td>${esc(g.name)}</td>
  <td>${esc(ledger.advisors.find(a=>a.id===g.advisor)?.name||'')}</td>
  <td><span class="pill ${g.open?'green':'gray'}">${g.open?'Abierto':'Cerrado'}</span></td>
  <td>${esc(groupDate(g.date))}</td><td>${esc(groupDate(g.closedAt))}</td>
  <td>${g.open?`<form data-command="group.rename" class="inline-form">
    <input type="hidden" name="group" value="${g.id}"><input name="name" aria-label="Nuevo nombre de ${esc(g.name)}" required maxlength="100">
    <button class="button secondary">Guardar</button><p class="management-error" role="alert"></p></form>`:'Bloqueado'}</td>
  <td><button class="table-action" data-cut="${g.id}">Ver corte ↗</button></td></tr>`).join('');
 return head('Grupos y asesores','Usa un grupo abierto o crea un corte nuevo. Los cortes cerrados conservan su historial.')
  +selector+(advisorForm||groupForm?`<div class="report-grid">${advisorForm}${groupForm}</div>`:'')
  +`<section class="panel"><div class="panel-head"><h2>Cortes registrados</h2><span>${ledger.groups.length} grupos</span></div>
    <div class="table-scroll"><table><thead><tr><th>GRUPO</th><th>ASESOR</th><th>ESTADO</th><th>APERTURA</th><th>FECHA DE CIERRE</th><th>RENOMBRAR</th><th>CONSULTAR</th></tr></thead>
    <tbody>${entries}</tbody></table></div></section>`;
}
function salesEntryView(){return head('Registrar venta','El folio y la fecha identifican cada venta.')+(operatorWorkspace()&&!workGroup()?workPrompt:ledger.groups.some(g=>g.open)?formBox('sale.create','Nueva venta',groupSelect()+field('date','Fecha','date',new Date().toLocaleDateString('en-CA',{timeZone:'America/Mexico_City'}))+field('folio','Folio')+field('name','Nombre del cliente')+field('amount','Importe de venta','number','', 'min="0.01" step="0.01"')):'<p class="empty">Abre un grupo para registrar ventas.</p>');}
const differenceTypes=['PXC','Garantía','Contado','Cartón','REGALO X VTA ESP','REGALO AUTORIZADO','CANCELACION N. CREDITO','DEVOLUCION N. CREDITO','Bono Invitada','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar','Bono de Casa','Bono en Efectivo'];
let auxiliaryTab='enrollments';
function auxiliaryView(){
 const tabs={enrollments:'Contrato',commissions:'Comisiones',recoveries:'Recuperaciones',cash:'Contado',guarantee:'Garantía',differences:'Diferencias'};
 const group=workGroup();
 const activeTab=auxiliaryTab==='overdue'?'commissions':auxiliaryTab;
 const heading=head('Operaciones',group?esc(group.name):'')
  +`<div class="page-actions module-tabs">${Object.entries(tabs).map(([key,title])=>`<button class="button ${key===activeTab?'primary':'secondary'}" data-aux-tab="${key}">${title}</button>`).join('')}</div>`;
 const commissionTabs=(activeTab==='commissions')?`<div class="page-actions module-tabs">
  <button class="button ${auxiliaryTab==='commissions'?'primary':'secondary'}" data-aux-tab="commissions">Gestionar</button>
  <button class="button ${auxiliaryTab==='overdue'?'primary':'secondary'}" data-aux-tab="overdue">Atrasadas</button>
 </div>`:'';
 if(auxiliaryTab==='commissions')return heading+commissionTabs+fullCommissionsView(group);
 const kind={cash:'Contado',guarantee:'Garantía'}[auxiliaryTab];
 const common=groupSelect(activeGroupId,!!window.AmorRemote?.live)+field('name','Cliente');
 let form='';
 if(kind||auxiliaryTab==='differences'){
  const concept=kind?`<input type="hidden" name="tipo" value="${kind}">`:
   `<label>Concepto<select name="tipo">${differenceTypes.filter(t=>!window.AmorRemote?.live||!['Bono de Casa','Bono en Efectivo','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar'].includes(t)).map(t=>`<option>${esc(t)}</option>`).join('')}</select></label>`;
  form=formBox('difference.create',kind||'Registrar diferencia',common+field('folio','Folio')+concept+field('amount','Monto otorgado','number',0,'min="0" step="0.01"')+field('paid','Pago recibido','number',0,'min="0" step="0.01"'));
 }
 if(auxiliaryTab==='recoveries')form=formBox('recovery.create','Registrar recuperación',common+field('folio','Folio')+field('amount','Abono recuperado','number','','min="0.01" step="0.01"')+field('month','Mes de origen')+field('originGroup','Grupo de origen')+'<label>Modalidad<select name="tipo"><option>Consigna</option><option>Especial</option></select></label>');
 if(auxiliaryTab==='enrollments')form=formBox('enrollment.create','Registrar inscripción',common+field('amount','Costo de inscripción','number',100,'min="1" step="0.01"'));
 if(auxiliaryTab==='overdue')form=formBox('overdue.create','Registrar comisión atrasada',common+field('folio','Grupo de referencia')+field('month','Mes de comisión')+field('amount','Comisión por pagar','number','','min="1" step="0.01"'));
 const list=ledger[kind?'differences':auxiliaryTab].filter(row=>(!group||row.group===group.id)&&(!kind||row.tipo===kind));
 const title=auxiliaryTab==='overdue'?'Comisiones atrasadas':tabs[auxiliaryTab];
 return heading+commissionTabs+(operatorWorkspace()&&!workGroup()?workPrompt:form)+`<section class="panel"><div class="panel-head"><h2>${title}</h2><span>${list.length} registros</span></div><div class="table-scroll"><table><thead><tr><th>GRUPO</th><th>CLIENTE</th><th>FOLIO / CONCEPTO</th><th>IMPORTE</th><th>DETALLE</th></tr></thead><tbody>${[...list].reverse().map(x=>`<tr><td>${esc(ledger.groups.find(g=>g.id===x.group)?.name||'')}</td><td>${esc(x.name)}</td><td>${esc(x.folio||'—')} · ${esc(x.tipo||'')}</td><td>${mxn(x.amount)}</td><td>${(kind||auxiliaryTab==='differences')?`Pago ${mxn(x.paid)} · Diferencia ${mxn(x.difference)}`:auxiliaryTab==='overdue'?x.paid?`Pagada · ${esc(x.paidAt)}`:canWriteInGroup(x.group)?`<button class="table-action" data-overdue-pay="${esc(x.id)}">Marcar pagada</button>`:'Pendiente':esc([x.month,x.originGroup].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table></div>${list.length?'':'<p class="empty">Aún no hay movimientos registrados.</p>'}</section>`;
}
let cutGroup=1;
function cutView(closing=false){
 const g=closing?workGroup():ledger.groups.find(g=>g.id===cutGroup)||ledger.groups[0];
 if(closing&&!g)return head('Cerrar corte','')+workPrompt;
 if(!g)return head('Arqueo y cierres','Consulta los resultados por grupo.')+'<p class="empty">Aún no hay grupos disponibles.</p>';
 cutGroup=g.id;
 const close=ledger.closings.find(c=>c.group===g.id),r=close?.report||AmorWorkflow.summary(ledger,g.id);
 const label={cobros:'Cobros',differences:'Diferencias',commissions:'Comisiones pagadas',overdue:'Comisiones atrasadas',recoveries:'Recuperaciones',enrollments:'Inscripciones',total:'Importe del corte'};
 const selector=closing?`<h2>${esc(g.name)}</h2>`:`<label>Grupo / corte<select id="cut-group">${groupChoices(g.id)}</select></label>`;
 let html=head(closing?'Cerrar corte':'Arqueos','')+`<section class="panel report-card">${selector}<dl class="calculation">${Object.entries(label).map(([k,name])=>`<div><dt>${name}</dt><dd>${mxn(r[k])}</dd></div>`).join('')}</dl><button class="button secondary" data-export-cut="${g.id}">↓ Exportar corte</button></section>`;
 if(close){html+=`<section class="panel report-card"><h2>Corte cerrado</h2><p>${esc(new Date(close.date).toLocaleString('es-MX'))}</p><dl class="calculation">${[['Efectivo',close.cash],['Depósitos',close.deposit],['Gastos',close.totalGastos],['Por entregar',close.esperado],['Total entregado',close.totalEntregado],['Diferencia',close.difference]].map(([k,v])=>`<div><dt>${k}</dt><dd>${mxn(v)}</dd></div>`).join('')}</dl><p class="muted">Los movimientos de este grupo están bloqueados.</p><ul>${close.expenses.map(e=>`<li>${esc(e.concept)}: ${mxn(e.monto)}</li>`).join('')}</ul></section>`;}
 else if(closing)html+=formBox('group.close','Cerrar corte',`<input type="hidden" name="group" value="${g.id}">`+field('cash','Efectivo entregado','number',0,'min="0" step="0.01"')+field('deposit','Depósitos entregados','number',0,'min="0" step="0.01"')+'<div class="expense-list"><h3>Gastos</h3><div id="expense-rows"></div><button type="button" class="button secondary" data-add-expense>＋ Agregar gasto</button></div>','Guardar arqueo y cerrar corte');
 return html;
}
function fullCommissionsView(group){const commissions=ledger.commissions.filter(c=>!group||c.group===group.id);return (page==='movimientos'?'':head('Comisiones',''))+`<section class="panel"><div class="table-scroll"><table><thead><tr><th>GRUPO</th><th>CLIENTE</th><th>ORIGEN</th><th>COMISIÓN</th><th>ESTADO / ACCIÓN</th></tr></thead><tbody>${commissions.map(c=>{const sale=sales.find(s=>s.id===c.sale);return `<tr><td>${esc(ledger.groups.find(g=>g.id===c.group)?.name||'')}</td><td>${esc(c.name||sale?.name||'')}</td><td>${esc(c.tipo)} · ${esc(c.folio||sale?.folio||'')}</td><td>${mxn(c.amount)}</td><td>${c.paid?'Pagada · '+esc(new Date(c.paidAt).toLocaleDateString('es-MX')):canWriteInGroup(c.group)?`<button class="table-action" data-commission-select="${esc(c.id)}">${c.selected?'Seleccionada ✓':'Seleccionar'}</button> <button class="table-action" data-commission-pay="${esc(c.id)}">Registrar pago</button>`:'Pendiente'}</td></tr>`;}).join('')}</tbody></table></div>${commissions.length?'':'<p class="empty">No hay comisiones generadas.</p>'}</section>`;}
document.addEventListener('submit',async event=>{
 const form=event.target;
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
 if(!form.dataset?.command)return;event.preventDefault();
 const save=form.querySelector('button[type=submit],button:not([type])');
 if(save?.disabled)return;
 try{
  const data=Object.fromEntries(new FormData(form));
  if(data.group&&form.dataset.command!=='group.rename'&&!canWriteInGroup(data.group))throw new Error('Selecciona este grupo como grupo de trabajo.');
  if(form.dataset.command==='bonus.register'&&!confirm('¿Registrar el bono completo para este grupo?'))return;
  if(form.dataset.command==='group.close'){
   data.expenses=[...form.querySelectorAll('[data-expense-row]')].map(row=>({concept:row.querySelector('[name="expenseConcept"]').value,monto:row.querySelector('[name="expenseAmount"]').value}));
   if(!confirm('¿Guardar el arqueo y cerrar este corte? Los movimientos del grupo quedarán bloqueados.'))return;
  }
  if(window.AmorRemote?.live){
   if(save)save.disabled=true;
   const result=await window.AmorRemote.command(form.dataset.command,data);
   if(form.dataset.command==='group.create'){
    selectWorkGroup(result.id);
    toast(result.reutilizado?'Se seleccionó el grupo existente.':'Grupo creado y seleccionado.');
   }else{
    toast('Operación guardada en Supabase.');
   }
   if(form.dataset.command==='group.close'){
    activeGroupId=null;
    workSelectionComplete=true;
    cutGroup=Number(data.group);
    location.hash='arqueos';
   }
   if(form.dataset.command==='profile.set')void loadUsers().catch(error=>toast(error.message));
  }else{
   form.dataset.commandId??=crypto.randomUUID();
   commitCommand(form.dataset.command,data,form.dataset.commandId);
   toast('Operación guardada en este navegador.');
  }
 }catch(e){form.querySelector('.management-error').textContent=e.message;}
 finally{if(save)save.disabled=false;}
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
   else if(action==='groups'||action==='manage'&&window.AmorRemote?.admin){document.getElementById('work-dialog').close();location.hash='grupos';}
   else if(action==='without')setWorkspace(form.dataset.advisor);
   else{
    renderWorkspaceStep(form,action,form.dataset.advisor);
    form.querySelector('select,input,button').focus();
   }
  }
  if(target.dataset.auxTab){auxiliaryTab=target.dataset.auxTab;render();}
  if(target.dataset.cut){cutGroup=Number(target.dataset.cut);if(location.hash==='#arqueos'){page='arqueos';render();}else location.hash='arqueos';}
  if(target.hasAttribute('data-add-expense'))document.getElementById('expense-rows').insertAdjacentHTML('beforeend',`<div data-expense-row class="expense-row"><input name="expenseConcept" placeholder="Concepto" aria-label="Concepto del gasto" required><input name="expenseAmount" type="number" min="0.01" step="0.01" placeholder="0.00" aria-label="Importe del gasto" required><button type="button" class="button secondary" data-remove-expense>Quitar</button></div>`);
  if(target.hasAttribute('data-remove-expense'))target.closest('[data-expense-row]').remove();
  if(target.dataset.commissionSelect)await runManagementCommand('commission.select',{id:target.dataset.commissionSelect});
  if(target.dataset.commissionPay&&confirm('¿Registrar el pago de esta comisión?'))await runManagementCommand('commission.pay',{id:target.dataset.commissionPay});
  if(target.dataset.overduePay&&confirm('¿Marcar la comisión atrasada como pagada?'))await runManagementCommand('overdue.pay',{id:target.dataset.overduePay});
  if(target.dataset.exportCut){const id=Number(target.dataset.exportCut);if(window.AmorRemote?.live){exportDetailedCut(id);return;}const r=ledger.closings.find(c=>c.group===id)?.report||AmorWorkflow.summary(ledger,id);csv('AMOR_corte_'+id+'.csv',[['Concepto','Importe'],...Object.entries(r)]);}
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

function auditView(){return head('Historial de operaciones',window.AmorRemote?.live?'Últimas 250 acciones con su autor y sus cambios.':'Acciones de esta demostración local.')+`<section class="panel"><div class="table-scroll"><table><thead><tr><th>FECHA</th><th>ACCIÓN</th><th>GRUPO</th><th>CAMBIOS</th></tr></thead><tbody>${[...ledger.audit].reverse().map(a=>`<tr><td>${esc(new Date(a.date).toLocaleString('es-MX'))}</td><td>${esc(a.action)}</td><td>${esc(ledger.groups.find(g=>g.id===a.group)?.name||'General')}</td><td>${a.actor?`<details><summary>Ver detalle</summary><p>Usuario: ${esc(a.actor)}</p><pre>${esc(JSON.stringify({antes:a.before,después:a.after},null,2))}</pre></details>`:''}</td></tr>`).join('')}</tbody></table></div>${ledger.audit.length?'':'<p class="empty">Aún no hay acciones registradas.</p>'}</section>`;}
