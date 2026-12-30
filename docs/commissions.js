'use strict';

function commissionDateLimits(history){
 const current=reportDate(new Date());
 const start=new Date(current+'T00:00:00Z');
 if(history){
  const day=start.getUTCDate();
  start.setUTCDate(0);
  start.setUTCDate(Math.min(day,start.getUTCDate()));
 }else start.setUTCDate(start.getUTCDate()-30);
 return {from:start.toISOString().slice(0,10),to:current};
}

const commissionFilters={pending:null,history:null};
let commissionHistory=false,commissionViewGroup=null,commissionSaving=false;
const commissionRateChanges=new Map();
function resetCommissionView(){
 commissionFilters.pending={query:'',group:'',allDates:true,arrears:false,...commissionDateLimits(false)};
 commissionFilters.history=null;
 commissionHistory=false;
 commissionViewGroup=null;
 commissionRateChanges.clear();
}

function commissionGroupName(group){
 return ledger.groups.find(g=>g.id===group)?.name||'GRUPO #'+group;
}

function commissionDisplayDate(value){
 const date=reportDate(value);
 return date?date.split('-').reverse().join('/'):'';
}

function commissionRows(){
 const salesById=new Map(sales.map(s=>[s.id,s]));
 const collections=new Map(ledger.operations.map(c=>[c.sale,c]));
 return ledger.commissions.map(c=>{
  const sale=salesById.get(c.sale),cobro=collections.get(c.sale);
  return {...c,groupName:commissionGroupName(c.group),name:c.name||sale?.name||'',folio:c.folio||sale?.folio||'',
   origin:c.sale?'VENTA':c.pending?'PENDIENTE':c.difference?'DIF #'+c.difference:'MANUAL ANTIGUA',cobro};
 });
}

function visibleCommissions(filters,history,groupId){
 const query=filters.query.trim().toLocaleLowerCase('es-MX');
 return commissionRows().filter(c=>{
  if(c.paid!==history||!canViewWorkGroup(c.group))return false;
  if(operatorWorkspace()&&!history&&filters.arrears&&ledger.groups.find(g=>g.id===c.group)?.advisor!==ledger.groups.find(g=>g.id===groupId)?.advisor)return false;
  if(!history&&(filters.arrears?c.group===groupId:c.group!==groupId))return false;
  if(filters.group&&String(c.group)!==filters.group)return false;
  if(query&&![c.name,c.folio,history?c.groupName:''].some(value=>value.toLocaleLowerCase('es-MX').includes(query)))return false;
  if(!history&&filters.allDates)return true;
  const date=reportDate(c.date);
  return date?date>=filters.from&&date<=filters.to:!history;
 }).sort((a,b)=>history?String(b.date).localeCompare(String(a.date))||Number(b.id)-Number(a.id):
  a.groupName.localeCompare(b.groupName,'es-MX')||a.name.localeCompare(b.name,'es-MX'));
}

function commissionAllows20(c){
 return !!c.cobro?.montoNeto&&!['Especial','Especial/Consigna','Especial 60%','Promotora 50%','Contado'].includes(c.tipo);
}

function commissionDisplayAmount(c){
 const change=commissionRateChanges.get(c.id);
 if(change===undefined||!commissionAllows20(c))return c.amount;
 if(!change)return c.cobro.comisionPromotora||c.amount;
 const rate=c.cobro.porcentajeGanancia>=50?14:20;
 return Math.floor((AmorRules.centavos(c.cobro.montoNeto)*rate+5000)/10000);
}

function commissionOptions(filters,history,group){
 if(!history&&!filters.arrears)return `<option value="">ACTUAL - ${esc(group?.name||'Sin grupo')}</option>`;
 const paidGroups=new Set(ledger.commissions.filter(c=>c.paid).map(c=>c.group));
 const groups=workGroups().filter(g=>history?paidGroups.has(g.id):g.id!==group?.id&&(!operatorWorkspace()||g.advisor===group?.advisor))
  .sort((a,b)=>a.name.localeCompare(b.name,'es-MX'));
 return `<option value="">${history?'TODOS LOS GRUPOS':'TODOS LOS GRUPOS ANTERIORES'}</option>`
  +groups.map(g=>`<option value="${g.id}" ${filters.group===String(g.id)?'selected':''}>${esc(history?g.id+' - '+g.name:groupCaption(g))}</option>`).join('');
}

function commissionFilterForm(filters,history,group){
 const dateDisabled=!history&&filters.allDates?'disabled':'';
 return `<section class="panel commission-filters"><form id="commission-filters">
  <div class="commission-filter-grid">
   <label>${history?'Nombre/Folio':'Buscar'}<input type="search" name="query" value="${esc(filters.query)}"></label>
   <label>Desde<input type="date" name="from" value="${esc(filters.from)}" ${dateDisabled} required></label>
   <label>Hasta<input type="date" name="to" value="${esc(filters.to)}" ${dateDisabled} required></label>
   <div class="commission-actions"><button type="submit" class="button primary">Buscar</button><button type="reset" class="button secondary">Limpiar</button></div>
  </div>
  <div class="commission-filter-options">
   <label>${history?'Grupo':filters.arrears?'Grupo anterior':'Grupo actual'}<select name="group" ${!history&&!filters.arrears?'disabled':''}>${commissionOptions(filters,history,group)}</select></label>
   ${history?'':`<label class="commission-check"><input type="checkbox" name="allDates" ${filters.allDates?'checked':''}> Todas las fechas</label>
    <strong class="commission-paying-cut">CORTE QUE PAGA: ${group?`${esc(group.name)} [#${group.id}]`:'Sin grupo activo'}</strong>
    <label class="commission-check commission-arrears"><input type="checkbox" name="arrears" ${filters.arrears?'checked':''}> Trabajar con comisiones atrasadas</label>
    <p class="muted commission-mode">${filters.arrears?'Modo atrasadas. El pago se registra como comisión atrasada en el corte actual.':'Modo normal. Se muestran las comisiones del grupo actual.'}</p>`}
  </div>
  <p id="commission-filter-error" role="alert" hidden></p>
 </form></section>`;
}

function commissionTable(headers,rows){
 return `<div class="table-scroll"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead>
  <tbody>${rows.join('')}</tbody></table></div>${rows.length?'':'<p class="empty">No hay comisiones con estos filtros.</p>'}`;
}

function paidCommissionsView(){
 const filters=commissionFilters.history;
 const rows=visibleCommissions(filters,true,null);
 const headers=['Grupo','Folio','Origen','Cliente','Concepto','Comisión','%','Fecha Pago','Generada'];
 const table=commissionTable(headers,rows.map(c=>`<tr><td>${c.group} - ${esc(c.groupName)}</td><td>${esc(c.folio)}</td>
  <td>${esc(c.origin)}</td><td>${esc(c.name)}</td><td>${esc(c.tipo)}</td><td class="money">${mxn(c.amount)}</td>
  <td>${esc(c.percent??'')}</td><td>${esc(reportMoment(c.paidAt))}</td><td>${esc(commissionDisplayDate(c.date))}</td></tr>`));
 const total=rows.reduce((sum,row)=>sum+AmorRules.centavos(row.amount),0)/100;
 return head('Comisiones pagadas','',`<button class="button secondary" data-commission-action="close-history">Cerrar</button>`)
  +commissionFilterForm(filters,true)+`<section class="panel">${table}<div class="panel-foot summary-strip">
  ${summaryTotal('Total pagado mostrado',total,true)}<span>Registros: ${rows.length}</span></div></section>`;
}

function fullCommissionsView(){
 const group=workGroup();
 if(!commissionFilters.pending||commissionViewGroup!==group?.id){
  resetCommissionView();
  commissionViewGroup=group?.id;
 }
 if(commissionHistory)return paidCommissionsView();
 const filters=commissionFilters.pending;
 const rows=group?visibleCommissions(filters,false,group.id):[];
 const selectedTotal=rows.reduce((sum,c)=>sum+(c.selected?AmorRules.centavos(commissionDisplayAmount(c)):0),0);
 const total=rows.reduce((sum,c)=>sum+AmorRules.centavos(commissionDisplayAmount(c)),0);
 const disabled=!group||commissionSaving||!liveMode();
 const table=commissionTable(['Pagar','20%','Grupo origen','Folio','Cliente','Concepto','Comisión','Fec. Generación'],
  rows.map(c=>`<tr class="${filters.arrears?'commission-prior-row':''}">
   <td><input type="checkbox" data-commission-check="${esc(c.id)}" aria-label="Seleccionar folio ${esc(c.folio)} para pago" ${c.selected?'checked':''} ${disabled?'disabled':''}></td>
   <td><input type="checkbox" data-commission-rate="${esc(c.id)}" aria-label="Comisión al 20% del folio ${esc(c.folio)}" ${commissionAllows20(c)&&(commissionRateChanges.get(c.id)??c.percent===20)?'checked':''} ${disabled||!commissionAllows20(c)?'disabled':''}></td>
   <td>${esc(c.groupName)}</td><td>${esc(c.folio)}</td><td>${esc(c.name)}</td><td>${esc(c.tipo)}</td>
   <td class="money">${mxn(commissionDisplayAmount(c))}</td><td>${esc(commissionDisplayDate(c.date))}</td></tr>`));
 const actions=`<button class="button secondary" data-commission-action="history">Ver pagadas</button>
  <a class="button secondary" href="#comisiones-pagadas">Reporte por fecha de pago</a>`;
 return head('Gestión de Comisiones','',actions)+commissionFilterForm(filters,false,group)
  +(!group?operatorWorkspace()?workPrompt:`<p class="empty"><a class="text-link" href="#grupos">Seleccionar grupo de trabajo</a></p>`:'')
  +`<section class="panel"><div class="panel-head commission-table-head"><h2>Marque las comisiones que desea pagar</h2>
   <div class="commission-actions"><button class="button secondary" data-commission-action="check" ${disabled||!rows.some(c=>!c.selected)?'disabled':''}>Marcar todos</button>
   <button class="button secondary" data-commission-action="uncheck" ${disabled||!rows.some(c=>c.selected)?'disabled':''}>Desmarcar todos</button></div></div>
   ${table}<div class="panel-foot summary-strip">${summaryTotal('Total a Pagar',selectedTotal/100,true)}
   ${summaryTotal('Total No Seleccionado',(total-selectedTotal)/100)}${summaryTotal('Total General',total/100)}
   <button class="button primary" data-commission-action="pay" ${disabled||!rows.some(c=>c.selected)?'disabled':''}>Guardar</button></div></section>`;
}

function applyCommissionFilters(form){
 const filters=commissionHistory?commissionFilters.history:commissionFilters.pending;
 const fields=form.elements;
 const allDates=!commissionHistory&&fields.allDates.checked;
 const from=fields.from.value,to=fields.to.value;
 const error=document.getElementById('commission-filter-error');
 if(!allDates&&(!from||!to||from>to)){
  fields.from.disabled=allDates;
  fields.to.disabled=allDates;
  error.textContent='La fecha inicial debe ser anterior o igual a la fecha final.';
  error.hidden=false;
  return;
 }
 const arrears=!commissionHistory&&fields.arrears.checked;
 const group=!commissionHistory&&arrears!==filters.arrears?'':fields.group.value;
 Object.assign(filters,{query:fields.query.value,from,to,group,allDates,arrears});
 render();
}

async function changeCommissions(action,group,rows,selected){
 if(commissionSaving||!group||!rows.length)return;
 commissionSaving=true;
 render();
 try{
  const payload=action==='commission.batch_select'
   ?{ids:rows.map(c=>c.id),selected}
   :{rows:rows.map(c=>({id:c.id,amount:commissionDisplayAmount(c),adjust20:commissionRateChanges.get(c.id)??null}))};
  const result=await window.AmorRemote.command(action,{group:group.id,arrears:commissionFilters.pending.arrears,...payload});
  if(action==='commission.batch_pay'){
   rows.forEach(c=>commissionRateChanges.delete(c.id));
   toast(`Comisiones pagadas. Total ${mxn(result.total)}.`);
  }
 }catch(error){toast(error.message);}
 finally{commissionSaving=false;render();}
}

document.addEventListener('submit',event=>{
 if(event.target.id!=='commission-filters')return;
 event.preventDefault();
 applyCommissionFilters(event.target);
});
document.addEventListener('reset',event=>{
 if(event.target.id!=='commission-filters')return;
 event.preventDefault();
 const filters=commissionHistory?commissionFilters.history:commissionFilters.pending;
 Object.assign(filters,{query:'',allDates:!commissionHistory,...commissionDateLimits(commissionHistory)});
 if(commissionHistory)filters.group='';
 render();
});
document.addEventListener('change',event=>{
 const target=event.target;
 if(target.form?.id==='commission-filters'&&['group','allDates','arrears'].includes(target.name)){
  applyCommissionFilters(target.form);
 }
 if(target.dataset?.commissionCheck){
  const group=workGroup(),rows=visibleCommissions(commissionFilters.pending,false,group?.id);
  void changeCommissions('commission.batch_select',group,rows.filter(c=>c.id===target.dataset.commissionCheck),target.checked);
 }
 if(target.dataset?.commissionRate){
  commissionRateChanges.set(target.dataset.commissionRate,target.checked);
  render();
 }
});
document.addEventListener('click',event=>{
 const action=event.target.closest('[data-commission-action]')?.dataset.commissionAction;
 if(!action)return;
 if(action==='history'){
  commissionFilters.history={query:'',group:'',...commissionDateLimits(true)};
  commissionHistory=true;
  render();
  return;
 }
 if(action==='close-history'){
  commissionHistory=false;
  render();
  return;
 }
 const group=workGroup();
 if(!group)return;
 const rows=visibleCommissions(commissionFilters.pending,false,group.id);
 if(action==='pay'){
  const selected=rows.filter(c=>c.selected);
  const total=selected.reduce((sum,c)=>sum+AmorRules.centavos(commissionDisplayAmount(c)),0)/100;
  if(selected.length&&confirm(`Se pagarán ${selected.length} comisiones en el corte ${group.name}.\n\nTotal a pagar: ${mxn(total)}.\n\n¿Deseas continuar?`)){
   void changeCommissions('commission.batch_pay',group,selected);
  }
 }else{
  const selected=action==='check';
  void changeCommissions('commission.batch_select',group,rows.filter(c=>c.selected!==selected),selected);
 }
});
