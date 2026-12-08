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
function syncCatalogs(){sales=ledger.sales;routeNames.splice(0,routeNames.length,...ledger.groups.map(g=>g.name));}
function commitCommand(type,data,id=crypto.randomUUID()){
 const next=AmorWorkflow.apply(ledger,{id,type,data});saveLedger(next);syncCatalogs();render();return next;
}
const groupChoices=(selected)=>ledger.groups.map(g=>`<option value="${g.id}" ${Number(selected)===g.id?'selected':''}>${esc(g.name)}${g.open?'':' · CERRADO'}</option>`).join('');
function field(name,label,type='text',value='',extra=''){return `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra} required></label>`;}
function groupSelect(selected){return `<label>Grupo / corte<select name="group" required>${groupChoices(selected)}</select></label>`;}
function formBox(type,title,fields,submit='Guardar'){return `<section class="panel report-card"><h2>${title}</h2><form data-command="${type}"><div class="form-grid">${fields}</div><p class="management-error" role="alert"></p><div class="dialog-actions"><button class="button primary">${submit}</button></div></form></section>`;}
function groupsView(){
 return head('Grupos y asesores','Organiza cada corte, su asesor y su estado.')+`<div class="report-grid">${formBox('advisor.create','Nuevo asesor',field('name','Nombre'))}${formBox('group.create','Nuevo grupo',field('name','Nombre del grupo')+`<label>Asesor<select name="advisor">${ledger.advisors.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label><label>Comisión especial<select name="special"><option value="false">No</option><option value="true">Sí</option></select></label>`)}</div><section class="panel"><div class="panel-head"><h2>Cortes registrados</h2><span>${ledger.groups.length} grupos</span></div><div class="table-scroll"><table><thead><tr><th>GRUPO</th><th>ASESOR</th><th>ESTADO</th><th>RENOMBRAR</th><th>CONSULTAR</th></tr></thead><tbody>${ledger.groups.map(g=>`<tr><td>${esc(g.name)}</td><td>${esc(ledger.advisors.find(a=>a.id===g.advisor)?.name||'')}</td><td><span class="pill ${g.open?'green':'gray'}">${g.open?'Abierto':'Cerrado'}</span></td><td>${g.open?`<form data-command="group.rename" class="inline-form"><input type="hidden" name="group" value="${g.id}"><input name="name" aria-label="Nuevo nombre de ${esc(g.name)}" required maxlength="100"><button class="button secondary">Guardar</button><p class="management-error" role="alert"></p></form>`:'Bloqueado'}</td><td><button class="table-action" data-cut="${g.id}">Ver corte ↗</button></td></tr>`).join('')}</tbody></table></div></section>`;
}
function salesEntryView(){return head('Registrar venta','El folio y la fecha identifican cada venta, como en el programa original.')+formBox('sale.create','Nueva venta',groupSelect()+field('date','Fecha','date',new Date().toLocaleDateString('en-CA',{timeZone:'America/Mexico_City'}))+field('folio','Folio')+field('name','Nombre del cliente')+field('amount','Importe de venta','number','', 'min="0.01" step="0.01"'));}
const differenceTypes=['PXC','Garantía','Contado','Cartón','REGALO X VTA ESP','REGALO AUTORIZADO','CANCELACION N. CREDITO','DEVOLUCION N. CREDITO','Bono Invitada','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar','Bono de Casa','Bono en Efectivo'];
let auxiliaryTab='differences';
function auxiliaryView(){
 const tabs={differences:'Diferencias',recoveries:'Recuperaciones',enrollments:'Inscripciones',overdue:'Comisiones atrasadas'};
 const common=groupSelect()+field('name','Cliente');
 let form='';
 if(auxiliaryTab==='differences')form=formBox('difference.create','Registrar diferencia',common+field('folio','Folio')+`<label>Concepto<select name="tipo">${differenceTypes.map(t=>`<option>${esc(t)}</option>`).join('')}</select></label>`+field('amount','Monto otorgado','number',0,'min="0" step="0.01"')+field('paid','Pago recibido','number',0,'min="0" step="0.01"'));
 if(auxiliaryTab==='recoveries')form=formBox('recovery.create','Registrar recuperación',common+field('folio','Folio')+field('amount','Abono recuperado','number','','min="0.01" step="0.01"')+field('month','Mes de origen')+field('originGroup','Grupo de origen')+'<label>Modalidad<select name="tipo"><option>Consigna</option><option>Especial</option></select></label>');
 if(auxiliaryTab==='enrollments')form=formBox('enrollment.create','Registrar inscripción',common+field('amount','Costo de inscripción','number',100,'min="1" step="0.01"'));
 if(auxiliaryTab==='overdue')form=formBox('overdue.create','Registrar comisión atrasada',common+field('folio','Folio')+field('month','Mes de comisión')+field('amount','Comisión por pagar','number','','min="1" step="0.01"'));
 const list=ledger[auxiliaryTab];
 return head('Operaciones del corte','Cada movimiento queda asociado a su grupo y conserva su efecto financiero.')+`<div class="page-actions module-tabs">${Object.entries(tabs).map(([key,title])=>`<button class="button ${key===auxiliaryTab?'primary':'secondary'}" data-aux-tab="${key}">${title}</button>`).join('')}</div>`+form+`<section class="panel"><div class="panel-head"><h2>${tabs[auxiliaryTab]} registradas</h2><span>${list.length} registros</span></div><div class="table-scroll"><table><thead><tr><th>GRUPO</th><th>CLIENTE</th><th>FOLIO / CONCEPTO</th><th>IMPORTE</th><th>DETALLE</th></tr></thead><tbody>${[...list].reverse().map(x=>`<tr><td>${esc(ledger.groups.find(g=>g.id===x.group)?.name||'')}</td><td>${esc(x.name)}</td><td>${esc(x.folio||'—')} · ${esc(x.tipo||'')}</td><td>${mxn(x.amount)}</td><td>${auxiliaryTab==='differences'?`Pago ${mxn(x.paid)} · Diferencia ${mxn(x.difference)}`:auxiliaryTab==='overdue'?x.paid?`Pagada · ${esc(x.paidAt)}`:`<button class="table-action" data-overdue-pay="${esc(x.id)}">Marcar pagada</button>`:esc([x.month,x.originGroup].filter(Boolean).join(' · '))}</td></tr>`).join('')}</tbody></table></div>${list.length?'':'<p class="empty">Aún no hay movimientos registrados.</p>'}</section>`;
}
let cutGroup=1;
function cutView(){
 const g=ledger.groups.find(g=>g.id===cutGroup)||ledger.groups[0];cutGroup=g.id;
 const close=ledger.closings.find(c=>c.group===g.id),r=close?.report||AmorWorkflow.summary(ledger,g.id);
 const label={cobros:'Cobros',differences:'Diferencias',commissions:'Comisiones pagadas',overdue:'Comisiones atrasadas',recoveries:'Recuperaciones',enrollments:'Inscripciones',total:'Importe del corte'};
 let html=head('Arqueo y cierres','El importe se calcula desde los movimientos del grupo; los gastos se restan antes de conciliar.')+`<section class="panel report-card"><label>Grupo / corte<select id="cut-group">${groupChoices(g.id)}</select></label><dl class="calculation">${Object.entries(label).map(([k,name])=>`<div><dt>${name}</dt><dd>${mxn(r[k])}</dd></div>`).join('')}</dl><button class="button secondary" data-export-cut="${g.id}">↓ Exportar corte</button></section>`;
 if(close){html+=`<section class="panel report-card"><h2>Corte cerrado</h2><p>${esc(new Date(close.date).toLocaleString('es-MX'))}</p><dl class="calculation">${[['Efectivo',close.cash],['Depósitos',close.deposit],['Gastos',close.totalGastos],['Por entregar',close.esperado],['Total entregado',close.totalEntregado],['Diferencia',close.difference]].map(([k,v])=>`<div><dt>${k}</dt><dd>${mxn(v)}</dd></div>`).join('')}</dl><p class="muted">Los movimientos de este grupo están bloqueados.</p><ul>${close.expenses.map(e=>`<li>${esc(e.concept)}: ${mxn(e.monto)}</li>`).join('')}</ul></section>`;}
 else html+=formBox('group.close','Cerrar corte',`<input type="hidden" name="group" value="${g.id}">`+field('cash','Efectivo entregado','number',0,'min="0" step="0.01"')+field('deposit','Depósitos entregados','number',0,'min="0" step="0.01"')+'<div class="expense-list"><h3>Gastos</h3><div id="expense-rows"></div><button type="button" class="button secondary" data-add-expense>＋ Agregar gasto</button></div>','Guardar arqueo y cerrar corte');
 return html;
}
function fullCommissionsView(){return head('Comisiones','Selecciona y registra el pago; las comisiones pagadas se descuentan del corte.')+`<section class="panel"><div class="table-scroll"><table><thead><tr><th>GRUPO</th><th>CLIENTE</th><th>ORIGEN</th><th>COMISIÓN</th><th>ESTADO / ACCIÓN</th></tr></thead><tbody>${ledger.commissions.map(c=>{const sale=sales.find(s=>s.id===c.sale);return `<tr><td>${esc(ledger.groups.find(g=>g.id===c.group)?.name||'')}</td><td>${esc(c.name||sale?.name||'')}</td><td>${esc(c.tipo)} · ${esc(c.folio||sale?.folio||'')}</td><td>${mxn(c.amount)}</td><td>${c.paid?'Pagada · '+esc(new Date(c.paidAt).toLocaleDateString('es-MX')):`<button class="table-action" data-commission-select="${esc(c.id)}">${c.selected?'Seleccionada ✓':'Seleccionar'}</button> <button class="table-action" data-commission-pay="${esc(c.id)}">Registrar pago</button>`}</td></tr>`;}).join('')}</tbody></table></div>${ledger.commissions.length?'':'<p class="empty">No hay comisiones generadas.</p>'}</section>`;}
document.addEventListener('submit',event=>{
 const form=event.target;if(!form.dataset?.command)return;event.preventDefault();
 try{
  const data=Object.fromEntries(new FormData(form));if('special' in data)data.special=data.special==='true';
  if(form.dataset.command==='group.close'){
   data.expenses=[...form.querySelectorAll('[data-expense-row]')].map(row=>({concept:row.querySelector('[name="expenseConcept"]').value,monto:row.querySelector('[name="expenseAmount"]').value}));
   if(!confirm('¿Guardar el arqueo y cerrar este corte? Los movimientos del grupo quedarán bloqueados.'))return;
  }
  form.dataset.commandId??=crypto.randomUUID();commitCommand(form.dataset.command,data,form.dataset.commandId);toast('Operación guardada en este navegador.');
 }catch(e){form.querySelector('.management-error').textContent=e.message;}
});
document.addEventListener('change',event=>{if(event.target.id==='cut-group'){cutGroup=Number(event.target.value);render();}});
document.addEventListener('click',event=>{
 const target=event.target.closest('button');if(!target)return;
 try{
  if(target.dataset.auxTab){auxiliaryTab=target.dataset.auxTab;render();}
  if(target.dataset.cut){cutGroup=Number(target.dataset.cut);if(location.hash==='#arqueos'){page='arqueos';render();}else location.hash='arqueos';}
  if(target.hasAttribute('data-add-expense'))document.getElementById('expense-rows').insertAdjacentHTML('beforeend',`<div data-expense-row class="expense-row"><input name="expenseConcept" placeholder="Concepto" aria-label="Concepto del gasto" required><input name="expenseAmount" type="number" min="0.01" step="0.01" placeholder="0.00" aria-label="Importe del gasto" required><button type="button" class="button secondary" data-remove-expense>Quitar</button></div>`);
  if(target.hasAttribute('data-remove-expense'))target.closest('[data-expense-row]').remove();
  if(target.dataset.commissionSelect)commitCommand('commission.select',{id:target.dataset.commissionSelect});
  if(target.dataset.commissionPay&&confirm('¿Registrar el pago de esta comisión?'))commitCommand('commission.pay',{id:target.dataset.commissionPay});
  if(target.dataset.overduePay&&confirm('¿Marcar la comisión atrasada como pagada?'))commitCommand('overdue.pay',{id:target.dataset.overduePay});
  if(target.dataset.exportCut){const id=Number(target.dataset.exportCut),r=ledger.closings.find(c=>c.group===id)?.report||AmorWorkflow.summary(ledger,id);csv('AMOR_corte_'+id+'.csv',[['Concepto','Importe'],...Object.entries(r)]);}
 }catch(e){toast(e.message);}
});

function auditView(){return head('Historial de operaciones','Acciones de esta demostración local; la auditoría por usuario se completará con el inicio de sesión.')+`<section class="panel"><div class="table-scroll"><table><thead><tr><th>FECHA</th><th>ACCIÓN</th><th>GRUPO</th></tr></thead><tbody>${[...ledger.audit].reverse().map(a=>`<tr><td>${esc(new Date(a.date).toLocaleString('es-MX'))}</td><td>${esc(a.action)}</td><td>${esc(ledger.groups.find(g=>g.id===a.group)?.name||'General')}</td></tr>`).join('')}</tbody></table></div>${ledger.audit.length?'':'<p class="empty">Aún no hay acciones registradas.</p>'}</section>`;}
