'use strict';
const ledgerKey='amor-operaciones-v2';
let ledger={version:2,revision:0,operations:[],payments:[],commissions:[]},ledgerRaw=null,ledgerError='';
try{
  ledgerRaw=localStorage.getItem(ledgerKey);
  if(ledgerRaw){
    const parsed=JSON.parse(ledgerRaw);
    if(parsed.version!==2||!Number.isInteger(parsed.revision)||!['operations','payments','commissions'].every(k=>Array.isArray(parsed[k])))throw new Error('Formato local inválido');
    for(const o of parsed.operations){if(!Number.isInteger(o.sale)||!AmorRules.tipos.includes(o.tipo)||!['monto','saldo','pagoCliente','comisionPromotora'].every(k=>Number.isFinite(o[k])&&o[k]>=0))throw new Error('Operación local inválida');}
    for(const p of parsed.payments){if(!Number.isInteger(p.sale)||!Number.isFinite(p.amount)||p.amount<=0||typeof p.date!=='string')throw new Error('Abono local inválido');}
    ledger=parsed;
  }
}catch{ledgerError='No se pudo leer el registro local. No se sobrescribirán los datos; revisa el almacenamiento del navegador.';}
function saveLedger(next){
  if(ledgerError)throw new Error(ledgerError);
  if(localStorage.getItem(ledgerKey)!==ledgerRaw)throw new Error('Los datos cambiaron en otra pestaña. Recarga la página antes de guardar.');
  next={...next,version:2,revision:ledger.revision+1};
  const raw=JSON.stringify(next);localStorage.setItem(ledgerKey,raw);ledger=next;ledgerRaw=raw;
  payments=ledger.payments;
}
const operationFor=s=>ledger.operations.find(o=>o.sale===s.id);
function operationDialog(){
  if(document.getElementById('operation-dialog'))return;
  document.body.insertAdjacentHTML('beforeend',`<dialog id="operation-dialog" class="operation-dialog"><form id="operation-form"><div class="dialog-head"><div><p class="eyebrow">COBRANZA Y DEVOLUCIONES</p><h2>Registrar cobro</h2></div><button type="button" class="icon-button" data-close-operation aria-label="Cerrar">✕</button></div><p class="muted">Prueba local · Reglas del programa de escritorio.</p><label>Venta<select id="op-sale" required></select></label><div class="form-grid"><label>Modalidad<select id="op-type">${AmorRules.tipos.map(t=>`<option>${esc(t)}</option>`).join('')}</select></label><label>Nota de crédito<input id="op-note" type="number" min="0" step="0.01" value="0" required></label></div><div class="form-grid"><label id="op-applied-label">Monto aplicado<input id="op-applied" type="number" min="0" step="0.01" value="0" required></label><label id="op-exchange-label">Pase por cambio<input id="op-exchange" type="number" min="0" step="0.01" value="0" required></label></div><div id="op-mixed" class="form-grid"><label>Total Consigna<input id="op-consigna" type="number" min="0" step="0.01" value="0" required></label><label>Total Especial<input id="op-special" type="number" min="0" step="0.01" value="0" required></label></div><div class="form-grid"><label id="op-payment-label">Abono de hoy<input id="op-payment" type="number" min="0" step="0.01" placeholder="Sugerir liquidación inicial"></label><label>Forma de pago<select id="op-method"><option>Efectivo</option><option>Transferencia</option><option>Tarjeta</option></select></label></div><label>Observaciones<textarea id="op-notes" maxlength="300"></textarea></label><div id="op-result" aria-live="polite"></div><p id="op-error" role="alert"></p><div class="dialog-actions"><button type="button" class="button secondary" data-close-operation>Cancelar</button><button type="submit" class="button primary" id="op-save">Guardar cobro local</button></div></form></dialog>`);
  document.getElementById('operation-form').addEventListener('input',previewOperation);
  document.getElementById('op-sale').addEventListener('change',loadOperation);
  document.getElementById('op-type').addEventListener('change',previewOperation);
  document.querySelectorAll('[data-close-operation]').forEach(b=>b.addEventListener('click',()=>document.getElementById('operation-dialog').close()));
  document.getElementById('operation-form').addEventListener('submit',submitOperation);
}
let activeSale,activeOperation;
function openOperation(id){
  operationDialog();
  const selected=sales.find(s=>s.id===Number(id))||sales.find(s=>!operationFor(s)||balance(s)>0)||sales[0];
  document.getElementById('operation-form').reset();
  document.getElementById('op-sale').innerHTML=sales.map(s=>`<option value="${s.id}" ${s===selected?'selected':''}>${esc(s.name)} · ${esc(s.folio)} · ${mxn(s.amount)}</option>`).join('');
  loadOperation();document.getElementById('operation-dialog').showModal();
}
function loadOperation(){
  activeSale=sales.find(s=>s.id===Number(document.getElementById('op-sale').value));activeOperation=operationFor(activeSale);
  const prior=activeOperation;
  document.getElementById('op-type').value=prior?.tipo||'Consigna';
  document.getElementById('op-type').disabled=!!prior;
  document.getElementById('op-note').value=prior?.nota||0;
  document.getElementById('op-applied').value=prior?.montoBase??activeSale.amount;
  document.getElementById('op-exchange').value=prior?.pase||0;
  document.getElementById('op-consigna').value=prior?.input?.consigna||0;
  document.getElementById('op-special').value=prior?.input?.especial||0;
  document.getElementById('op-payment').value='';document.getElementById('op-notes').value='';
  for(const id of ['op-note','op-applied','op-exchange','op-consigna','op-special'])document.getElementById(id).readOnly=!!prior;
  previewOperation();
}
function operationInput(){
  const val=id=>document.getElementById(id).value;
  return {monto:activeSale.amount,tipo:val('op-type'),nota:val('op-note'),aplicado:val('op-applied'),pase:val('op-exchange'),consigna:val('op-consigna'),especial:val('op-special'),pago:val('op-payment'),acumulado:activeOperation?.pagoCliente||0,existe:!!activeOperation,netoAjustado:activeOperation?.montoNeto};
}
function previewOperation(){
  const input=operationInput(),t=input.tipo;
  document.getElementById('op-applied-label').hidden=!['Especial','Contado','Garantía','PXC','Bono'].includes(t);
  document.getElementById('op-exchange-label').hidden=t!=='Consigna/PXC';
  document.getElementById('op-mixed').hidden=t!=='Especial/Consigna';
  document.getElementById('op-payment-label').hidden=!AmorRules.conAbonos.includes(t)||t==='Especial/Consigna';
  document.getElementById('op-note').disabled=['Garantía','PXC','Bono'].includes(t);
  const error=document.getElementById('op-error'),save=document.getElementById('op-save');
  try{
    if(ledgerError)throw new Error(ledgerError);
    const r=AmorRules.validarRegistro(input);
    document.getElementById('op-result').innerHTML=`<dl class="calculation">${[['Monto neto',mxn(r.montoNeto)],['Ganancia vendedora ('+r.porcentajeGanancia+'%)',mxn(r.gananciaVendedora)],['Ajuste',mxn(r.ajuste)],['Pago anterior',mxn(input.acumulado)],[r.manejaAbonos?'Abono de hoy':'Importe informado',mxn(r.manejaAbonos?r.abonoActual:r.pagoCliente)],['Pago acumulado',mxn(r.pagoCliente)],['Saldo al guardar',mxn(r.saldo)],['Comisión promotora',mxn(r.comisionPromotora)]].map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl><p class="muted">${r.informativo?'Concepto informativo: no genera comisión.':r.comisionElegible?'La comisión se registrará como pendiente.':'La comisión no se habilita todavía.'}</p>${r.autoAjuste?'<p class="notice">Se aplicó el autoajuste al mínimo capturado, como en el programa original.</p>':''}${activeOperation?'<p class="muted">La modalidad y su base están fijadas. Las correcciones administrativas se implementarán por separado.</p>':''}`;
    error.textContent='';save.disabled=false;
  }catch(e){error.textContent=e.message;document.getElementById('op-result').innerHTML='';save.disabled=true;}
}
function submitOperation(event){
  event.preventDefault();
  try{
    AmorWorkflow.openGroup(ledger,activeOperation?.group??activeSale.route+1);
    if(operationFor(activeSale)!==activeOperation)throw new Error('El cobro ya cambió. Cierra y vuelve a abrir la captura.');
    const input=operationInput(),r=AmorRules.validarRegistro(input),date=new Date().toISOString();
    if(activeOperation&&(!r.manejaAbonos||r.abonoActual<=0))throw new Error('Esta operación ya está registrada. Captura un abono positivo cuando exista saldo.');
    if(r.tipo==='Regalo'){document.getElementById('operation-dialog').close();toast('Regalo confirmado: sin registro financiero, comisión ni efecto en el corte.');return;}
    const existingCommission=ledger.commissions.find(c=>c.sale===activeSale.id);
    const operation={...r,group:activeOperation?.group??activeSale.route+1,sale:activeSale.id,input,date,notes:document.getElementById('op-notes').value.trim()};
    const next={...ledger,operations:[...ledger.operations.filter(o=>o.sale!==activeSale.id),operation],payments:[...ledger.payments],commissions:[...ledger.commissions]};
    const movement=r.manejaAbonos?r.abonoActual:0;
    if(movement>0)next.payments.push({id:crypto.randomUUID(),sale:activeSale.id,group:operation.group,amount:movement,method:document.getElementById('op-method').value,notes:operation.notes,date,tipo:r.tipo});
    if(r.comisionElegible&&!existingCommission)next.commissions.push({id:'sale-'+activeSale.id,group:operation.group,paid:false,sale:activeSale.id,amount:r.comisionPromotora,tipo:r.tipo,date,selected:false});
    else if(r.comisionElegible&&existingCommission&&!existingCommission.paid){next.commissions=next.commissions.map(c=>c.sale===activeSale.id?{...c,amount:r.comisionPromotora}:c);}
    next.audit=[...ledger.audit,{id:crypto.randomUUID(),date,group:operation.group,action:activeOperation?'cobro.abono':'cobro.registro',before:activeOperation||null,after:operation}];
    saveLedger(next);document.getElementById('operation-dialog').close();render();toast('Cobro guardado en este navegador.');
  }catch(e){document.getElementById('op-error').textContent=e.message;}
}
function bonosView(){
  const selected=routeFilter===''?0:Number(routeFilter);
  const docs=ledger.operations.filter(o=>sales.find(s=>s.id===o.sale)?.route===selected).map(o=>{const s=sales.find(s=>s.id===o.sale);return {...o,nombre:s.name,folio:s.folio};});
  const b=AmorRules.bonos(docs);
  return head('Bonos por ruta','Una persona cuenta por su documento elegible de mayor importe, sin sumar sus notas.')+`<section class="panel report-card"><label>Ruta<select id="bonus-route">${routeNames.map((r,i)=>`<option value="${i}" ${selected===i?'selected':''}>${esc(r)}</option>`).join('')}</select></label><dl class="calculation">${[['Personas con mínimo $1,000',b.nivel],['Candidatas con mínimo $1,500',b.personasMinimo1500],['Bono de casa objetivo',mxn(b.bonoCasa)],['Bono en efectivo objetivo',mxn(b.bonoEfectivo)]].map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl><h2>Mejores vendedoras</h2>${b.premios.length?`<div class="table-scroll"><table><thead><tr><th>LUGAR</th><th>VENDEDORA</th><th>DOCUMENTO ELEGIBLE</th><th>PREMIO OBJETIVO</th></tr></thead><tbody>${b.premios.map(p=>`<tr><td>${p.lugar}</td><td>${esc(p.nombre)}</td><td>${mxn(p.monto)}</td><td>${mxn(p.premio)}</td></tr>`).join('')}</tbody></table></div>`:'<p class="empty">Aún no se alcanza el nivel o no hay candidatas elegibles.</p>'}<p class="muted">Objetivos calculados con los cobros locales. El registro del bono en Diferencias y su pago todavía están pendientes.</p></section>`;
}
document.addEventListener('change',event=>{if(event.target.id==='bonus-route'){routeFilter=event.target.value;render();}});
