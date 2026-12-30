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
  if(window.AmorRemote?.live)throw new Error('Los datos de operación no se guardan localmente.');
  if(ledgerError)throw new Error(ledgerError);
  if(localStorage.getItem(ledgerKey)!==ledgerRaw)throw new Error('Los datos cambiaron en otra pestaña. Recarga la página antes de guardar.');
  next={...next,version:2,revision:ledger.revision+1};
  const raw=JSON.stringify(next);localStorage.setItem(ledgerKey,raw);ledger=next;ledgerRaw=raw;
  payments=ledger.payments;
}
let operationIndexSource,operationIndexSize=-1,operationIndex=new Map();
function operationFor(s){
 if(!s)return undefined;
 if(operationIndexSource!==ledger.operations||operationIndexSize!==ledger.operations.length){
  operationIndexSource=ledger.operations;operationIndexSize=ledger.operations.length;
  operationIndex=new Map(ledger.operations.map(o=>[o.sale,o]));
 }
 return operationIndex.get(s.id);
}
function canCorrectOperation(operation){
  if(!operation||!window.AmorRemote?.live)return false;
  const group=ledger.groups.find(g=>g.id===operation.group);
  return !!group?.open&&canWriteInGroup(group.id);
}
function operationDialog(){
  if(document.getElementById('operation-dialog'))return;
  document.body.insertAdjacentHTML('beforeend',`<dialog id="operation-dialog" class="operation-dialog"><form id="operation-form"><div class="dialog-head"><div><p class="eyebrow">COBRANZA Y DEVOLUCIONES</p><h2 id="op-title">Registrar cobro</h2></div><button type="button" class="icon-button" data-close-operation aria-label="Cerrar">✕</button></div><p class="muted" id="op-context"></p><button type="button" class="button secondary" id="op-correct" hidden>Modificar cobro</button><label>Venta<select id="op-sale" required></select></label><label id="op-group-label">Grupo / corte<select id="op-group"></select></label><div class="form-grid"><label>Modalidad<select id="op-type">${AmorRules.tipos.map(t=>`<option>${esc(t)}</option>`).join('')}</select></label><label>Nota de crédito<input id="op-note" type="number" min="0" step="0.01" value="0" required></label></div><div class="form-grid"><label id="op-applied-label">Monto aplicado<input id="op-applied" type="number" min="0" step="0.01" value="0" required></label><label id="op-exchange-label">Pase por cambio<input id="op-exchange" type="number" min="0" step="0.01" value="0" required></label></div><div id="op-mixed" class="form-grid"><label>Total Consigna<input id="op-consigna" type="number" min="0" step="0.01" value="0" required></label><label>Total Especial<input id="op-special" type="number" min="0" step="0.01" value="0" required></label></div><div class="form-grid"><label id="op-payment-label"><span id="op-payment-caption">Abono de hoy</span><input id="op-payment" type="number" min="0" step="0.01" placeholder="Sugerir liquidación inicial" aria-describedby="op-payment-help"><small id="op-payment-help" class="muted" hidden>Escribe 0 si el cliente no hizo ningún pago.</small></label><label>Forma de pago<select id="op-method"><option>Efectivo</option><option>Transferencia</option><option>Tarjeta</option></select></label></div><label id="op-credit-folio-label" hidden>Folio de la nota de crédito<input id="op-credit-folio" maxlength="80" autocomplete="off"></label><label>Observaciones<textarea id="op-notes" maxlength="300"></textarea></label><div id="op-result" aria-live="polite"></div><p id="op-error" role="alert"></p><div class="dialog-actions"><button type="button" class="button secondary" data-close-operation>Cancelar</button><button type="submit" class="button primary" id="op-save">Guardar cobro</button></div></form></dialog>`);
  document.getElementById('operation-form').addEventListener('input',previewOperation);
  document.getElementById('op-sale').addEventListener('change',loadOperation);
  document.getElementById('op-type').addEventListener('change',previewOperation);
  for(const id of ['op-note','op-payment'])document.getElementById(id).addEventListener('change',applyOperationAutoAdjustment);
  document.getElementById('op-correct').addEventListener('click',()=>loadOperation(true));
  const dialog=document.getElementById('operation-dialog');
  document.querySelectorAll('[data-close-operation]').forEach(b=>b.addEventListener('click',()=>{
    if(!dialog.dataset.saving)dialog.close();
  }));
  dialog.addEventListener('cancel',event=>{if(dialog.dataset.saving)event.preventDefault();});
  document.getElementById('operation-form').addEventListener('submit',submitOperation);
}
let activeSale,activeOperation,correctingOperation=false,operationAutoAdjustment;
function openOperation(id,correction=false){
  if(workSales().find(s=>s.id===Number(id))?.cancelledOn){toast('Este folio está cancelado.');return;}
  if(isInformativeSale(workSales().find(s=>s.id===Number(id)))){openInformativeSale(Number(id));return;}
  const list=workSales().filter(s=>!s.cancelledOn&&!isInformativeSale(s));
  if(!list.length){toast('No hay ventas disponibles para registrar cobros.');return;}
  const requested=list.find(s=>s.id===Number(id));
  if(id&&!requested){toast('El folio no está disponible para este asesor.');return;}
  if(correction&&!canCorrectOperation(operationFor(requested))){toast('Selecciona un cobro de tu corte abierto.');return;}
  if(operatorWorkspace()&&!workGroup()&&!operationFor(requested)){openWorkspace();return;}
  operationDialog();
  const selected=requested||list.find(s=>!operationFor(s)||balance(s)>0)||list[0];
  document.getElementById('operation-form').reset();
  document.getElementById('op-sale').innerHTML=list.map(s=>`<option value="${s.id}" ${s===selected?'selected':''}>${esc(s.name)} · ${esc(s.folio)} · ${mxn(s.amount)}</option>`).join('');
  loadOperation(correction);document.getElementById('operation-dialog').showModal();
}
function loadOperation(correction=false){
  operationAutoAdjustment=undefined;
  activeSale=sales.find(s=>s.id===Number(document.getElementById('op-sale').value));activeOperation=operationFor(activeSale);
  const prior=activeOperation;
  const remote=window.AmorRemote?.live;
  const available=ledger.groups.filter(g=>g.advisor===activeSale.advisor&&g.open&&canWriteInGroup(g.id));
  const group=prior?ledger.groups.find(g=>g.id===prior.group):null;
  const canCorrect=canCorrectOperation(prior);
  correctingOperation=correction===true&&canCorrect;
  const options=group?[group]:available;
  document.getElementById('op-group-label').hidden=!remote;
  const groupInput=document.getElementById('op-group');
  groupInput.innerHTML=options.map(g=>`<option value="${g.id}" ${g.id===activeGroupId?'selected':''}>${esc(g.name)}</option>`).join('');
  groupInput.disabled=!!prior||operatorWorkspace();
  document.getElementById('op-correct').hidden=!canCorrect||correctingOperation;
  document.getElementById('op-title').textContent=correctingOperation?'Modificar cobro':prior?'Ver cobro':'Registrar cobro';
  document.getElementById('op-payment-caption').textContent=correctingOperation?'Total pagado corregido':'Abono de hoy';
  document.getElementById('op-payment-help').hidden=!correctingOperation;
  document.getElementById('op-payment').placeholder=correctingOperation?'Importe realmente pagado':prior?'Importe del nuevo abono':'Sugerir liquidación inicial';
  document.getElementById('op-payment').disabled=!!prior&&prior.saldo===0&&!correctingOperation;
  document.getElementById('op-context').textContent=correctingOperation?'La corrección conserva el grupo original y registra la diferencia en el historial.':remote?'':'Vista de prueba · Guardado local.';
  document.getElementById('op-context').hidden=!!remote&&!correctingOperation;
  document.getElementById('op-save').textContent=correctingOperation?'Guardar corrección':remote?'Guardar cobro':'Guardar cobro de prueba';
  document.getElementById('op-type').value=prior?.tipo||'Consigna';
  document.getElementById('op-type').disabled=!!prior&&!correctingOperation;
  document.getElementById('op-note').value=prior?.nota||0;
  document.getElementById('op-credit-folio').value=prior?.tipo==='Consigna'?prior.creditNoteFolio||'':'';
  document.getElementById('op-applied').value=prior?.montoBase??activeSale.amount;
  document.getElementById('op-exchange').value=prior?.pase||0;
  document.getElementById('op-consigna').value=prior?.input?.consigna||0;
  document.getElementById('op-special').value=prior?.input?.especial||0;
  document.getElementById('op-payment').value=correctingOperation?String(prior.pagoCliente):'';
  document.getElementById('op-notes').value=correctingOperation?prior.notes:'';
  for(const id of ['op-note','op-applied','op-exchange','op-consigna','op-special'])document.getElementById(id).readOnly=!!prior&&!correctingOperation;
  previewOperation();
}
function operationInput(){
  const val=id=>document.getElementById(id).value;
  const type=val('op-type'),payment=val('op-payment'),a=operationAutoAdjustment;
  let note=val('op-note');
  const keep=!!a&&a.sale===activeSale&&a.operation===activeOperation&&a.correction===correctingOperation&&a.type===type&&a.adjustedNote===note&&a.adjustedPayment===payment;
  if(!keep){
    if(a&&a.sale===activeSale&&a.operation===activeOperation&&activeOperation&&!correctingOperation){
      note=String(activeOperation.nota);document.getElementById('op-note').value=note;
    }
    operationAutoAdjustment=undefined;
  }
  return {monto:activeSale.amount,tipo:type,nota:keep?a.note:note,aplicado:val('op-applied'),pase:val('op-exchange'),consigna:val('op-consigna'),especial:val('op-special'),pago:keep?a.payment:payment,acumulado:activeOperation?.pagoCliente||0,existe:!!activeOperation&&!correctingOperation,netoAjustado:correctingOperation?undefined:activeOperation?.montoNeto,saldoGuardado:activeOperation?.saldo,comisionEsperaLiquidacion:activeOperation?.comisionEsperaLiquidacion,correccion:correctingOperation};
}
// Preserve the trigger for the authoritative calculation while displaying the
// adjusted note and actual cash amount, as in the desktop application.
function applyOperationAutoAdjustment(){
  let r;
  const input=operationInput();
  try{r=AmorRules.validarRegistro(input);}catch{return;}
  if(!r.autoAjuste||operationAutoAdjustment)return;
  const note=document.getElementById('op-note'),payment=document.getElementById('op-payment');
  const adjustedNote=String(r.nota),adjustedPayment=String(r.abonoActual);
  operationAutoAdjustment={sale:activeSale,operation:activeOperation,correction:correctingOperation,type:input.tipo,note:input.nota,payment:input.pago,adjustedNote,adjustedPayment};
  note.value=adjustedNote;payment.value=adjustedPayment;
  previewOperation();
}
function needsCreditFolio(result){
  const eligible=result.tipo==='Consigna'&&result.saldo===0;
  return eligible&&(!activeOperation||activeOperation.saldo!==0||activeOperation.tipo!==result.tipo);
}
function readCreditFolio(result){
  if(result.tipo==='Especial')return activeSale.folio;
  if(result.tipo!=='Consigna'||result.saldo!==0)return '';
  const folio=document.getElementById('op-credit-folio').value.trim();
  if(needsCreditFolio(result)&&!folio)throw new Error('Captura el folio de la nota de crédito generada al liquidar.');
  if(folio.length>80)throw new Error('El folio de la nota de crédito admite hasta 80 caracteres.');
  return folio;
}
function previewOperation(){
  const input=operationInput(),t=input.tipo;
  document.getElementById('op-applied-label').hidden=!['Especial','Contado','Garantía','PXC','Bono'].includes(t);
  document.getElementById('op-exchange-label').hidden=t!=='Consigna/PXC';
  document.getElementById('op-mixed').hidden=t!=='Especial/Consigna';
  const acceptsPayment=AmorRules.conAbonos.includes(t)&&t!=='Especial/Consigna';
  document.getElementById('op-payment-label').hidden=!acceptsPayment;
  document.getElementById('op-payment').required=correctingOperation&&acceptsPayment;
  document.getElementById('op-note').disabled=['Garantía','PXC','Bono'].includes(t);
  const error=document.getElementById('op-error'),save=document.getElementById('op-save');
  try{
    if(window.AmorRemote?.live){
      if(!document.getElementById('op-group').value)throw new Error('Selecciona un grupo abierto del asesor.');
      if(activeOperation&&!ledger.groups.find(g=>g.id===activeOperation.group)?.open)throw new Error('El corte está cerrado.');
      if(!canWriteInGroup(document.getElementById('op-group').value))throw new Error('Selecciona este grupo como grupo de trabajo para registrar cobros.');
    }else if(ledgerError)throw new Error(ledgerError);
    const r=AmorRules.validarRegistro(input);
    const required=needsCreditFolio(r);
    const creditField=document.getElementById('op-credit-folio');
    const showCredit=required||(r.tipo==='Consigna'&&r.saldo===0&&(correctingOperation||!!activeOperation?.creditNoteFolio));
    document.getElementById('op-credit-folio-label').hidden=!showCredit;
    creditField.required=required;
    creditField.readOnly=!required&&!correctingOperation;
    const removesCommission=correctingOperation&&r.saldo>0&&ledger.commissions.some(c=>c.sale===activeSale.id&&!c.paid);
    const commissionMessage=removesCommission?'La comisión pendiente se quitará al guardar.'
      :r.informativo?'Concepto informativo: no genera comisión.'
      :r.comisionElegible?(r.saldo===0?'La comisión quedará marcada para pago, sin registrarse como pagada.':'La comisión se registrará como pendiente.'):'La comisión no se habilita todavía.';
    document.getElementById('op-result').innerHTML=`<dl class="calculation">${[...(r.autoAjuste?[['Nota de crédito ajustada',mxn(r.nota),true]]:[]),['Monto neto',mxn(r.montoNeto)],['Ganancia vendedora ('+r.porcentajeGanancia+'%)',mxn(r.gananciaVendedora)],['Ajuste',mxn(r.ajuste)],...(['Consigna','Consigna/PXC','Especial','Especial/Consigna'].includes(r.tipo)?[['Total a cobrar',mxn(r.totalAPagar),true]]:[]),['Pago anterior',mxn(input.acumulado)],[r.manejaAbonos?'Abono de hoy':'Importe informado',mxn(r.manejaAbonos?r.abonoActual:r.pagoCliente)],['Pago acumulado',mxn(r.pagoCliente),true],['Saldo al guardar',mxn(r.tipo==='Regalo'?0:r.saldo),true],['Comisión promotora',mxn(r.comisionPromotora),true]].map(([k,v,top])=>`<div${top?' class="summary-total summary-total-primary"':''}><dt>${k}</dt><dd class="money">${v}</dd></div>`).join('')}</dl><p class="muted">${commissionMessage}</p>${r.autoAjuste?`<p class="notice"><strong>Autoajuste:</strong> nota de crédito ${mxn(Number(input.nota))} → ${mxn(r.nota)}. Venta neta ${mxn(r.montoNeto)}; ${correctingOperation?'pago corregido':'abono real de hoy'} ${mxn(r.abonoActual)}. Se guardará el importe real, no el múltiplo capturado.</p>`:''}${activeOperation&&!correctingOperation&&!r.autoAjuste?'<p class="muted">La modalidad y su base están fijadas. Usa Modificar cobro para corregir los datos.</p>':''}`;
    error.textContent='';save.disabled=!!activeOperation&&activeOperation.saldo===0&&!correctingOperation;
  }catch(e){
    error.textContent=e.message;
    document.getElementById('op-credit-folio-label').hidden=true;
    document.getElementById('op-credit-folio').required=false;
    document.getElementById('op-result').innerHTML=activeOperation
      ?`<dl class="calculation"><div class="summary-total"><dt>Pago registrado</dt><dd class="money">${mxn(activeOperation.pagoCliente)}</dd></div><div class="summary-total summary-total-primary"><dt>Saldo</dt><dd class="money">${mxn(activeOperation.saldo)}</dd></div></dl>`:'';
    save.disabled=true;
  }
}
function submitOperation(event){
  event.preventDefault();
  applyOperationAutoAdjustment();
  if(window.AmorRemote?.live)return submitRemoteOperation();
  try{
    if(sales.find(s=>s.id===activeSale.id)?.cancelledOn)throw new Error('Este folio está cancelado.');
    const group=activeOperation?.group??(activeSale.route==null?activeGroupId:activeSale.route+1);
    AmorWorkflow.openGroup(ledger,group);
    if(operationFor(activeSale)!==activeOperation)throw new Error('El cobro ya cambió. Cierra y vuelve a abrir la captura.');
    const input=operationInput(),r=AmorRules.validarRegistro(input),date=new Date().toISOString();
    const creditNoteFolio=readCreditFolio(r);
    const liquidacionPorRedondeo=r.tipo==='Consigna'&&activeOperation?.saldo>0&&r.pagoCliente>0&&r.saldo===0;
    if(activeOperation&&(!r.manejaAbonos||(r.abonoActual<=0&&!liquidacionPorRedondeo)))throw new Error('Esta operación ya está registrada. Captura un abono positivo cuando exista saldo.');
    if(r.tipo==='Regalo'){document.getElementById('operation-dialog').close();toast('Regalo confirmado: sin registro financiero, comisión ni efecto en el corte.');return;}
    const existingCommission=ledger.commissions.find(c=>c.sale===activeSale.id);
    const operation={...r,creditNoteFolio,group,sale:activeSale.id,input,date,notes:document.getElementById('op-notes').value.trim()};
    const next={...ledger,operations:[...ledger.operations.filter(o=>o.sale!==activeSale.id),operation],payments:[...ledger.payments],commissions:[...ledger.commissions]};
    const movement=r.manejaAbonos?r.abonoActual:0;
    if(movement>0)next.payments.push({id:crypto.randomUUID(),sale:activeSale.id,group:operation.group,amount:movement,method:document.getElementById('op-method').value,notes:operation.notes,date,tipo:r.tipo});
    if(r.comisionElegible&&!existingCommission)next.commissions.push({id:'sale-'+activeSale.id,group:operation.group,paid:false,sale:activeSale.id,amount:r.comisionPromotora,tipo:r.tipo,date,selected:r.saldo===0&&r.pagoCliente>0});
    else if(r.comisionElegible&&existingCommission&&!existingCommission.paid){next.commissions=next.commissions.map(c=>c.sale===activeSale.id?{...c,amount:r.comisionPromotora,selected:c.selected||(r.saldo===0&&r.pagoCliente>0&&activeOperation?.saldo>0)}:c);}
    next.absences=ledger.absences.filter(a=>a.group!==group||a.sale!==activeSale.id);
    next.audit=[...ledger.audit,{id:crypto.randomUUID(),date,group:operation.group,action:activeOperation?'cobro.abono':'cobro.registro',before:activeOperation||null,after:operation}];
    saveLedger(next);document.getElementById('operation-dialog').close();render();
    const selected=next.commissions.some(c=>c.sale===activeSale.id&&c.selected&&!c.paid);
    toast(selected?'Cobro guardado. Comisión marcada para pago.':'Cobro guardado en este navegador.');
  }catch(e){document.getElementById('op-error').textContent=e.message;}
}
function printCollectionTicket(sale,cobro,amount){
  if(!ledger.ticketsEnabled||!cobro||amount<=0||AmorRules.informativos.includes(cobro.tipo))return;
  const group=ledger.groups.find(g=>g.id===cobro.group);
  const advisor=ledger.advisors.find(a=>a.id===group?.advisor);
  const ticket=document.createElement('section');
  ticket.id='ticket-print';
  ticket.innerHTML=`<h1>Joyería Amor de los Dos</h1><h2>Ticket de cobro</h2>
    <dl>${[['Grupo',group?.name],['Folio',sale.folio],['Asesor',advisor?.name],['Cliente',sale.name],
      ['Concepto',cobro.tipo],['Cobro de hoy',mxn(amount)],['Saldo',mxn(cobro.saldo)],
      ['Cajero',document.getElementById('session-name').textContent],...(cashDeskName()?[['Caja',cashDeskName()]]:[])].map(([label,value])=>`
      <div><dt>${label}</dt><dd>${esc(value??'')}</dd></div>`).join('')}</dl>
    <p>${esc(reportMoment(new Date()))}</p>`;
  document.getElementById('ticket-print')?.remove();
  document.body.append(ticket);
  document.body.classList.add('print-ticket');
  try{window.print();}
  finally{document.body.classList.remove('print-ticket');ticket.remove();}
}
async function submitRemoteOperation(){
  const save=document.getElementById('op-save');
  const error=document.getElementById('op-error');
  const dialog=document.getElementById('operation-dialog');
  if(save.disabled||dialog.dataset.saving)return;
  const sale=activeSale,previous=activeOperation,correction=correctingOperation;
  try{
    if(sales.find(s=>s.id===sale.id)?.cancelledOn)throw new Error('Este folio está cancelado.');
    const group=Number(document.getElementById('op-group').value);
    if(!canWriteInGroup(group))throw new Error('Selecciona este grupo como grupo de trabajo para registrar cobros.');
    applyOperationAutoAdjustment();
    const data=operationInput();
    const preview=AmorRules.validarRegistro(data);
    const creditNoteFolio=readCreditFolio(preview);
    const leavesPending=correction&&previous.pagoCliente>0&&preview.pagoCliente===0&&preview.saldo>0;
    const question=leavesPending
      ?`¿Corregir a $0.00 el pago del folio ${sale.folio} y dejarlo pendiente con un saldo de ${mxn(preview.saldo)}?`
      :'¿Guardar la corrección? Un cambio de modalidad o un pago corregido a cero puede sustituir la comisión anterior.';
    if(correction&&!confirm(question))return;
    save.disabled=true;
    dialog.dataset.saving='true';
    const result=await window.AmorRemote.command(correction?'cobro.corregir':'cobro.guardar',{
      group,sale:sale.id,version:previous?.revision??null,
      tipo:data.tipo,nota:data.nota,aplicado:data.aplicado,pase:data.pase,consigna:data.consigna,
      especial:data.especial,pago:data.pago,creditNoteFolio,method:document.getElementById('op-method').value,
      notes:document.getElementById('op-notes').value.trim()
    });
    dialog.close();
    if(result.regalo){toast('Regalo confirmado sin movimiento financiero.');return;}
    const cobro=operationFor(sale);
    const notice=leavesPending&&cobro?.pagoCliente===0&&cobro.saldo>0
      ?`Folio pendiente. Saldo ${mxn(cobro.saldo)}.`
      :correction?'Corrección guardada.':'Cobro guardado.';
    if(!correction)printCollectionTicket(sale,cobro,cobro?.pagoCliente-(previous?.pagoCliente??0));
    const selected=ledger.commissions.some(c=>c.sale===sale.id&&c.selected&&!c.paid);
    toast(selected?notice+' Comisión marcada para pago.':notice);
  }catch(e){error.textContent=e.message;}
  finally{delete dialog.dataset.saving;save.disabled=false;}
}
const bonusTypes=['Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar'];
function bonusExcess(authorized,ticket){
  const allowed=AmorRules.centavos(authorized),total=AmorRules.centavos(ticket);
  if(total<=0)throw new Error('Captura el total del documento de SICAR.');
  return Math.max(0,total-allowed)/100;
}
function previewBonusExcess(form){
  const output=form.querySelector('[data-bonus-excess]');
  if(!output)return;
  const button=form.querySelector('[data-bonus-submit]');
  try{
    const excess=bonusExcess(form.elements.expected.value,form.elements.documentAmount.value);
    output.textContent=mxn(excess);
    button.textContent=excess>0?'Registrar y cobrar '+mxn(excess):button.dataset.bonusSubmit;
    button.disabled=false;
  }catch{
    output.textContent='—';
    button.textContent=button.dataset.bonusSubmit;
    button.disabled=true;
  }
}
function bonusRegistrationMessage(data){
  if(data.bonus==='efectivo')return '¿Registrar el bono completo para este grupo?';
  const excess=bonusExcess(data.expected,data.documentAmount);
  return excess>0
    ?'Bono autorizado: '+mxn(Number(data.expected))+'\nTotal del ticket SICAR: '+mxn(Number(data.documentAmount))+'\nDiferencia a cobrar: '+mxn(excess)+'\n\n¿Confirmas que cobraste la diferencia y deseas registrarla en el corte?'
    :'¿Registrar el bono completo sin diferencia a cobrar?';
}
function bonosView(){
  const selected=routeFilter===''?Math.max(0,ledger.groups.findIndex(g=>g.id===activeGroupId)):Number(routeFilter);
  const group=workGroups().find(g=>g.id===ledger.groups[selected]?.id)||workGroups()[0];
  if(!group)return head('Bonos','Consulta los objetivos por grupo.')+'<p class="empty">Aún no hay grupos disponibles.</p>';
  const documents=ledger.operations.filter(o=>o.group===group.id).map(o=>{
    const sale=sales.find(s=>s.id===o.sale);
    return {...o,nombre:sale?.name,folio:sale?.folio};
  });
  const b=ledger.bonusPlans?.[group.id]||AmorRules.bonos(documents);
  const register=(key,type,amount,name)=>{
    const prior=ledger.differences.find(d=>d.group===group.id&&d.tipo===type);
    if(prior)return `<p>Registrado · ${esc(prior.name)} · ${mxn(prior.amount)} · ${esc(prior.folio)}</p>
      ${key!=='efectivo'?`<div class="summary-total"><span class="total-label">Diferencia cobrada</span><strong class="total-amount money">${mxn(Math.max(0,Number(prior.difference??(prior.paid-prior.amount))||0))}</strong></div>`:''}
      <p class="muted">Objetivo ${mxn(amount)} · Diferencia frente a objetivo ${mxn(amount-prior.amount)}</p>`;
    if(!amount||!group.open||!window.AmorRemote?.live||!canWriteInGroup(group.id))return '';
    const isCash=key==='efectivo';
    return `<form data-command="bonus.register"><input type="hidden" name="group" value="${group.id}">
      <input type="hidden" name="bonus" value="${key}"><input type="hidden" name="expected" value="${amount}">
      <div class="form-grid">${field('name','Nombre de la ganadora','text',name||'',name?'readonly':'maxlength="200"')}
      ${isCash?'':field('folio','Folio del documento SICAR','text','','maxlength="80"')+field('documentAmount','Importe real del ticket SICAR','number',amount,'min="0.01" step="0.01"')}</div>
      ${isCash?'':`<div class="summary-total summary-total-primary"><span class="total-label">Diferencia a cobrar</span><output class="total-amount money" data-bonus-excess aria-live="polite">${mxn(0)}</output></div>
      <p class="muted">Si el ticket excede el bono autorizado, cobra únicamente la diferencia. Se incluirá en este corte.</p>`}
      <p class="management-error" role="alert"></p><div class="dialog-actions">
      <button class="button secondary" type="submit"${isCash?'':` data-bonus-submit="Registrar ${esc(type.toLowerCase())}"`}>Registrar ${esc(type.toLowerCase())}</button></div></form>`;
  };
  return head('Bonos por grupo','Cuenta el documento elegible de mayor importe de cada persona.')
    +`<section class="panel report-card"><label>Grupo<select id="bonus-route">${ledger.groups.map((g,i)=>canViewWorkGroup(g.id)?`<option value="${i}" ${g.id===group.id?'selected':''}>${esc(groupCaption(g))}</option>`:'').join('')}</select></label>
      <dl class="calculation"><div><dt>Personas con mínimo $1,000</dt><dd>${b.nivel}</dd></div>
        <div><dt>Candidatas con mínimo $1,500</dt><dd>${b.personasMinimo1500}</dd></div></dl>
      <h2 class="bonus-total">Bono de Casa <strong class="inline-total money">${mxn(b.bonoCasa)}</strong></h2>${register('casa','Bono de Casa',b.bonoCasa)}
      <h2 class="bonus-total">Bono en Efectivo <strong class="inline-total money">${mxn(b.bonoEfectivo)}</strong></h2>${register('efectivo','Bono en Efectivo',b.bonoEfectivo)}
      <h2>Mejores vendedoras</h2>
      ${b.premios.length?b.premios.map(p=>`<section class="settings-row"><div><h3>${p.lugar}. ${esc(p.nombre)} · ${mxn(p.premio)}</h3>
        <p>Documento elegible ${esc(p.folio)} · ${mxn(p.monto)}</p>
        ${register('premio-'+p.lugar,bonusTypes[p.lugar-1],p.premio,p.nombre)}</div></section>`).join('')
        :'<p class="empty">Aún no se autorizan premios en este grupo.</p>'}
      ${group.open?'':'<p class="muted">El corte está cerrado.</p>'}</section>`;
}
document.addEventListener('input',event=>{
  if(event.target.form?.dataset.command==='bonus.register'&&event.target.name==='documentAmount')previewBonusExcess(event.target.form);
});
document.addEventListener('change',event=>{
  if(event.target.id==='bonus-route'){routeFilter=event.target.value;render();}
});
