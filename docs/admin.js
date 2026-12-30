'use strict';
let adminUsers=[];
let selectedAdminUser=null;
let adminRevision=0;

function clearAdminUsers(){
  adminUsers=[];
  selectedAdminUser=null;
  adminRevision++;
  clearCutEditor();adminTab='';adminRecordKind='enrollments';adminRecordGroup='';adminRecordQuery='';adminRecordId=null;adminOrigin='';adminDestination='';adminMoveQuery='';adminRemoveGroup='';
}

const roleChoices=role=>`<label>Privilegios<select name="role"><option value="usuario">Usuario</option>
  <option value="admin" ${role==='admin'?'selected':''}>Administrador</option></select></label>`;

function usersView(){
  const editing=selectedAdminUser;
  const users=adminUsers.filter(u=>u.activo&&u.rol==='usuario');
  const createForm=`<section class="panel report-card"><h2>Dar de alta un usuario</h2>
    <p>Comparte el usuario y su contraseña inicial directamente con la persona.</p>
    <form id="account-create"><div class="form-grid">
      ${field('username','Usuario','text','','maxlength="32" autocapitalize="none" autocomplete="off"')}
      ${field('name','Nombre para mostrar','text','','maxlength="100"')}
      ${field('password','Contraseña inicial','password','','minlength="8" maxlength="72" autocomplete="new-password"')}
      ${roleChoices('usuario')}
    </div><p role="status" class="management-error"></p><div class="dialog-actions">
      <button class="button primary" type="submit">Crear usuario</button>
    </div></form></section>`;
  const profileForm=editing?formBox('profile.set','Editar '+esc(editing.usuario||'perfil'),
    `<input type="hidden" name="user" value="${esc(editing.id)}">`
    +field('name','Nombre','text',editing.nombre||'','maxlength="100"')
    +roleChoices(editing.rol)
    +`<label>Acceso<select name="active"><option value="true">Activo</option>
      <option value="false" ${!editing.activo?'selected':''}>Desactivado</option></select></label>`):'';
  const passwordForm=editing?.activo&&editing.id!==window.AmorAccounts?.userId?`<section class="panel report-card">
    <h2>Restablecer contraseña de ${esc(editing.usuario)}</h2><form id="admin-password-reset">
    <input type="hidden" name="user" value="${esc(editing.id)}">
    ${field('password','Contraseña nueva','password','','minlength="8" maxlength="72" autocomplete="new-password"')}
    <p class="management-error" role="alert"></p><div class="dialog-actions"><button type="submit" class="button primary">Restablecer contraseña</button></div>
    </form></section>`:'';
  const assignmentForm=ledger.groups.some(g=>g.open)&&users.length?formBox('group.assign','Acceso a un grupo',groupSelect()
    +`<label>Usuario<select name="user" required>${users.map(u=>`<option value="${esc(u.id)}">${esc(u.nombre)}</option>`).join('')}</select></label>
    <label>Acción<select name="assigned"><option value="true">Asignar grupo</option>
      <option value="false">Retirar grupo</option></select></label>`):'';
  return adminHeading('Usuarios',button('Consultar usuarios','list-users','secondary'))+`<div class="report-grid">${createForm}${profileForm}${passwordForm}${assignmentForm}</div>
      <section class="panel"><div class="panel-head"><h2>Usuarios</h2><span>${adminUsers.length}</span></div>
      <div class="table-scroll"><table><thead><tr><th>Usuario</th><th>Nombre</th><th>Privilegios</th><th>Acceso</th><th>Grupos</th><th>Perfil</th></tr></thead>
      <tbody>${adminUsers.map(u=>`<tr><td>${esc(u.usuario||'—')}</td><td>${esc(u.nombre)}</td>
      <td>${u.rol==='admin'?'Administrador':'Usuario'}</td>
      <td>${u.activo?'Activo':'Sin acceso'}</td><td>${u.rol==='admin'?'Todos':esc(ledger.assignments.filter(a=>a.id_usuario===u.id)
        .map(a=>ledger.groups.find(g=>g.id===a.id_grupo)?.name).filter(Boolean).join(', '))}</td>
      <td><div class="commission-actions"><button class="table-action" data-edit-profile="${esc(u.id)}">Editar perfil</button>
      ${u.activo&&u.id!==window.AmorAccounts?.userId?`<button class="table-action" data-disable-profile="${esc(u.id)}">Dar de baja</button>`:''}
      </div></td></tr>`).join('')}</tbody></table></div></section>`;
}

async function loadUsers(){
  const request=++adminRevision;
  const result=await window.AmorRemote.users();
  if(request!==adminRevision)return;
  adminUsers=result;
  if(selectedAdminUser)selectedAdminUser=result.find(user=>user.id===selectedAdminUser.id)||null;
  if(page==='usuarios')render();
}
function cashDeskName(){
  try{return localStorage.getItem('sicar-cash-desk')||'';}catch{return '';}
}

document.addEventListener('click',async event=>{
  if(!window.AmorRemote?.admin)return;
  const trigger=event.target.closest('[data-action="list-users"]');
  const profile=event.target.closest('[data-edit-profile]');
  if(profile){
    selectedAdminUser=adminUsers.find(user=>user.id===profile.dataset.editProfile);
    render();
    return;
  }
  if(!trigger)return;
  trigger.disabled=true;
  try{await loadUsers();}catch(error){toast(error.message);}
  finally{trigger.disabled=false;}
});

document.addEventListener('submit',async event=>{
  if(event.target.id!=='account-create')return;
  event.preventDefault();
  const form=event.target,button=form.querySelector('button'),feedback=form.querySelector('[role="status"]');
  if(button.disabled||!window.AmorRemote?.admin)return;
  button.disabled=true;
  feedback.textContent='Creando usuario…';
  try{
    const account=await window.AmorAccounts.create(Object.fromEntries(new FormData(form)));
    form.reset();
    toast('Usuario '+account.username+' creado.');
    await loadUsers();
  }catch(error){
    feedback.textContent=error.message;
    if(!feedback.isConnected)toast(error.message);
  }finally{button.disabled=false;}
});

const adminOptions={
  users:['Usuarios','Crear usuarios y administrar accesos.','Abrir usuarios'],
  advisorCommission:['Comisión del asesor','Consulta privada de la comisión que corresponde a cada corte cerrado.','Consultar comisión'],
  cutEditor:['Editar corte','Corrige todos los movimientos y el arqueo de un corte desde una sola pantalla.','Editar corte'],
  records:['Correcciones','Editar o eliminar contratos, comisiones y diferencias.','Abrir correcciones'],
  move:['Corregir grupo','Mover un cobro, abono o registro sin pago al grupo correcto.','Abrir cambio de grupo'],
  tickets:['Tickets de cobro','Configurar la impresión de tickets.'],
  remove:['Eliminar grupo abierto','Revisar los movimientos que se eliminarán y los folios que quedarán disponibles.','Administrar borrado'],
  reset:['Reiniciar sistema','Borrar los datos operativos y los asesores. Conserva las cuentas de usuario.','Reiniciar todo']
};
let adminTab='';
const adminRecordTypes={enrollments:'Contratos / inscripciones',commissions:'Comisiones pagadas',
  overdue:'Comisiones atrasadas',differences:'Diferencias',recoveries:'Recuperaciones históricas'};
let adminRecordKind='enrollments',adminRecordGroup='',adminRecordQuery='',adminRecordId=null;
let adminOrigin='',adminDestination='',adminMoveQuery='',adminRemoveGroup='';
const adminReference=id=>sales.find(s=>s.id===id);
const adminGroupName=id=>{const group=ledger.groups.find(g=>g.id===id);return group?groupCaption(group):'';};
const adminOptional=(key,label,type,value,attrs='')=>`<label>${label}<input name="${key}" type="${type}" value="${esc(value??'')}" ${attrs}></label>`;
const adminSelect=(key,label,items,selected)=>`<label>${label}<select name="${key}">${items.map(([value,name])=>`
  <option value="${esc(value)}" ${String(value)===String(selected)?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`;
const adminGroups=(openOnly=false)=>ledger.groups.filter(g=>!openOnly||g.open).map(g=>[g.id,groupCaption(g)]);
const adminMoneyField=(key,label,value)=>field(key,label,'number',value,'min="0" step="0.01"');
const adminLocalDate=value=>!value?'':/^\d{4}-\d{2}-\d{2}$/.test(value)?value+'T12:00:00':
  reportDate(value)+'T'+new Date(value).toLocaleTimeString('en-GB',{timeZone:'America/Mexico_City',hourCycle:'h23'});
const adminDateField=(key,label,value,optional=false)=>(optional?adminOptional:field)(key,label,'datetime-local',adminLocalDate(value),'step="1"');
const adminRowTable=(headings,rows,empty)=>`<div class="table-scroll"><table><thead><tr>${headings.map(h=>`<th>${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.join('')}</tbody></table></div>${rows.length?'':`<p class="empty">${empty}</p>`}`;

function adminHeading(title,actions=''){
  return head(title,'',`<button class="button secondary" type="button" data-admin-tab="">Volver a Administración</button>${actions}`);
}

function adminTicketsControls(){
  return `<div class="commission-actions"><strong>Estado: ${ledger.ticketsEnabled?'Activados':'Desactivados'}</strong>
    <button class="button secondary" type="button" data-admin-ticket>${ledger.ticketsEnabled?'Deshabilitar tickets':'Habilitar tickets'}</button></div>`;
}

function adminMenu(){
  return head('Administración','')+`<div class="report-grid admin-menu">${Object.entries(adminOptions).map(([key,[title,description,label]])=>
    `<section class="panel report-card"><h2>${title}</h2><p class="muted">${description}</p>
      ${key==='tickets'?adminTicketsControls():`<button class="button ${['remove','reset'].includes(key)?'secondary danger-button':'secondary'}"
      type="button" data-admin-tab="${key}">${label}</button>`}</section>`).join('')}</div>`;
}

function adminRecords(){
  return ledger[adminRecordKind].filter(row=>
    (adminRecordKind!=='commissions'||row.paid)
    &&(adminRecordKind!=='recoveries'||!row.pending)
    &&(!adminRecordGroup||String(row.group)===adminRecordGroup)
    &&(!adminRecordQuery||normalize([row.name||adminReference(row.sale)?.name,row.folio||adminReference(row.sale)?.folio,row.tipo,adminGroupName(row.group)].join(' ')).includes(normalize(adminRecordQuery)))
  ).sort((a,b)=>String(adminRecordKind==='commissions'?b.paidAt:b.date)
    .localeCompare(String(adminRecordKind==='commissions'?a.paidAt:a.date))||Number(b.id)-Number(a.id));
}

function adminRecordFields(row,kind){
  const fields={
    enrollments:()=>adminMoneyField('amount','Costo',row.amount),
    commissions:()=>adminMoneyField('amount','Comisión',row.amount)+field('concept','Concepto','text',row.tipo,'maxlength="200"')
      +field('percent','Porcentaje','number',row.percent,'min="0" max="100" step="1"')
      +`<label class="admin-paid"><input type="checkbox" name="paid" ${row.paid?'checked':'disabled'}> Comisión pagada</label>`
      +adminDateField('paidAt','Fecha y hora de pago',row.paidAt,true)
      +`<p class="muted">Venta: ${esc(row.folio||adminReference(row.sale)?.folio||'—')} · Cobranza: ${esc(row.collection??'—')}</p>`,
    overdue:()=>field('folio','Folio','text',row.folio,'maxlength="100"')+adminMoneyField('amount','Comisión a pagar',row.amount)
      +adminDateField('paidAt','Fecha y hora de pago',row.paidAt,true)
      +(row.linkedCommission?'<p class="muted">Pago vinculado a una comisión. Limpiar la fecha de pago devuelve la comisión a pendiente.</p>':''),
    differences:()=>field('folio','Folio','text',row.folio,'maxlength="80"')
      +adminSelect('concept','Concepto',differenceTypes.map(t=>[t,t]),row.tipo)
      +adminMoneyField('amount','Monto otorgado',row.amount)+adminMoneyField('payment','Pago',row.paid),
    recoveries:()=>field('folio','Folio','text',row.folio,'maxlength="80"')
      +adminSelect('concept','Modalidad',[['Consigna','Consigna'],['Especial','Especial']],row.tipo)
      +adminOptional('debt','Total de deuda','number',row.debt,'min="0" step="0.01"')
      +adminMoneyField('amount','Monto del abono',row.amount)
      +adminOptional('balance','Saldo restante','number',row.balance,'min="0" step="0.01"')
  };
  return field('name','Cliente','text',row.name||adminReference(row.sale)?.name||'','maxlength="200"')
    +adminDateField('date',kind==='commissions'?'Fecha y hora de generación':'Fecha y hora',row.date)+fields[kind]();
}
function adminRecordForm(row){
  return formBox('admin.record.edit','Editar registro',
    `<input type="hidden" name="id" value="${esc(row.id)}"><input type="hidden" name="kind" value="${adminRecordKind}">`+adminRecordFields(row,adminRecordKind));
}

function adminCorrectionsView(){
  const legacy=ledger.recoveries.some(r=>!r.pending);
  if(!legacy&&adminRecordKind==='recoveries'){adminRecordKind='enrollments';adminRecordId=null;}
  const rows=adminRecords();
  const editing=rows.find(r=>r.id===adminRecordId);
  const money=value=>value==null?'':mxn(value);
  const columns={
    enrollments:[['Costo',r=>money(r.amount)],['Fecha',r=>reportMoment(r.date)]],
    commissions:[['Comisión',r=>money(r.amount)],['Concepto',r=>r.tipo],['Porcentaje',r=>r.percent+'%'],
      ['Fecha de generación',r=>reportMoment(r.date)],['Fecha de pago',r=>reportMoment(r.paidAt)]],
    overdue:[['Comisión a pagar',r=>money(r.amount)],['Fecha',r=>reportMoment(r.date)],
      ['Fecha de pago',r=>reportMoment(r.paidAt)],['Estado',r=>r.paid?'Pagada':'Pendiente']],
    differences:[['Tipo',r=>r.tipo],['Monto cobrado',r=>money(r.amount)],['Pago',r=>money(r.paid)],
      ['Diferencia',r=>money(r.difference)],['Fecha',r=>reportMoment(r.date)]],
    recoveries:[['Total deuda',r=>money(r.debt)],['Monto abono',r=>money(r.amount)],['Saldo restante',r=>money(r.balance)],
      ['Tipo de cobro',r=>r.tipo],['Fecha',r=>reportMoment(r.date)]]
  }[adminRecordKind];
  const withFolio=adminRecordKind!=='enrollments';
  return `<div class="page-actions module-tabs" aria-label="Registros para corregir">
    ${Object.entries(adminRecordTypes).filter(([kind])=>kind!=='recoveries'||legacy).map(([kind,title])=>`<button type="button" class="button ${kind===adminRecordKind?'primary':'secondary'}"
      data-admin-kind="${kind}" aria-pressed="${kind===adminRecordKind}">${title}</button>`).join('')}</div>
   <section class="panel report-card"><form id="admin-record-filter"><div class="form-grid">
    ${adminSelect('group','Grupo',[['','Todos'],...adminGroups()],adminRecordGroup)}
    ${adminOptional('query','Buscar cliente, folio o concepto','search',adminRecordQuery,'maxlength="200"')}
   </div><div class="dialog-actions"><button type="button" class="button secondary" data-admin-refresh>Recargar</button>
    <button type="submit" class="button secondary">Buscar</button></div></form></section>`
   +(editing?adminRecordForm(editing):'')
   +`<section class="panel"><div class="panel-head"><h2>${adminRecordTypes[adminRecordKind]}</h2><span>${rows.length} registros</span></div>
    ${adminRowTable(['ID','Grupo',...(withFolio?['Folio']:[]),'Cliente',...columns.map(([label])=>label),'Acciones'],rows.map(row=>`<tr>
    <td>${esc(row.id)}</td><td>${esc(adminGroupName(row.group))}</td>
    ${withFolio?`<td>${esc(row.folio||adminReference(row.sale)?.folio||'')}</td>`:''}
    <td>${esc(row.name||adminReference(row.sale)?.name||'')}</td>
    ${columns.map(([,value])=>`<td>${esc(value(row)??'')}</td>`).join('')}
    <td><div class="commission-actions"><button class="table-action" data-edit-admin-record="${esc(row.id)}">Editar</button>
    <button class="table-action" data-delete-admin-record="${esc(row.id)}">Eliminar</button></div></td></tr>`),'No hay registros con estos filtros.')}</section>`;
}

function adminMovements(){
  const saleWithPayments=new Set(ledger.payments.map(p=>p.sale));
  const source=ledger.groups.find(g=>String(g.id)===adminOrigin);
  if(!source)return [];
  const payments=source.open?ledger.payments.filter(p=>p.group===source.id)
    .map(p=>({...p,kind:'payment',label:p.correction?'Corrección de abono':'Abono'})):[];
  const collections=ledger.operations.filter(c=>c.group===source.id&&!saleWithPayments.has(c.sale)&&(source.open||c.pagoCliente===0))
    .map(c=>({...c,kind:'collection',amount:c.pagoCliente,label:c.pagoCliente?'Cobro':'Sin pago'}));
  return [...payments,...collections].filter(row=>{
    const sale=adminReference(row.sale);
    return !sale?.cancelledOn&&(!adminMoveQuery||normalize([sale?.folio,sale?.name].join(' ')).includes(normalize(adminMoveQuery)));
  }).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
}

function adminMoveView(){
  const targets=adminGroups(true).filter(([id])=>String(id)!==adminOrigin);
  const movements=adminMovements();
  return `<section class="panel report-card"><h2>Corregir grupo de un cobro</h2>
    <form id="admin-move-filter"><div class="form-grid">
      ${adminSelect('group','Grupo equivocado',[['','Selecciona un grupo'],...adminGroups()],adminOrigin)}
      ${adminSelect('target','Grupo correcto',[['','Selecciona un grupo abierto'],...targets],adminDestination)}
      ${adminOptional('query','Folio o cliente','search',adminMoveQuery,'maxlength="200"')}
    </div><div class="dialog-actions"><button class="button secondary" type="button" data-admin-refresh>Recargar</button>
      <button class="button secondary" type="submit" value="filter">Buscar</button></div>
    ${adminRowTable(['Seleccionar','Folio','Cliente','Movimiento','Tipo de cobro','Importe','Fecha'],
      movements.map(row=>{const sale=adminReference(row.sale);return `<tr>
        <td><input type="radio" name="movement" value="${row.kind}:${esc(row.id)}" aria-label="Seleccionar ${esc(row.label+' '+(sale?.folio??''))}"></td>
        <td>${esc(sale?.folio??'')}</td><td>${esc(sale?.name??'')}</td>
        <td>${esc(row.label)}</td><td>${esc(row.tipo||operationFor(sale)?.tipo||'')}</td>
        <td class="money">${mxn(row.amount)}</td><td>${esc(reportMoment(row.date))}</td></tr>`;}),
      'No hay movimientos disponibles para mover.')}
    <div class="panel-foot"><span>${movements.length} movimientos</span>
      <button class="button primary" type="submit" value="move" ${movements.length&&targets.length?'':'disabled'}>Mover seleccionado</button></div>
    <p class="management-error" role="alert"></p></form></section>`;
}

function adminRemovalSummary(id){
  const operations=new Map(ledger.operations.map(row=>[row.sale,row]));
  const collections=ledger.operations.filter(row=>row.group===id);
  const payments=ledger.payments.filter(row=>row.group===id);
  const differences=ledger.differences.filter(row=>row.group===id);
  const absences=ledger.absences.filter(row=>row.group===id);
  const salesAffected=new Set([...collections,...payments,...absences].map(row=>row.sale));
  for(const sale of sales)if(sale.importGroup===id)salesAffected.add(sale.id);
  const blocked=ledger.payments.some(row=>{
    const collection=operations.get(row.sale);
    return collection&&collection.group!==row.group&&(collection.group===id||row.group===id);
  })||ledger.commissions.some(row=>row.paid&&row.paidGroup!=null&&row.group!==row.paidGroup&&(row.group===id||row.paidGroup===id));
  const totals=[
    ['Ventas que quedarán disponibles',salesAffected.size],['Cobros',collections.length],['Abonos',payments.length],
    ['Comisiones',ledger.commissions.filter(c=>c.group===id||c.paidGroup===id).length],
    ['Diferencias',differences.length],['Bonos incluidos en diferencias',differences.filter(d=>d.bonus||d.tipo?.startsWith('Bono')).length],
    ['Comisiones atrasadas',ledger.overdue.filter(row=>row.group===id).length],
    ['Recuperaciones',ledger.recoveries.filter(row=>row.group===id).length],
    ['Contratos / inscripciones',ledger.enrollments.filter(row=>row.group===id).length],
    ['Arqueos',ledger.closings.filter(row=>row.group===id).length],
    ['Gastos de arqueo',ledger.closings.filter(row=>row.group===id).reduce((count,row)=>count+(row.expenses?.length??0),0)],
    ['Registros de «No llegó»',absences.length]
  ];
  return {blocked,totals};
}

function adminRemoveView(){
  const group=ledger.groups.find(g=>g.open&&String(g.id)===adminRemoveGroup);
  const summary=group&&adminRemovalSummary(group.id);
  return `<section class="panel report-card"><h2>Eliminar grupo abierto</h2>
    <p>Se borra el grupo con su operación. Los folios originales quedan disponibles para volver a cobrarse.</p>
    <div class="commission-actions">
      ${adminSelect('removeGroup','Grupo abierto a eliminar',[['','Selecciona un grupo'],...adminGroups(true)],group?.id??'')}
      <button type="button" class="button secondary" data-admin-refresh>Recargar</button>
    </div>
    ${summary?adminRowTable(['Información que se eliminará o inicializará','Registros'],
      summary.totals.map(([label,count])=>`<tr><td>${label}</td><td>${count}</td></tr>`),''):''}
    ${summary?.blocked?'<p class="notice">Este grupo tiene abonos o comisiones vinculados a otro corte. Corrige esos movimientos antes de eliminarlo.</p>':''}
    ${summary&&!summary.blocked?`<form data-command="admin.group.remove">
      <input type="hidden" name="group" value="${group.id}">
      ${field('confirmation','Escribe el nombre exacto del grupo','text','','maxlength="100" autocomplete="off"')}
      <p class="management-error" role="alert"></p>
      <div class="dialog-actions"><button type="submit" class="button secondary danger-button">Eliminar grupo y todo</button></div>
    </form>`:''}</section>`;
}

function administrationView(){
  if(!adminTab)return adminMenu();
  if(adminTab==='users')return usersView();
  const views={cutEditor:cutEditorView,advisorCommission:advisorCommissionView,records:adminCorrectionsView,move:adminMoveView,remove:adminRemoveView,reset:resetOperationForm};
  return adminHeading(adminOptions[adminTab][0])+views[adminTab]();
}

async function adminAction(button,operation){
  if(button.disabled)return;
  button.disabled=true;
  try{await operation();}catch(error){toast(error.message);}
  finally{button.disabled=false;}
}

document.addEventListener('click',event=>{
  if(!window.AmorRemote?.admin)return;
  const tab=event.target.closest('[data-admin-tab]');
  if(tab){
    adminTab=tab.dataset.adminTab;
    render();
    if(adminTab==='advisorCommission')clearAdvisorCommission();
    if(adminTab==='users')void loadUsers().catch(error=>toast(error.message));
    return;
  }
  const reload=event.target.closest('[data-admin-refresh]');
  if(reload){void adminAction(reload,()=>window.AmorRemote.refresh());return;}
  const removeAdvisor=event.target.closest('[data-admin-advisor-remove]');
  if(removeAdvisor){
    const advisor=ledger.advisors.find(a=>a.id===removeAdvisor.dataset.adminAdvisorRemove);
    if(advisor&&confirm(`¿Eliminar al asesor ${advisor.name} y su número de ruta?`)){
      void adminAction(removeAdvisor,async()=>{
        await window.AmorRemote.command('admin.advisor.remove',{advisor:advisor.id});
        toast('Asesor eliminado.');
      });
    }
    return;
  }
  const reopen=event.target.closest('[data-admin-reopen]');
  if(reopen){
    const group=ledger.groups.find(g=>String(g.id)===reopen.dataset.adminReopen&&!g.open);
    if(group&&confirm(`¿Reabrir el corte de ${group.name}? Se eliminarán el arqueo y sus gastos para registrar un nuevo cierre.`)){
      void adminAction(reopen,async()=>{
        await window.AmorRemote.command('admin.group.reopen',{group:group.id,closedAt:group.closedAt});
        toast('Corte reabierto.');
      });
    }
    return;
  }
  const kind=event.target.closest('[data-admin-kind]');
  if(kind){adminRecordKind=kind.dataset.adminKind;adminRecordId=null;render();return;}
  const edit=event.target.closest('[data-edit-admin-record]');
  if(edit){adminRecordId=edit.dataset.editAdminRecord;render();return;}
  const remove=event.target.closest('[data-delete-admin-record]');
  const record=remove&&adminRecords().find(row=>row.id===remove.dataset.deleteAdminRecord);
  const message=record?.linkedCommission?'¿Eliminar el pago atrasado y devolver la comisión a pendiente?':'¿Eliminar este registro y actualizar los totales de su corte?';
  if(record&&confirm(message)){
    void adminAction(remove,async()=>{
      await window.AmorRemote.command('admin.record.delete',{kind:adminRecordKind,id:remove.dataset.deleteAdminRecord,confirmation:'ELIMINAR'});
      adminRecordId=null;render();toast('Registro eliminado.');
    });
  }
  const ticket=event.target.closest('[data-admin-ticket]');
  if(ticket)void adminAction(ticket,async()=>{
    await window.AmorRemote.command('admin.tickets',{enabled:!ledger.ticketsEnabled});toast('Configuración de tickets guardada.');
  });
  const disable=event.target.closest('[data-disable-profile]');
  const account=disable&&adminUsers.find(u=>u.id===disable.dataset.disableProfile);
  if(account&&confirm(`¿Dar de baja el acceso de ${account.usuario}?`))void adminAction(disable,async()=>{
    await window.AmorRemote.command('profile.set',{user:account.id,name:account.nombre,role:account.rol,active:'false'});
    await loadUsers();toast('Acceso dado de baja.');
  });
});

document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!['admin-record-filter','admin-move-filter','admin-password-reset'].includes(form.id)||!window.AmorRemote?.admin)return;
  event.preventDefault();
  const data=Object.fromEntries(new FormData(form));
  if(form.id==='admin-record-filter'){
    adminRecordGroup=data.group;adminRecordQuery=data.query.trim();adminRecordId=null;
  }else if(form.id==='admin-move-filter'){
    adminOrigin=data.group;adminDestination=data.target;adminMoveQuery=data.query.trim();
    if(event.submitter?.value==='move'){
      const movement=adminMovements().find(row=>row.kind+':'+row.id===data.movement);
      const error=form.querySelector('.management-error');
      const target=ledger.groups.find(g=>String(g.id)===adminDestination&&g.open&&g.id!==movement?.group);
      if(!movement||!target){error.textContent='Selecciona el movimiento y el grupo correcto.';return;}
      const sale=adminReference(movement.sale);
      if(!confirm(`¿Mover ${movement.label.toLowerCase()} del folio ${sale?.folio??''} por ${mxn(movement.amount)} de ${adminGroupName(movement.group)} a ${target.name}?`))return;
      await adminAction(event.submitter,async()=>{
        await window.AmorRemote.command('admin.group.move',{kind:movement.kind,id:movement.id,group:movement.group,target:target.id});
        toast('Movimiento asignado al grupo correcto.');
      });
      return;
    }
  }else{
    const button=form.querySelector('button[type="submit"]');
    if(button.disabled)return;
    button.disabled=true;
    try{
      const result=await window.AmorAccounts.resetPassword(data);
      form.reset();toast(`Contraseña de ${result.username} restablecida.`);
    }catch(error){form.querySelector('.management-error').textContent=error.message;}
    finally{button.disabled=false;}
    return;
  }
  render();
});

document.addEventListener('change',event=>{
  if(!window.AmorRemote?.admin||page!=='usuarios')return;
  const input=event.target;
  if(adminTab==='remove'&&input.name==='removeGroup'){
    adminRemoveGroup=input.value;
    render();
  }else if(input.form?.id==='admin-move-filter'&&input.name==='group'){
    adminOrigin=input.value;
    adminDestination=input.form.elements.target.value===adminOrigin?'':input.form.elements.target.value;
    adminMoveQuery=input.form.elements.query.value.trim();
    render();
  }
});

let advisorCommissionResult=null;
function clearAdvisorCommission(){advisorCommissionResult=null;}
const advisorCommissionLabels=[
 ['base15','Base Consigna 15%'],['gastos','Gastos (descontados de la base de consigna)'],['atrasadas','Comisiones atrasadas pagadas (descontadas de la base)'],['consigna15','Consigna 15%'],
 ['base5','Base Consigna 5%'],['consigna5','Consigna 5%'],['promotora','Promotora 50% (5%)'],
 ['consigna_neta','Total comisión consigna'],
 ['especial','Especial 5%'],['contado','Contado 5%'],['especial_contado','Total Especial / Contado'],
 ['recuperaciones','Recuperaciones 5%'],['total','TOTAL COMISIÓN ASESOR']
];
function advisorCommissionView(){
 if(!window.AmorRemote?.admin)return '<p class="empty">Consulta exclusiva del administrador.</p>';
 const closed=ledger.groups.filter(g=>!g.open&&ledger.closings.some(c=>c.group===g.id));
 const result=advisorCommissionResult;
 const group=result&&closed.find(g=>g.id===result.group);
 return '<section class="panel report-card"><form id="advisor-commission-form">'+
 '<label>Grupo / corte<select name="group" required><option value="">Selecciona un corte cerrado</option>'+
 closed.map(g=>'<option value="'+g.id+'" '+(g.id===group?.id?'selected':'')+'>'+esc(groupCaption(g))+' · '+esc(advisorCaption(ledger.advisors.find(a=>a.id===g.advisor)))+'</option>').join('')+
 '</select></label><div class="dialog-actions"><button class="button primary" type="submit">Consultar</button></div><p class="management-error" role="alert"></p></form></section>'+
 (group?'<section class="panel report-card"><h2>'+esc(groupCaption(group))+'</h2><dl class="calculation">'+advisorCommissionLabels.map(([key,label])=>'<div'+(key==='total'?' class="summary-total summary-total-primary"':'')+'><dt>'+label+'</dt><dd class="money">'+mxn(result.data[key])+'</dd></div>').join('')+
 '</dl><div class="dialog-actions"><button class="button secondary" type="button" data-private-commission-download>Descargar Excel</button><button class="button secondary" type="button" data-private-commission-pdf>Descargar PDF</button></div></section>':'');
}
document.addEventListener('submit',async event=>{
 const form=event.target;
 if(form.id!=='advisor-commission-form')return;
 event.preventDefault();
 if(!window.AmorRemote?.admin)return;
 const button=form.querySelector('button'),group=Number(new FormData(form).get('group'));
 if(button.disabled||!group)return;
 button.disabled=true;
 try{
  const data=await window.AmorRemote.advisorCommission(group);
  if(!window.AmorRemote?.admin||adminTab!=='advisorCommission'||!form.isConnected)return;
  advisorCommissionResult={group,data};render();
 }catch(error){form.querySelector('.management-error').textContent=error.message;}
 finally{button.disabled=false;}
});
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-private-commission-download]');
 if(!button||!window.AmorRemote?.admin||!advisorCommissionResult)return;
 const result=advisorCommissionResult,group=ledger.groups.find(g=>g.id===result.group);
 if(!group)return;
 button.disabled=true;
 try{
  const ExcelJS=await AmorImport.loadExcel(),book=new ExcelJS.Workbook(),sheet=book.addWorksheet('Comisión asesor');
  sheet.addRow(['COMISIÓN DEL ASESOR',groupCaption(group)]);
  sheet.addRow(['Asesor',advisorCaption(ledger.advisors.find(a=>a.id===group.advisor))]);
  for(const [key,label] of advisorCommissionLabels)sheet.addRow([label,result.data[key]]).getCell(2).numFmt='#,##0.00;[Red](#,##0.00)';
  sheet.getColumn(1).width=48;sheet.getColumn(2).width=30;
  const blob=new Blob([await book.xlsx.writeBuffer()],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  if(window.AmorRemote?.admin&&advisorCommissionResult===result)downloadSicarFile(blob,'Comision_asesor_corte_'+group.id+'.xlsx');
 }catch(error){toast(error.message);}finally{button.disabled=false;}
});

document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-private-commission-pdf]');
 if(!button||!window.AmorRemote?.admin||!advisorCommissionResult)return;
 const result=advisorCommissionResult,group=ledger.groups.find(g=>g.id===result.group);
 if(!group)return;
 button.disabled=true;
 try{
  const PDF=await loadSicarPdf(),doc=new PDF({unit:'pt',format:'a4'});
  doc.setFont('helvetica','bold').setFontSize(18);doc.text('COMISIÓN DEL ASESOR',36,45);
  doc.setFont('helvetica','normal').setFontSize(11);
  doc.text(doc.splitTextToSize(groupCaption(group)+' · '+advisorCaption(ledger.advisors.find(a=>a.id===group.advisor)),520),36,68);
  let y=100;
  for(const [key,label] of advisorCommissionLabels){
   doc.setFont('helvetica',key==='total'?'bold':'normal');
   doc.text(label,36,y);doc.text(mxn(result.data[key]),555,y,{align:'right'});y+=24;
  }
  if(window.AmorRemote?.admin&&advisorCommissionResult===result)downloadSicarFile(doc.output('blob'),'Comision_asesor_corte_'+group.id+'.pdf');
 }catch(error){toast(error.message);}finally{button.disabled=false;}
});

// Editor administrativo: el ID del corte (no el nombre) identifica su historial.
const cutEditTabs={collection:'Cobros y liquidaciones',payment:'Abonos',commissions:'Comisiones',overdue:'Comisiones atrasadas',
  differences:'Garantías, diferencias y bonos',recoveries:'Recuperaciones del corte',enrollments:'Inscripciones',closing:'Arqueo y gastos'};
let cutEditGroup='',cutEditKind='collection',cutEditQuery='',cutEditRecord=null;
function clearCutEditor(){cutEditGroup='';cutEditKind='collection';cutEditQuery='';cutEditRecord=null;}
function openCutEditor(group){
  if(!window.AmorRemote?.admin)return;
  clearCutEditor();cutEditGroup=String(group);adminTab='cutEditor';
  if(page==='usuarios')render();else location.hash='usuarios';
}
function cutEditRows(kind,group,search=''){
  const key={collection:'operations',payment:'payments',closing:'closings'}[kind]||kind;
  return (ledger[key]||[]).filter(r=>String(r.group)===String(group)||(kind==='commissions'&&r.paid&&String(r.paidGroup)===String(group)))
    .filter(r=>!search||normalize([r.folio||adminReference(r.sale)?.folio,r.name||adminReference(r.sale)?.name,r.tipo,r.method].join(' ')).includes(normalize(search)))
    .sort((a,b)=>String(b.date).localeCompare(String(a.date)));
}
const cutEditName=r=>r.name||adminReference(r.sale)?.name||'—';
const cutEditFolio=r=>r.folio||adminReference(r.sale)?.folio||'—';
const cutEditAmount=(r,kind)=>kind==='collection'?r.pagoCliente:r.amount;
function cutEditExpenseRow(expense={}){
  return `<div class="form-grid" data-cut-expense>${field('expenseConcept','Concepto','text',expense.concept||'','maxlength="200"')}
    ${adminMoneyField('expenseAmount','Importe',expense.monto??0)}<button type="button" class="table-action" data-cut-remove-expense>Quitar gasto</button></div>`;
}
function cutEditForm(row,kind){
  if(kind==='recoveries'&&row.pending)return '<p class="empty">Este abono está vinculado a Pendientes. Consulta su historial en ese módulo.</p>';
  const isCollection=kind==='collection',isPayment=kind==='payment',isClosing=kind==='closing';
  const op=isPayment?ledger.operations.find(o=>o.sale===row.sale):row;
  let fields='';
  if(isCollection){
    const sale=adminReference(row.sale);
    if(sale?.cancelledOn)return '<p class="empty">El folio está cancelado; no se puede cobrar.</p>';
    fields=adminSelect('tipo','Modalidad',AmorRules.tipos.filter(t=>t!=='Regalo').map(t=>[t,t]),row.tipo)
      +adminMoneyField('nota','Nota de crédito',row.nota)+adminMoneyField('aplicado','Monto aplicado',row.montoBase)
      +adminMoneyField('pase','Pase por cambio',row.pase)+adminMoneyField('consigna','Total Consigna mixta',row.input?.consigna||0)
      +adminMoneyField('especial','Total Especial mixto',row.input?.especial||0)
      +adminMoneyField('pago','Total pagado corregido (no es un abono nuevo)',row.pagoCliente)
      +adminSelect('method','Forma del movimiento de corrección',['Efectivo','Transferencia','Tarjeta'].map(t=>[t,t]),
        ledger.payments.filter(p=>p.sale===row.sale).sort((a,b)=>String(b.date).localeCompare(String(a.date)))[0]?.method||'Efectivo')
      +adminOptional('creditNoteFolio','Folio de nota de crédito (Consigna liquidada)','text',row.creditNoteFolio,'maxlength="80"')
      +adminOptional('notes','Observaciones','text',row.notes,'maxlength="300"');
  }else if(isPayment){
    if(!op)return '<p class="empty">Este abono no tiene un cobro asociado.</p>';
    fields=adminMoneyField('amount',row.amount<0?'Importe de ajuste (se conserva el signo negativo)':'Importe del abono corregido',Math.abs(row.amount))
      +adminSelect('method','Forma de pago',['Efectivo','Transferencia','Tarjeta'].map(t=>[t,t]),row.method)
      +adminDateField('date','Fecha y hora',row.date)
      +adminOptional('creditNoteFolio','Folio de nota de crédito (si liquida Consigna)','text',op.creditNoteFolio,'maxlength="80"')
      +adminOptional('notes','Observaciones','text',row.notes,'maxlength="300"');
  }else if(isClosing){
    fields=adminMoneyField('cash','Efectivo',row.cash)+cutDepositEditor(row.group,row)
      +`<div class="expense-list"><h3>Gastos</h3><div id="cut-edit-expenses">${row.expenses.map(cutEditExpenseRow).join('')}</div>
        <button type="button" class="button secondary" data-cut-add-expense>＋ Agregar gasto</button></div>`;
  }else{
    fields=adminRecordFields(row,kind);
    if(kind==='overdue'||kind==='recoveries')fields+=adminOptional('month','Mes'+(row.month?' (actual: '+esc(row.month)+')':''),'month',/^\d{4}-\d{2}$/.test(row.month||'')?row.month:'');
    if(kind==='recoveries')fields+=adminOptional('originGroup','Grupo de origen','text',row.originGroup,'maxlength="100"');
    if(kind==='differences')fields+=adminOptional('notes','Observaciones','text',row.notes,'maxlength="300"');
  }
  const canDelete=!['collection','commissions','closing'].includes(kind);
  const paidCommission=(isCollection||isPayment)&&ledger.commissions.find(c=>c.sale===row.sale&&c.paid);
  return `<section class="panel report-card" aria-labelledby="cut-edit-title"><div class="panel-head">
    <h2 id="cut-edit-title">Editar ${isClosing?'arqueo':esc(cutEditFolio(row)+' · '+cutEditName(row))}</h2>
    <button type="button" class="button secondary" data-cut-cancel>Cancelar</button></div>
    ${paidCommission?'<p class="muted">Este folio tiene comisión pagada. Devuélvela a pendiente antes de cambiar los importes.</p>':''}
    <form id="cut-editor-form"><div class="form-grid">${fields}</div>
    ${isCollection?'<div id="cut-edit-preview" aria-live="polite"></div>':''}
    <label>Motivo de la corrección<textarea name="reason" required maxlength="300" rows="2" placeholder="¿Por qué se modifica este registro?"></textarea></label>
    <p class="management-error" role="alert"></p><div class="dialog-actions">
    ${canDelete?'<button type="submit" class="button secondary danger-button" value="delete" formnovalidate>Eliminar registro</button>':''}
    <button type="submit" class="button primary" value="save">Guardar corrección</button></div></form></section>`;
}
function cutEditorView(){
  if(!window.AmorRemote?.admin)return '';
  const g=ledger.groups.find(g=>String(g.id)===cutEditGroup);
  const close=g&&ledger.closings.find(c=>c.group===g.id);
  const groups=ledger.groups.map(g=>[g.id,groupCaption(g)+' · '+advisorCaption(ledger.advisors.find(a=>a.id===g.advisor))]);
  let html=`<section class="panel report-card"><form id="cut-editor-filter"><div class="form-grid">
    ${adminSelect('group','Grupo / corte',[['','Selecciona un corte'],...groups],cutEditGroup)}
    ${adminOptional('query','Buscar cliente o folio','search',cutEditQuery,'maxlength="200"')}
    </div><div class="dialog-actions"><button type="submit" class="button secondary">Buscar</button>
    <button type="button" class="button secondary" data-admin-refresh>Recargar</button></div></form></section>`;
  if(!g)return html;
  const report=close?.report||AmorWorkflow.summary(ledger,g.id);
  html+=`<section class="panel report-card"><div class="panel-head"><h2>${esc(groupCaption(g))}</h2><strong>${g.open?'Abierto':'Cerrado · conserva su fecha de cierre'}</strong></div>
    <dl class="calculation">${[['Cobros',report.cobros],['Comisiones pagadas',report.commissions],['Comisiones atrasadas',report.overdue],['Diferencias',report.differences],['Importe del corte',report.total]].map(([name,amount])=>`<div class="summary-total"><dt>${name}</dt><dd class="money">${mxn(amount)}</dd></div>`).join('')}</dl>
    </section><div class="page-actions module-tabs" aria-label="Movimientos del corte">
    ${Object.entries(cutEditTabs).filter(([kind])=>kind!=='recoveries'||cutEditKind==='recoveries'||ledger.recoveries.some(r=>r.group===g.id)).map(([kind,label])=>`<button type="button" class="button ${kind===cutEditKind?'primary':'secondary'}" data-cut-edit-kind="${kind}" aria-pressed="${kind===cutEditKind}">${label}</button>`).join('')}</div>`;
  if(cutEditKind==='closing'){
    return html+(close?cutEditForm(cutEditRecord||close,'closing'):'<section class="panel report-card"><p class="empty">Aún no tiene arqueo. Cierra el corte normalmente desde Arqueo y cierres.</p></section>');
  }
  const rows=cutEditRows(cutEditKind,g.id,cutEditQuery);
  if(cutEditRecord)html+=cutEditForm(cutEditRecord,cutEditKind);
  const kind=cutEditKind;
  return html+`<section class="panel"><div class="panel-head"><h2>${cutEditTabs[kind]}</h2><span>${rows.length} registros</span></div>
    ${adminRowTable(['Folio','Cliente','Fecha','Concepto','Importe',kind==='collection'?'Saldo':'Estado','Acción'],rows.map(r=>`<tr>
      <td>${esc(cutEditFolio(r))}</td><td>${esc(cutEditName(r))}</td><td>${esc(reportMoment(r.date))}</td>
      <td>${esc(r.tipo||r.method||'—')}</td><td class="money">${mxn(cutEditAmount(r,kind))}</td>
      <td>${kind==='collection'?mxn(r.saldo):['commissions','overdue'].includes(kind)?(r.paid?'<strong class="status paid">Pagada</strong>':'Pendiente'):r.correction?'Ajuste':'—'}</td>
      <td>${kind==='recoveries'&&r.pending?'<a href="#pendientes" class="table-action">Ver Pendientes</a>':`<button type="button" class="table-action" data-cut-edit-record="${esc(r.id)}">Editar</button>`}</td></tr>`),'Sin movimientos en este corte.')}</section>`;
}
function cutEditPreview(form){
  if(cutEditKind!=='collection'||!cutEditRecord)return;
  const el=form.querySelector('#cut-edit-preview');
  const data=Object.fromEntries(new FormData(form));
  for(const [name,visible] of Object.entries({aplicado:['Especial','Contado','Garantía','PXC','Bono'].includes(data.tipo),
    pase:data.tipo==='Consigna/PXC',consigna:data.tipo==='Especial/Consigna',especial:data.tipo==='Especial/Consigna',
    pago:AmorRules.conAbonos.includes(data.tipo),creditNoteFolio:data.tipo==='Consigna'})){
    form.elements[name].closest('label').style.display=visible?'':'none';
  }
  try{
    const r=AmorRules.validarRegistro({...data,monto:cutEditRecord.monto,correccion:true});
    el.innerHTML=`<dl class="calculation">${[['Total a cobrar',r.totalAPagar],['Pago corregido',r.pagoCliente],['Saldo',r.saldo],['Comisión generada',r.comisionPromotora]].map(([label,value])=>`<div class="summary-total"><dt>${label}</dt><dd class="money">${mxn(value)}</dd></div>`).join('')}</dl>`;
  }catch(e){el.textContent=e.message;}
}
document.addEventListener('click',event=>{
  if(!window.AmorRemote?.admin)return;
  const direct=event.target.closest('[data-admin-cut]');
  if(direct){openCutEditor(direct.dataset.adminCut);return;}
  if(page!=='usuarios'||adminTab!=='cutEditor')return;
  const tab=event.target.closest('[data-cut-edit-kind]'),edit=event.target.closest('[data-cut-edit-record]');
  if(tab){cutEditKind=tab.dataset.cutEditKind;cutEditRecord=null;cutEditQuery='';render();return;}
  if(edit){
    cutEditRecord=cutEditRows(cutEditKind,cutEditGroup).find(r=>String(r.id)===edit.dataset.cutEditRecord)||null;
    if(cutEditKind==='payment'&&cutEditRecord)cutEditRecord={...cutEditRecord,version:ledger.operations.find(o=>o.sale===cutEditRecord.sale)?.revision};
    render();const form=document.getElementById('cut-editor-form');if(form){cutEditPreview(form);form.scrollIntoView({block:'nearest'});}return;
  }
  if(event.target.closest('[data-cut-cancel]')){cutEditRecord=null;cutEditKind=cutEditKind==='closing'?'collection':cutEditKind;render();return;}
  if(event.target.closest('[data-cut-add-expense]'))document.getElementById('cut-edit-expenses')?.insertAdjacentHTML('beforeend',cutEditExpenseRow());
  event.target.closest('[data-cut-remove-expense]')?.closest('[data-cut-expense]')?.remove();
});
document.addEventListener('change',event=>{
  if(!window.AmorRemote?.admin||adminTab!=='cutEditor'||page!=='usuarios')return;
  if(event.target.form?.id==='cut-editor-filter'&&event.target.name==='group'){
    cutEditGroup=event.target.value;cutEditQuery='';cutEditRecord=null;render();
  }
});
document.addEventListener('input',event=>{
  if(event.target.form?.id==='cut-editor-form'&&cutEditKind==='collection')cutEditPreview(event.target.form);
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!['cut-editor-filter','cut-editor-form'].includes(form.id))return;
  event.preventDefault();
  if(!window.AmorRemote?.admin)return;
  const data=Object.fromEntries(new FormData(form));
  if(form.id==='cut-editor-filter'){cutEditGroup=data.group;cutEditQuery=data.query.trim();cutEditRecord=null;render();return;}
  const group=Number(cutEditGroup),kind=cutEditKind;
  const row=cutEditRecord||(kind==='closing'?ledger.closings.find(c=>c.group===group):null);
  const error=form.querySelector('.management-error'),submit=event.submitter||form.querySelector('button[value="save"]');
  if(!row||submit.disabled)return;
  const deleting=submit.value==='delete';
  try{
    if(!data.reason?.trim())throw new Error('Escribe el motivo de la corrección.');
    if(!deleting&&!form.reportValidity())return;
    if(deleting&&!confirm('¿Eliminar este registro y recalcular los importes? El historial de la corrección se conservará.'))return;
    if(kind==='commissions'){
      if(form.elements.paid.checked&&!data.paidAt)throw new Error('Captura la fecha de pago.');
      if(!form.elements.paid.checked)data.paidAt='';
      data.expectedPaid=row.paid;delete data.paid;
    }
    if(kind==='collection'){
      const result=AmorRules.validarRegistro({...data,monto:row.monto,correccion:true});
      if(result.tipo==='Consigna'&&result.saldo===0&&!data.creditNoteFolio.trim())throw new Error('Captura el folio de nota de crédito.');
      data.version=row.revision;
    }
    if(kind==='payment')data.version=row.version;
    if(kind==='closing'){
      data.expectedCash=row.cash;data.expectedDeposit=row.deposit;data.expectedDeposits=row.deposits??null;data.expectedExpenses=row.totalGastos;
      submit.disabled=true;
      if(!await prepareCutDeposits(form,data))return;
      data.expenses=[...form.querySelectorAll('[data-cut-expense]')].map(r=>({concept:r.querySelector('[name="expenseConcept"]').value,monto:r.querySelector('[name="expenseAmount"]').value}));
      delete data.expenseConcept;delete data.expenseAmount;
    }
    data.group=group;data.kind=kind;data.id=row.id;data.expectedAmount=cutEditAmount(row,kind);
    if(deleting)data.confirmation='ELIMINAR';
    submit.disabled=true;
    await window.AmorRemote.command(deleting?'admin.cut.delete':'admin.cut.edit',data);
    cutEditRecord=null;render();toast('Corrección guardada. Totales del corte actualizados.');
  }catch(e){if(error.isConnected)error.textContent=e.message;else toast(e.message);}
  finally{submit.disabled=false;}
});
