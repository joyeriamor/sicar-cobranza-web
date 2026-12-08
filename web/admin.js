'use strict';
let adminUsers=[];
let selectedAdminUser=null;
let adminRevision=0;
function clearAdminUsers(){adminUsers=[];selectedAdminUser=null;adminRevision++;}
function usersView(){
  const editing=selectedAdminUser;
  const users=adminUsers.filter(u=>u.activo&&u.rol==='usuario');
  const profileForm=formBox('profile.set','Habilitar o actualizar perfil',
    field('email','Correo de la cuenta confirmada','email',editing?.email||'')
    +field('name','Nombre','text',editing?.nombre||'','maxlength="100"')
    +`<label>Rol<select name="role"><option value="usuario">Usuario</option><option value="admin" ${editing?.rol==='admin'?'selected':''}>Administrador</option></select></label>
      <label>Acceso<select name="active"><option value="true">Activo</option><option value="false" ${editing?.activo===false?'selected':''}>Desactivado</option></select></label>`);
  const assignmentForm=ledger.groups.some(g=>g.open)&&users.length?formBox('group.assign','Acceso a un grupo',groupSelect()
    +`<label>Usuario<select name="user" required>${users.map(u=>`<option value="${esc(u.id)}">${esc(u.nombre||u.email)}</option>`).join('')}</select></label>
    <label>Acción<select name="assigned"><option value="true">Asignar grupo</option><option value="false">Retirar grupo</option></select></label>`):'';
  return head('Administración','Habilita cuentas confirmadas y asigna acceso a sus grupos.',button('Consultar cuentas','list-users','secondary'))
    +`<div class="report-grid">${profileForm}${assignmentForm}</div>
      <section class="panel"><div class="panel-head"><h2>Cuentas confirmadas</h2><span>${adminUsers.length}</span></div>
      <div class="table-scroll"><table><thead><tr><th>Correo</th><th>Nombre</th><th>Rol</th><th>Acceso</th><th>Grupos</th><th>Perfil</th></tr></thead>
      <tbody>${adminUsers.map(u=>`<tr><td>${esc(u.email)}</td><td>${esc(u.nombre||'—')}</td>
      <td>${u.rol==='admin'?'Administrador':u.rol==='usuario'?'Usuario':'Sin perfil'}</td>
      <td>${u.activo?'Activo':'Sin acceso'}</td><td>${u.rol==='admin'?'Todos':esc(ledger.assignments.filter(a=>a.id_usuario===u.id)
        .map(a=>ledger.groups.find(g=>g.id===a.id_grupo)?.name).filter(Boolean).join(', '))}</td>
      <td><button class="table-action" data-edit-profile="${esc(u.id)}">Editar perfil</button></td></tr>`).join('')}</tbody></table></div></section>`;
}
async function loadUsers(){
  const request=++adminRevision;
  const result=await window.AmorRemote.users();
  if(request!==adminRevision)return;
  adminUsers=result;
  if(page==='usuarios')render();
}
document.addEventListener('click',async event=>{
  if(!window.AmorRemote?.admin)return;
  const trigger=event.target.closest('[data-action="list-users"]');
  const profile=event.target.closest('[data-edit-profile]');
  if(profile){selectedAdminUser=adminUsers.find(user=>user.id===profile.dataset.editProfile);render();return;}
  if(!trigger)return;
  trigger.disabled=true;
  try{await loadUsers();}catch(error){toast(error.message);}
  finally{trigger.disabled=false;}
});
