'use strict';
let adminUsers=[];
let selectedAdminUser=null;
let adminRevision=0;

function clearAdminUsers(){
  adminUsers=[];
  selectedAdminUser=null;
  adminRevision++;
  adminTab='users';adminRecordKind='enrollments';adminRecordGroup='';adminRecordQuery='';adminRecordId=null;adminOrigin='';adminMoveQuery='';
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
  return head('Administración','Crea cuentas, asigna privilegios y controla el acceso a los grupos.',button('Consultar usuarios','list-users','secondary'))
    +adminNavigation()+`<div class="report-grid">${createForm}${profileForm}${passwordForm}${assignmentForm}</div>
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

const adminTabs={users:'Usuarios',records:'Correcciones',move:'Corregir grupo',tickets:'Tickets de cobro',
  central:'Conexión central',remove:'Eliminar grupo abierto'};
let adminTab='users';
const adminRecordTypes={enrollments:'Contratos / inscripciones',commissions:'Comisiones pagadas',
  overdue:'Comisiones atrasadas',differences:'Diferencias',recoveries:'Recuperaciones'};
let adminRecordKind='enrollments',adminRecordGroup='',adminRecordQuery='',adminRecordId=null;
let adminOrigin='',adminMoveQuery='';
const adminReference=id=>sales.find(s=>s.id===id);
const adminGroupName=id=>{const group=ledger.groups.find(g=>g.id===id);return group?groupCaption(group):'';};
const adminOptional=(key,label,type,value,attrs='')=>`<label>${label}<input name="${key}" type="${type}" value="${esc(value??'')}" ${attrs}></label>`;
const adminSelect=(key,label,items,selected)=>`<label>${label}<select name="${key}">${items.map(([value,name])=>`
  <option value="${esc(value)}" ${String(value)===String(selected)?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`;
const adminGroups=(openOnly=false)=>ledger.groups.filter(g=>!openOnly||g.open).map(g=>[g.id,groupCaption(g)]);
const adminMoneyField=(key,label,value)=>field(key,label,'number',value,'min="0" step="0.01"');
const adminDateField=(key,label,value)=>field(key,label,'date',reportDate(value));
const adminRowTable=(headings,rows,empty)=>`<div class="table-scroll"><table><thead><tr>${headings.map(h=>`<th>${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.join('')}</tbody></table></div>${rows.length?'':`<p class="empty">${empty}</p>`}`;

function adminNavigation(){
  return `<div class="page-actions module-tabs" aria-label="Opciones de administración">
    ${Object.entries(adminTabs).map(([key,name])=>`<button class="button ${key===adminTab?'primary':'secondary'}"
      data-admin-tab="${key}">${name}</button>`).join('')}
    <a href="#configuracion" class="button secondary">Reiniciar sistema</a>
  </div>`;
}

function adminRecords(){
  return ledger[adminRecordKind].filter(row=>
    (adminRecordKind!=='commissions'||row.paid)&&(adminRecordKind!=='overdue'||!row.linkedCommission)
    &&(!adminRecordGroup||String(row.group)===adminRecordGroup)
    &&(!adminRecordQuery||normalize([row.name||adminReference(row.sale)?.name,row.folio||adminReference(row.sale)?.folio,adminGroupName(row.group)].join(' ')).includes(normalize(adminRecordQuery)))
  ).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
}

function adminRecordForm(row){
  const kind=adminRecordKind;
  const fields={
    enrollments:()=>adminMoneyField('amount','Costo',row.amount),
    commissions:()=>adminMoneyField('amount','Comisión',row.amount)+field('concept','Concepto','text',row.tipo,'maxlength="200"')
      +field('percent','Porcentaje','number',row.percent,'min="0" max="100" step="1"')
      +adminOptional('paidAt','Fecha de pago (vacía para regresar a pendiente)','date',reportDate(row.paidAt)),
    overdue:()=>field('folio','Folio','text',row.folio,'maxlength="100"')+adminMoneyField('amount','Comisión',row.amount)
      +adminOptional('paidAt','Fecha de pago','date',reportDate(row.paidAt)),
    differences:()=>field('folio','Folio','text',row.folio,'maxlength="80"')
      +adminSelect('concept','Concepto',differenceTypes.map(t=>[t,t]),row.tipo)
      +adminMoneyField('amount','Monto otorgado',row.amount)+adminMoneyField('payment','Pago',row.paid),
    recoveries:()=>field('folio','Folio','text',row.folio,'maxlength="80"')
      +adminSelect('concept','Modalidad',[['Consigna','Consigna'],['Especial','Especial']],row.tipo)
      +adminOptional('debt','Total de deuda','number',row.debt,'min="0" step="0.01"')
      +adminMoneyField('amount','Monto del abono',row.amount)
      +adminOptional('balance','Saldo restante','number',row.balance,'min="0" step="0.01"')
  };
  return formBox('admin.record.edit','Editar registro',
    `<input type="hidden" name="id" value="${esc(row.id)}"><input type="hidden" name="kind" value="${kind}">`
    +field('name','Cliente','text',row.name||adminReference(row.sale)?.name||'','maxlength="200"')
    +adminDateField('date',kind==='commissions'?'Fecha de generación':'Fecha',row.date)+fields[kind]());
}

function adminCorrectionsView(){
  const rows=adminRecords();
  const editing=rows.find(r=>r.id===adminRecordId);
  return `<section class="panel report-card"><h2>Correcciones administrativas</h2>
   <form id="admin-record-filter" class="form-grid">
    ${adminSelect('kind','Registros',Object.entries(adminRecordTypes),adminRecordKind)}
    ${adminSelect('group','Grupo',[['','Todos'],...adminGroups()],adminRecordGroup)}
    ${adminOptional('query','Buscar cliente o folio','search',adminRecordQuery,'maxlength="200"')}
    <button type="submit" class="button secondary">Buscar</button>
   </form></section>`
   +(editing?adminRecordForm(editing):'')
   +`<section class="panel"><div class="panel-head"><h2>${adminRecordTypes[adminRecordKind]}</h2><span>${rows.length} registros</span></div>
    ${adminRowTable(['Grupo','Cliente','Folio / concepto','Importe','Fecha','Acciones'],rows.map(row=>`<tr>
    <td>${esc(adminGroupName(row.group))}</td><td>${esc(row.name||adminReference(row.sale)?.name||'')}</td>
    <td>${esc([row.folio||adminReference(row.sale)?.folio,row.tipo].filter(Boolean).join(' · '))}</td>
    <td class="money">${mxn(row.amount)}</td><td>${esc(commissionDisplayDate(row.date))}</td><td><div class="commission-actions">
    <button class="table-action" data-edit-admin-record="${esc(row.id)}">Editar</button>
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
  const groups=adminGroups();
  const targets=adminGroups(true).filter(([id])=>String(id)!==adminOrigin);
  const movements=adminMovements();
  return `<section class="panel report-card"><h2>Corregir grupo de un cobro</h2>
   <form id="admin-move-filter" class="form-grid">${adminSelect('group','Grupo de origen',[['','Selecciona un grupo'],...groups],adminOrigin)}
   ${adminOptional('query','Cliente o folio','search',adminMoveQuery,'maxlength="200"')}
   <button class="button secondary" type="submit">Buscar</button></form></section>
   <section class="panel">${adminRowTable(['Folio','Cliente','Movimiento','Importe','Fecha','Grupo correcto'],
    movements.map(row=>{const sale=adminReference(row.sale);return `<tr><td>${esc(sale?.folio||'')}</td><td>${esc(sale?.name||'')}</td>
     <td>${row.label}</td><td class="money">${mxn(row.amount)}</td><td>${esc(commissionDisplayDate(row.date))}</td>
     <td>${targets.length?`<form data-command="admin.group.move" class="inline-form">
      <input type="hidden" name="id" value="${esc(row.id)}"><input type="hidden" name="kind" value="${row.kind}">
      <input type="hidden" name="group" value="${esc(adminOrigin)}">
      ${adminSelect('target','Grupo de destino',targets,'')}<button type="submit" class="button secondary">Mover</button>
      <p class="management-error" role="alert"></p></form>`:'Sin grupo abierto de destino'}</td></tr>`;}),
    'No hay movimientos disponibles para mover.')}</section>`;
}

function adminRemoveView(){
  const groups=adminGroups(true);
  return groups.length?formBox('admin.group.remove','Eliminar grupo abierto',
    `<div><p>Elimina los cobros, abonos, comisiones y demás movimientos del grupo. Los folios originales quedan disponibles para volver a cobrarse.</p></div>
    ${adminSelect('group','Grupo abierto',groups,'')}
    ${field('confirmation','Escribe el nombre exacto del grupo','text','','maxlength="100" autocomplete="off"')}`,'Eliminar grupo abierto')
    :'<section class="panel report-card"><h2>Eliminar grupo abierto</h2><p>No hay grupos abiertos para eliminar.</p></section>';
}

function administrationView(){
  if(adminTab==='users')return usersView();
  const views={records:adminCorrectionsView,move:adminMoveView,remove:adminRemoveView,
    tickets:()=>`<section class="panel report-card"><h2>Tickets de cobro</h2>
       <p>${ledger.ticketsEnabled?'Impresión activada':'Impresión desactivada'}. Al guardar un cobro, SICAR abre la ventana de impresión del navegador.</p>
       <button class="button primary" data-admin-ticket>${ledger.ticketsEnabled?'Desactivar tickets':'Activar tickets'}</button></section>`,
    central:()=>`<section class="panel report-card"><h2>Conexión central</h2><p>Base central de SICAR Cobranza en Supabase.</p>
       <form id="admin-cash-desk">${adminOptional('name','Nombre de esta caja','text',cashDeskName(),'maxlength="80"')}
         <p class="management-error" role="alert"></p>
         <div class="dialog-actions"><button class="button secondary" type="button" data-admin-connection>Probar conexión</button>
         <button class="button primary" type="submit">Guardar nombre de caja</button></div>
       </form></section>`
  };
  return head('Administración','')+adminNavigation()+views[adminTab]();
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
  if(tab){adminTab=tab.dataset.adminTab;render();return;}
  const edit=event.target.closest('[data-edit-admin-record]');
  if(edit){adminRecordId=edit.dataset.editAdminRecord;render();return;}
  const remove=event.target.closest('[data-delete-admin-record]');
  if(remove&&confirm('¿Eliminar este registro y actualizar los totales de su corte?')){
    void adminAction(remove,async()=>{
      await window.AmorRemote.command('admin.record.delete',{kind:adminRecordKind,id:remove.dataset.deleteAdminRecord,confirmation:'ELIMINAR'});
      adminRecordId=null;render();toast('Registro eliminado.');
    });
  }
  const ticket=event.target.closest('[data-admin-ticket]');
  if(ticket)void adminAction(ticket,async()=>{
    await window.AmorRemote.command('admin.tickets',{enabled:!ledger.ticketsEnabled});toast('Configuración de tickets guardada.');
  });
  const central=event.target.closest('[data-admin-connection]');
  if(central)void adminAction(central,async()=>{await window.AmorRemote.refresh();toast('Conexión central disponible.');});
  const disable=event.target.closest('[data-disable-profile]');
  const account=disable&&adminUsers.find(u=>u.id===disable.dataset.disableProfile);
  if(account&&confirm(`¿Dar de baja el acceso de ${account.usuario}?`))void adminAction(disable,async()=>{
    await window.AmorRemote.command('profile.set',{user:account.id,name:account.nombre,role:account.rol,active:'false'});
    await loadUsers();toast('Acceso dado de baja.');
  });
});

document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!['admin-record-filter','admin-move-filter','admin-cash-desk','admin-password-reset'].includes(form.id)||!window.AmorRemote?.admin)return;
  event.preventDefault();
  const data=Object.fromEntries(new FormData(form));
  if(form.id==='admin-record-filter'){
    adminRecordKind=data.kind;adminRecordGroup=data.group;adminRecordQuery=data.query.trim();adminRecordId=null;
  }else if(form.id==='admin-move-filter'){
    adminOrigin=data.group;adminMoveQuery=data.query.trim();
  }else{
    const button=form.querySelector('button[type="submit"]');
    if(button.disabled)return;
    button.disabled=true;
    try{
      if(form.id==='admin-cash-desk'){
        localStorage.setItem('sicar-cash-desk',data.name.trim());toast('Nombre de caja guardado.');
      }else{
        const result=await window.AmorAccounts.resetPassword(data);
        form.reset();toast(`Contraseña de ${result.username} restablecida.`);
      }
    }catch(error){form.querySelector('.management-error').textContent=error.message;}
    finally{button.disabled=false;}
    return;
  }
  render();
});
