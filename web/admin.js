'use strict';
let adminUsers=[];
let selectedAdminUser=null;
let adminRevision=0;

function clearAdminUsers(){
  adminUsers=[];
  selectedAdminUser=null;
  adminRevision++;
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
      ${field('password','Contraseña inicial','password','','minlength="12" maxlength="72" autocomplete="new-password"')}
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
  const assignmentForm=ledger.groups.some(g=>g.open)&&users.length?formBox('group.assign','Acceso a un grupo',groupSelect()
    +`<label>Usuario<select name="user" required>${users.map(u=>`<option value="${esc(u.id)}">${esc(u.nombre)}</option>`).join('')}</select></label>
    <label>Acción<select name="assigned"><option value="true">Asignar grupo</option>
      <option value="false">Retirar grupo</option></select></label>`):'';
  return head('Administración','Crea cuentas, asigna privilegios y controla el acceso a los grupos.',button('Consultar usuarios','list-users','secondary'))
    +`<div class="report-grid">${createForm}${profileForm}${assignmentForm}</div>
      <section class="panel"><div class="panel-head"><h2>Usuarios</h2><span>${adminUsers.length}</span></div>
      <div class="table-scroll"><table><thead><tr><th>Usuario</th><th>Nombre</th><th>Privilegios</th><th>Acceso</th><th>Grupos</th><th>Perfil</th></tr></thead>
      <tbody>${adminUsers.map(u=>`<tr><td>${esc(u.usuario||'—')}</td><td>${esc(u.nombre)}</td>
      <td>${u.rol==='admin'?'Administrador':'Usuario'}</td>
      <td>${u.activo?'Activo':'Sin acceso'}</td><td>${u.rol==='admin'?'Todos':esc(ledger.assignments.filter(a=>a.id_usuario===u.id)
        .map(a=>ledger.groups.find(g=>g.id===a.id_grupo)?.name).filter(Boolean).join(', '))}</td>
      <td><button class="table-action" data-edit-profile="${esc(u.id)}">Editar perfil</button></td></tr>`).join('')}</tbody></table></div></section>`;
}

async function loadUsers(){
  const request=++adminRevision;
  const result=await window.AmorRemote.users();
  if(request!==adminRevision)return;
  adminUsers=result;
  if(selectedAdminUser)selectedAdminUser=result.find(user=>user.id===selectedAdminUser.id)||null;
  if(page==='usuarios')render();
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
