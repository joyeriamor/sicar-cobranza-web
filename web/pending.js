'use strict';
// Excel imports and the existing collection calculator for full consignas.
(function(root){
 const norm=v=>String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase().trim().replace(/\s+/g,' ');
 const columns={FECHA:'date',FOLIO:'folio',NOMBRE:'name',CONSIGNA:'consigna',ESPECIAL:'especial',COMISION:'commission',ABONOS:'legacyPayments',SALDO:'balance',RESTRUCTURACION:'restructure',REESTRUCTURACION:'restructure'};
 function dateValue(v, date1904=false){
  const match=/^(\d{1,2})\s+de\s+([a-záéíóú]+)\s+de\s+(\d{4})$/i.exec(String(v??'').trim());
  if(match){
   const months=['ENERO','FEBRERO','MARZO','ABRIL','MAYO','JUNIO','JULIO','AGOSTO','SEPTIEMBRE','OCTUBRE','NOVIEMBRE','DICIEMBRE'];
   const m=months.indexOf(norm(match[2]))+1;
   if(!m)throw new Error('Mes inválido.');
   v=match[3]+'-'+String(m).padStart(2,'0')+'-'+match[1].padStart(2,'0');
  }
  const imp=root.AmorImport||require('./import.js');
  return imp.dateValue(v,date1904);
 }
 function money(v,required=false){
  if(v==null||String(v).trim()===''){
   if(required)throw Error('Falta el saldo.');
   return 0;
  }
  const t=String(v).replace(/[$,\s]/g,'');
  if(!/^\d{1,9}(\.\d{1,2})?$/.test(t))throw Error('Importe inválido: '+String(v).slice(0,80));
  return Number(t);
 }
 function parse(rows,date1904=false){
  const parsed=[],issues=[],seen=new Set();let group='',header=null;
  for(const [i,cells] of rows.entries()){
   const labels=cells.map(norm);
   const groupIdx=labels.findIndex(x=>x==='GRUPO Y PROMOTORA'||x==='GRUPO / PROMOTORA'||x==='GRUPO');
   if(groupIdx>=0){
    group=String(cells.slice(groupIdx+1).find(v=>v!=null&&String(v).trim())??'').trim();
    if(!group)issues.push({row:i+1,message:'Falta el nombre del grupo original.'});
    continue;
   }
   if(labels.includes('FOLIO')&&labels.includes('SALDO')&&labels.includes('NOMBRE')){
    header={};
    labels.forEach((v,j)=>{if(columns[v])header[columns[v]]=j});
    if(!['date','folio','name','consigna','especial','commission','legacyPayments','balance','restructure'].every(k=>header[k]!==undefined)){
      issues.push({row:i+1,message:'Faltan columnas del formato de Pendientes.'});header=null;
    }
    continue;
   }
   if(!header||!cells.some(v=>v!=null&&String(v).trim()!==''))continue;
   const at=k=>cells[header[k]];
   const folio=String(at('folio')??'').trim().toUpperCase(),name=String(at('name')??'').trim();
   if(!folio&&!name&&!at('date'))continue;
   if(!folio&&['TOTAL','TOTALES','SUMA'].includes(norm(name)))continue;
   try{
    if(!group)throw Error('No se encontró GRUPO Y PROMOTORA antes del registro.');
    if(!folio||folio.length>100||!name||name.length>200)throw Error('Falta folio o cliente válido.');
    if(seen.has(folio))throw Error('Folio repetido dentro del archivo.');
    if(parsed.length>=2000)throw Error('Máximo 2,000 pendientes por archivo.');
    const row={date:dateValue(at('date'),date1904),folio,name,group,
      consigna:money(at('consigna')),especial:money(at('especial')),commission:money(at('commission')),
      legacyPayments:String(at('legacyPayments')??'').trim(),balance:money(at('balance'),true),restructure:money(at('restructure'))};
    seen.add(folio);parsed.push(row);
   }catch(error){issues.push({row:i+1,message:error.message});}
  }
  if(!header&&!parsed.length)issues.push({row:1,message:'No se encontraron los encabezados del formato de Pendientes.'});
  return {rows:parsed,issues};
 }
 function readSheet(sheet,date1904=false){
  const imp=root.AmorImport||require('./import.js');
  const rows=[];
  sheet.eachRow({includeEmpty:true},(row,index)=>{
   const data=[];
   for(let i=1;i<=Math.min(row.cellCount,100);i++)data[i-1]=imp.excelCellValue(row.getCell(i),'Folio');
   rows[index-1]=data;
  });
  if(!rows.some(row=>row?.some(v=>v!=null&&String(v).trim())))return {rows:[],issues:[]};
  return parse(Array.from(rows,r=>r||[]),date1904);
 }
 // Validate the entire selection together; a folio cannot belong to two
 // imported sheets for the same advisor without a deliberate resolution.
 function readWorkbook(book,onlySheet=null){
  const rows=[],issues=[],sheets=[],seen=new Map();
  const selected=onlySheet===null?book.worksheets:[book.worksheets[onlySheet]].filter(Boolean);
  if(!selected.length)return {rows,issues:[{message:'No hay hojas para importar.'}],sheets};
  for(const sheet of selected){
   const parsed=readSheet(sheet,book.properties?.date1904);
   sheets.push({name:sheet.name,count:parsed.rows.length});
   issues.push(...parsed.issues.map(issue=>({...issue,sheet:sheet.name})));
   for(const row of parsed.rows){
    if(seen.has(row.folio)){
     issues.push({sheet:sheet.name,message:'Folio '+row.folio+' repetido, también aparece en la hoja «'+seen.get(row.folio)+'».'});
     continue;
    }
    seen.set(row.folio,sheet.name);rows.push(row);
   }
  }
  if(rows.length>2000)issues.push({message:'El libro supera el máximo de 2,000 pendientes por importación. Divide el archivo en partes.'});
  if(!rows.length&&!issues.length)issues.push({message:'No se encontraron pendientes en las hojas seleccionadas.'});
  return {rows,issues,sheets};
 }
 const full=p=>Number(p.origen.restructure)===0&&Number(p.origen.consigna)>=5000&&!p.modalidad;
 const cents=value=>Math.round(Number(value)*100)/100;
 function calculation(p,{mode='',credit='',amount=''}={}){
  const rules=root.AmorRules||require('./business-rules.js');
  let due=Number(p.saldo),commission=Number(p.comision_pactada),payment=amount===''?null:Number(amount);
  if(amount!=='')rules.centavos(amount);
  if(full(p)){
   if(!['Consigna','Promotora 50%'].includes(mode))throw Error('Selecciona cómo cobrar la consigna completa.');
   const nota=mode==='Consigna'?Number(credit||0):0;
   if(nota>Number(p.origen.consigna))throw Error('La nota de crédito supera la consigna.');
   const input={tipo:mode,monto:p.origen.consigna,nota:mode==='Consigna'?credit||0:0,pago:amount===''?0:amount};
   const calc=rules.calcular(input);
   const prior=Math.max(0,Number(p.origen.consigna)+Number(p.origen.especial)-Number(p.saldo));
   due=cents(Math.max(0,calc.totalAPagar+Number(p.origen.especial)-prior));
   commission=commission||calc.comisionPromotora;
   if(calc.autoAjuste&&payment!==null)payment=Math.min(calc.abonoActual,due);
  }
  if(Number(p.origen.restructure)>0)commission=0;
  if(payment===null)payment=due;
  if(payment>due||payment<0)throw Error('El abono no puede superar el saldo.');
  return {due,payment,balance:cents(due-payment),promoter:payment>0&&cents(due-payment)===0?commission:0,advisor:Math.floor((rules.centavos(payment)*5+50)/100)/100};
 }
 const api={parse,readSheet,readWorkbook,full,calculation,dateValue};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 else root.AmorPending=api;
})(globalThis);

if(typeof document!=='undefined'){
let pendingFilters={advisor:'',query:'',status:'pendientes',group:'',page:0};
let pendingResults=null,pendingLoading=false,pendingAttempted=false,pendingError='',pendingRequest=0;
let pendingDialogRequest=0,pendingBook=null,pendingPreview=null,pendingPreviewAdvisor=null,pendingAccount=null,pendingSaving=false;
const pendingDialog=()=>document.getElementById('pending-dialog');
function resetPendingWorkspace(){
 pendingRequest++;pendingDialogRequest++;
 pendingFilters={advisor:'',query:'',status:'pendientes',group:'',page:0};
 pendingResults=null;pendingLoading=false;pendingAttempted=false;pendingError='';
 pendingBook=null;pendingPreview=null;pendingPreviewAdvisor=null;pendingAccount=null;pendingSaving=false;
 if(pendingDialog()?.open)pendingDialog().close();
}
function invalidatePending(){
 pendingRequest++;pendingAttempted=false;pendingLoading=false;pendingResults=null;pendingError='';
}
function pendingAdvisorOptions(selected,all=false){
 const list=operatorWorkspace()?ledger.advisors.filter(a=>a.id===workAdvisorId):ledger.advisors;
 return (all?'<option value="">Todos los asesores</option>':'<option value="">Selecciona un asesor</option>')+
 list.map(a=>`<option value="${esc(a.id)}" ${String(a.id)===String(selected)?'selected':''}>${esc(advisorCaption(a))}</option>`).join('');
}
function pendingView(){
 if(!liveMode())return head('Pendientes','Importación y cobranza de pendientes históricos.')+'<p class="empty">Inicia sesión para consultar los pendientes.</p>';
 const result=pendingResults,rows=result?.rows||[],active=workGroup();
 const advisor=operatorWorkspace()?workAdvisorId:pendingFilters.advisor;
 const groupSelectOptions=(result?.groups||[]).map(g=>`<option value="${esc(g)}" ${g===pendingFilters.group?'selected':''}>${esc(g)}</option>`).join('');
 const activeView=operatorWorkspace()
   ?`<strong>${esc(active?.name||'Sin corte activo')}</strong> <button type="button" class="button secondary" data-open-work>Cambiar grupo</button>`
   :`<select id="pending-active-group" aria-label="Corte activo"><option value="">Selecciona un corte activo</option>${ledger.groups.filter(g=>g.open).map(g=>`<option value="${g.id}" ${active?.id===g.id?'selected':''}>${esc(g.name)} · ${esc(advisorCaption(ledger.advisors.find(a=>a.id===g.advisor)))}</option>`).join('')}</select>`;
 const table=rows.map(p=>{
  const r=p.origen,canPay=active&&String(p.id_asesor)===active.advisor&&Number(p.saldo)>0;
  return `<tr><td><strong>${esc(r.name)}</strong><small class="pending-sub">${esc(p.asesor_nombre)} · ${esc(r.group)}</small></td>
   <td>${esc(r.folio)}</td><td>${esc(reportDay(r.date))}</td><td class="money">${mxn(r.consigna)}</td><td class="money">${mxn(r.especial)}</td>
   <td class="money">${mxn(r.balance)}</td><td class="money">${r.restructure>0?mxn(r.restructure):'—'}</td><td class="money"><strong class="inline-total">${mxn(p.saldo)}</strong></td>
   <td>${stateBadge(p.saldo>0?'Pendiente':'Liquidado')}</td><td><div class="pending-row-actions"><button class="button small secondary" data-pending-history="${p.id}">Historial</button>
   ${canPay?`<button class="button small primary" data-pending-pay="${p.id}">Abonar</button>`:''}</div></td></tr>`;
 }).join('');
 return head('Pendientes','Consulta deudas históricas y registra recuperaciones.','<button class="button primary" data-pending-import>Importar Excel</button>')+
 `<section class="panel pending-controls"><div class="pending-active"><span>Corte que recibe los abonos</span>${activeView}</div>
 <form id="pending-filter" class="pending-filter"><label>Asesor<select name="advisor" ${operatorWorkspace()?'disabled':''}>${pendingAdvisorOptions(advisor,!operatorWorkspace())}</select></label>
 <label>Folio o cliente<input type="search" name="query" value="${esc(pendingFilters.query)}" placeholder="Buscar cliente o folio"></label>
 <label>Grupo original<select name="group"><option value="">Todos</option>${groupSelectOptions}</select></label>
 <label>Estado<select name="status">${[['pendientes','Pendientes'],['liquidados','Liquidados'],['todos','Todos']].map(([v,t])=>`<option value="${v}" ${pendingFilters.status===v?'selected':''}>${t}</option>`).join('')}</select></label>
 <button class="button primary" type="submit" ${pendingLoading?'disabled':''}>Buscar</button></form><p class="management-error" role="alert">${esc(pendingError)}</p></section>
 <section class="panel"><div class="panel-head"><div><h2>Registro de pendientes</h2><span class="muted">${result?.count??0} registros</span></div>${summaryTotal('Saldo pendiente',result?.total??0,true)}</div>
 <div class="table-scroll"><table><thead><tr><th>CLIENTE / GRUPO</th><th>FOLIO</th><th>FECHA</th><th>CONSIGNA</th><th>ESPECIAL</th><th>SALDO EXCEL</th><th>REESTRUCTURACIÓN</th><th>SALDO ACTUAL</th><th>ESTADO</th><th>ACCIÓN</th></tr></thead><tbody>${table}</tbody></table></div>
 ${operatorWorkspace()&&!workAdvisorId?'<p class="empty">Selecciona un asesor para consultar sus pendientes.</p>':pendingLoading||!pendingAttempted?'<p class="empty">Consultando pendientes…</p>':rows.length?'':'<p class="empty">No hay pendientes con estos filtros.</p>'}
 <div class="panel-foot"><button class="button secondary" data-pending-page="${pendingFilters.page-1}" ${pendingFilters.page===0||pendingLoading?'disabled':''}>Anterior</button>
 <span>${result?.count?50*pendingFilters.page+1:0}–${Math.min(50*(pendingFilters.page+1),result?.count??0)} de ${result?.count??0}</span>
 <button class="button secondary" data-pending-page="${pendingFilters.page+1}" ${!result||(pendingFilters.page+1)*50>=result.count||pendingLoading?'disabled':''}>Siguiente</button></div></section>`;
}
function ensurePendingPage(){
 if(!liveMode()||pendingAttempted||typeof window.AmorRemote.pendingList!=='function'||(operatorWorkspace()&&!workAdvisorId))return;
 pendingAttempted=true;void loadPendingPage();
}
async function loadPendingPage(){
 const ticket=++pendingRequest;pendingLoading=true;pendingError='';
 const advisor=operatorWorkspace()?workAdvisorId:pendingFilters.advisor;
 try{
  const result=await window.AmorRemote.pendingList({...pendingFilters,advisor});
  if(ticket!==pendingRequest||page!=='pendientes')return;
  pendingResults=result;
 }catch(error){if(ticket===pendingRequest)pendingError=error.message;}
 finally{if(ticket===pendingRequest&&page==='pendientes'){pendingLoading=false;render();}}
}
function pendingDialogTitle(title){
 return `<div class="dialog-head"><h2 id="pending-title">${title}</h2><button type="button" class="icon-button" aria-label="Cerrar" data-pending-close>✕</button></div>`;
}
function openPendingImport(){
 if(!liveMode()||(operatorWorkspace()&&!workAdvisorId)){toast('Selecciona un asesor.');return;}
 const d=pendingDialog();pendingDialogRequest++;pendingBook=null;pendingPreview=null;pendingPreviewAdvisor=null;
 d.innerHTML=pendingDialogTitle('Importar pendientes')+`<form id="pending-import-form">
 <div class="form-grid"><label>Asesor al que se cargará el archivo<select name="advisor" required>${pendingAdvisorOptions(operatorWorkspace()?workAdvisorId:(pendingFilters.advisor||workGroup()?.advisor||''))}</select></label>
 <label>Archivo Excel<input type="file" name="file" accept=".xlsx" required></label>
 </div><div class="pending-sheet-scope">
 <strong id="pending-sheet-count">Se importarán todas las hojas del Excel.</strong>
 <label class="pending-sheet-check"><input type="checkbox" name="onlySheet" disabled> Importar únicamente una hoja específica</label>
 <label id="pending-sheet-field" hidden>Hoja<select name="sheet" disabled><option value="">Selecciona archivo</option></select></label></div>
 <p class="muted">Usa el formato con fecha, folio, consigna, especial, comisión, abonos, saldo y reestructuración. Se guarda el grupo original del Excel.</p>
 <div id="pending-import-preview"></div><p class="management-error" role="alert" id="pending-import-status"></p>
 <div class="dialog-actions"><button class="button secondary" type="button" data-pending-close>Cancelar</button><button class="button secondary" type="button" data-pending-preview disabled>Previsualizar</button><button class="button primary" type="submit" disabled id="pending-import-save">Guardar cambios</button></div></form>`;
 d.showModal();
}
function pendingChangeDetails(p){
 if(!p.before)return '<span>Registro nuevo</span>';
 const labels={date:'Fecha',name:'Cliente',group:'Grupo original',consigna:'Consigna',especial:'Especial',commission:'Comisión',legacyPayments:'Abonos Excel',balance:'Saldo Excel',restructure:'Reestructuración'};
 const moneyKeys=['consigna','especial','commission','balance','restructure'];
 return Object.entries(labels).filter(([k])=>p.before[k]!==p.row[k]).map(([k,t])=>{
  const format=v=>moneyKeys.includes(k)?mxn(v??0):esc(v??'—');
  return `<div><strong>${t}:</strong> ${format(p.before[k])} → ${format(p.row[k])}</div>`;
 }).join('')||'Sin cambios en el archivo';
}
function pendingShowPreview(result,issues,sheets=[]){
 const root=document.getElementById('pending-import-preview');
 const changed=result.filter(p=>p.status!=='sin_cambios'||p.conflict);
 const count=key=>result.filter(p=>p.status===key).length;
 root.innerHTML=`<div class="pending-preview-totals"><strong>${count('nuevo')} nuevos · ${count('actualizar')} por actualizar · ${count('sin_cambios')} sin cambios</strong>
 ${sheets.length?'<p class="muted">'+sheets.length+' '+(sheets.length===1?'hoja revisada':'hojas revisadas')+' · '+sheets.reduce((n,s)=>n+s.count,0)+' folios detectados</p><details><summary>Detalle por hoja</summary>'+sheets.map(s=>'<div>'+esc(s.name)+' · '+s.count+' folios</div>').join('')+'</details>':''}
 <p class="muted">Los saldos nuevos ya consideran los abonos del archivo; no volveremos a descontar el historial web.</p></div>
 ${issues.length?`<div class="management-error">${issues.slice(0,30).map(i=>`<div>${i.sheet?'Hoja «'+esc(i.sheet)+'» · ':''}${i.row?'Fila '+i.row+': ':''}${esc(i.message)}</div>`).join('')}${issues.length>30?` y ${issues.length-30} advertencias más.`:''}</div>`:''}
 ${changed.length?`<div class="table-scroll pending-preview-table"><table><thead><tr><th>Folio / cliente</th><th>Estado</th><th>Saldo antes</th><th>Saldo después</th><th>Cambios</th></tr></thead><tbody>${changed.map(p=>`<tr><td>${esc(p.row.folio)}<small class="pending-sub">${esc(p.row.name)}</small></td><td>${esc(p.status==='nuevo'?'Nuevo':'Actualizar')}</td><td>${p.balanceBefore==null?'—':mxn(p.balanceBefore)}</td><td><strong>${mxn(p.balanceAfter)}</strong></td><td>${pendingChangeDetails(p)}${p.balanceBefore!=null&&p.balanceAfter>p.balanceBefore?`<p class="management-error">Atención: aumenta el saldo.</p>`:''}${p.conflict?`<p class="management-error">${esc(p.conflict)}</p>`:''}</td></tr>`).join('')}</tbody></table></div>`:''}`;
}
function syncPendingSheetScope(form){
 const single=!!(pendingBook&&form.elements.onlySheet.checked);
 document.getElementById('pending-sheet-field').hidden=!single;
 form.elements.sheet.disabled=!single;
 form.elements.sheet.required=single;
 const count=pendingBook?.worksheets.length??0;
 document.getElementById('pending-sheet-count').textContent=single?'Se importará únicamente la hoja seleccionada.':count?'Se importarán todas las hojas ('+count+').':'Se importarán todas las hojas del Excel.';
}
async function readPendingFile(form){
 const ticket=++pendingDialogRequest, file=form.elements.file.files[0];
 pendingBook=null;pendingPreview=null;pendingPreviewAdvisor=null;
 form.elements.onlySheet.checked=false;form.elements.onlySheet.disabled=true;syncPendingSheetScope(form);form.elements.sheet.innerHTML='<option value="">Selecciona archivo</option>';
 form.querySelector('[data-pending-preview]').disabled=true;document.getElementById('pending-import-save').disabled=true;
 document.getElementById('pending-import-preview').innerHTML='';
 const status=document.getElementById('pending-import-status');status.textContent='Leyendo archivo…';
 try{
  if(!file||!file.name.toLowerCase().endsWith('.xlsx')||file.size>20*1024*1024)throw Error('Selecciona un Excel .xlsx de hasta 20 MB.');
  const ExcelJS=await AmorImport.loadExcel(),book=new ExcelJS.Workbook();await book.xlsx.load(await file.arrayBuffer());
  if(ticket!==pendingDialogRequest||!form.isConnected)return;
  pendingBook=book;form.elements.sheet.innerHTML=book.worksheets.map((s,i)=>`<option value="${i}">${esc(s.name)}</option>`).join('');
  form.elements.onlySheet.disabled=book.worksheets.length<=1;syncPendingSheetScope(form);form.querySelector('[data-pending-preview]').disabled=!book.worksheets.length;status.textContent=book.worksheets.length?'Selecciona el asesor y previsualiza la importación.':'El Excel no contiene hojas.';
 }catch(error){if(ticket===pendingDialogRequest)status.textContent=error.message;}
}
async function previewPending(form){
 const ticket=++pendingDialogRequest, status=document.getElementById('pending-import-status'),save=document.getElementById('pending-import-save');
 pendingPreview=null;save.disabled=true;
 const advisor=form.elements.advisor.value,onlySheet=form.elements.onlySheet.checked?Number(form.elements.sheet.value):null;
 if(!advisor||!pendingBook){status.textContent='Selecciona el asesor y el archivo.';return;}
 status.textContent='Validando pendientes…';
 try{
  const parsed=AmorPending.readWorkbook(pendingBook,onlySheet);
  if(parsed.issues.length||!parsed.rows.length){pendingShowPreview([],parsed.issues,parsed.sheets);status.textContent='Corrige los errores del Excel antes de guardarlo.';return;}
  const result=await window.AmorRemote.pendingPreview(advisor,parsed.rows);
  if(ticket!==pendingDialogRequest||!form.isConnected)return;
  pendingPreview=result;pendingPreviewAdvisor=advisor;pendingShowPreview(result,[],parsed.sheets);
  const conflict=result.some(p=>p.conflict);save.disabled=conflict||!result.some(p=>p.status!=='sin_cambios');
  status.textContent=conflict?'Resuelve los conflictos antes de guardar.':save.disabled?'No hay cambios que guardar.':'Revisa y confirma los cambios.';
 }catch(error){if(ticket===pendingDialogRequest)status.textContent=error.message;}
}
async function openPendingAccount(id,pay){
 const d=pendingDialog(),ticket=++pendingDialogRequest;
 pendingAccount=null;d.innerHTML=pendingDialogTitle(pay?'Registrar abono':'Historial del pendiente')+'<p class="empty">Consultando…</p>';d.showModal();
 try{
  const info=await window.AmorRemote.pendingHistory(id);
  if(ticket!==pendingDialogRequest||!d.open)return;
  const p=info.account;
  if(operatorWorkspace()&&String(p.id_asesor)!==workAdvisorId)throw Error('El pendiente no pertenece al asesor de trabajo.');
  pendingAccount=p;
  const r=p.origen;
  const history=`<div class="table-scroll"><table><thead><tr><th>Fecha / usuario</th><th>Corte</th><th>Abono</th><th>Forma de pago</th><th>Saldo</th><th>Com. asesor</th></tr></thead><tbody>${info.payments.map(h=>`<tr><td>${esc(reportMoment(h.date))}<small class="pending-sub">${esc(h.user||'')}</small></td><td>${esc(h.groupName)} #${h.group}</td><td>${mxn(h.amount)}</td><td>${esc(h.method||'—')}</td><td>${mxn(h.balance)}</td><td>${mxn(h.advisorCommission)}</td></tr>`).join('')}</tbody></table></div>${info.payments.length?'':'<p class="empty">Sin abonos registrados en la web.</p>'}`;
  const imports=`<details><summary>Historial de importaciones (${info.imports.length})</summary>${info.imports.map(i=>`<p>${esc(reportMoment(i.date))} · ${esc(i.user)} · ${i.before==null?'Nuevo':mxn(i.before)} → ${mxn(i.after)}</p>`).join('')}</details>`;
  const active=workGroup(),canPay=pay&&active&&active.advisor===String(p.id_asesor)&&p.saldo>0;
  d.innerHTML=pendingDialogTitle(canPay?'Registrar abono':'Historial del pendiente')+`<div class="pending-account-head"><strong>${esc(r.name)} · ${esc(p.folio)}</strong><span class="muted">${esc(r.group)} · ${esc(reportDay(r.date))}</span></div>
   <div class="summary-strip">${summaryTotal('Saldo Excel',r.balance)}${r.restructure>0?summaryTotal('Reestructuración',r.restructure):''}${summaryTotal('Saldo actual',p.saldo,true)}</div>
   <p class="muted">Consigna: ${mxn(r.consigna)} · Especial: ${mxn(r.especial)} · Comisión Excel: ${mxn(r.commission)}${r.legacyPayments?' · Abonos Excel: '+esc(r.legacyPayments):''}</p>
   ${p.modalidad?`<p class="muted">Modalidad: ${esc(p.modalidad)}${p.nota_credito?' · NC '+mxn(p.nota_credito)+' · '+esc(p.folio_nota_credito||''):''}</p>`:''}
   ${canPay?pendingPayForm(p,active):pay?'<p class="management-error">Selecciona un corte activo del mismo asesor para abonar.</p>':''}
   <h3>Historial de abonos</h3>${history}${imports}<div class="dialog-actions"><button class="button secondary" data-pending-close>Cerrar</button></div>`;
  if(canPay)updatePendingPay(d.querySelector('#pending-pay-form'));
 }catch(error){if(ticket===pendingDialogRequest)d.innerHTML=pendingDialogTitle('Pendientes')+`<p class="management-error">${esc(error.message)}</p>`;}
}
function pendingPayForm(p,active){
 const full=AmorPending.full(p);
 return `<form id="pending-pay-form" data-group="${active.id}"><p><strong>Corte activo:</strong> ${esc(active.name)} #${active.id}</p>
 <div class="form-grid">${full?`<label>Modalidad<select name="mode" required><option value="">Selecciona</option><option value="Consigna">Ingresar nota de crédito</option><option value="Promotora 50%">Cobrar al 50%</option></select></label>
 <label data-pending-credit hidden>Nota de crédito (importe)<input type="number" name="credit" min="0" max="${p.origen.consigna}" step=".01" value="0"></label>
 <label data-pending-credit hidden>Folio de nota de crédito<input name="creditFolio" maxlength="100"></label>`:''}
 <label>Abono de hoy<input type="number" name="amount" min="0" step=".01" placeholder="Saldo completo" inputmode="decimal"></label>
 <label>Forma de pago<select name="method"><option>Efectivo</option><option>Transferencia</option><option>Tarjeta</option></select></label>
 <label class="wide">Observaciones<input name="notes" maxlength="300"></label></div>
 <div id="pending-pay-preview" class="summary-strip"></div><p class="management-error" id="pending-pay-error" role="alert"></p>
 <div class="dialog-actions"><button class="button primary" type="submit" id="pending-pay-save" disabled>Guardar abono</button></div></form>`;
}
function pendingFormValues(form){
 return {mode:form.elements.mode?.value||'',credit:form.elements.credit?.value||'',amount:form.elements.amount.value};
}
function updatePendingPay(form){
 if(!form||!pendingAccount)return null;
 const v=pendingFormValues(form),err=form.querySelector('#pending-pay-error'),save=form.querySelector('#pending-pay-save');
 for(const el of form.querySelectorAll('[data-pending-credit]'))el.hidden=v.mode!=='Consigna';
 try{
  const c=AmorPending.calculation(pendingAccount,v);
  const p=form.querySelector('#pending-pay-preview');
  p.innerHTML=summaryTotal('Total a cobrar',c.due)+summaryTotal('Abono',c.payment)+summaryTotal('Saldo al guardar',c.balance,true)+summaryTotal('Comisión asesor',c.advisor)+summaryTotal('Comisión promotora a generar',c.promoter);
  if(c.payment===0&&c.due>0)throw Error('El abono debe ser mayor a cero.');
  if(v.mode==='Consigna'&&Number(v.credit)>0&&!form.elements.creditFolio.value.trim())throw Error('Captura el folio de nota de crédito.');
  err.textContent='';save.disabled=pendingSaving;return c;
 }catch(error){err.textContent=error.message;save.disabled=true;form.querySelector('#pending-pay-preview').innerHTML='';return null;}
}
document.addEventListener('input',event=>{
 if(event.target.form?.id==='pending-pay-form')updatePendingPay(event.target.form);
});
document.addEventListener('change',event=>{
 const t=event.target,f=t.form;
 if(t.id==='pending-active-group'&&t.value&&window.AmorRemote?.admin){try{selectWorkGroup(t.value);}catch(e){toast(e.message);}return;}
 if(f?.id==='pending-pay-form'){updatePendingPay(f);return;}
 if(f?.id==='pending-import-form'){
  if(t.name==='file'){void readPendingFile(f);return;}
  if(t.name==='advisor'||t.name==='sheet'||t.name==='onlySheet'){
   if(t.name==='onlySheet')syncPendingSheetScope(f);
   if(pendingBook)pendingDialogRequest++;pendingPreview=null;pendingPreviewAdvisor=null;
   document.getElementById('pending-import-save').disabled=true;document.getElementById('pending-import-preview').innerHTML='';
   if(pendingBook)document.getElementById('pending-import-status').textContent='Previsualiza la nueva selección antes de guardar.';
  }
 }
});
document.addEventListener('click',event=>{
 const t=event.target.closest('[data-pending-import],[data-pending-close],[data-pending-preview],[data-pending-pay],[data-pending-history],[data-pending-page]');
 if(!t)return;
 if(t.hasAttribute('data-pending-close')){
  if(!pendingSaving){pendingDialogRequest++;pendingBook=null;pendingPreview=null;pendingPreviewAdvisor=null;pendingAccount=null;pendingDialog().close();}
 }else if(t.hasAttribute('data-pending-import'))openPendingImport();
 else if(t.hasAttribute('data-pending-preview')&&!t.disabled)void previewPending(t.form);
 else if(t.hasAttribute('data-pending-pay'))void openPendingAccount(Number(t.dataset.pendingPay),true);
 else if(t.hasAttribute('data-pending-history'))void openPendingAccount(Number(t.dataset.pendingHistory),false);
 else if(!t.disabled){pendingFilters.page=Number(t.dataset.pendingPage);invalidatePending();render();}
});
document.addEventListener('submit',async event=>{
 const f=event.target;
 if(!['pending-filter','pending-import-form','pending-pay-form'].includes(f.id))return;
 event.preventDefault();
 if(f.id==='pending-filter'){
  const advisor=operatorWorkspace()?workAdvisorId:f.elements.advisor.value;
  pendingFilters={advisor,query:f.elements.query.value.trim(),status:f.elements.status.value,group:advisor===pendingFilters.advisor?f.elements.group.value:'',page:0};
  invalidatePending();render();return;
 }
 if(pendingSaving)return;
 if(f.id==='pending-import-form'){
  const status=document.getElementById('pending-import-status'),save=document.getElementById('pending-import-save');
  if(!pendingPreview||save.disabled||pendingPreviewAdvisor!==f.elements.advisor.value)return;
  if(!confirm('¿Confirmas la importación y actualización de los registros mostrados?'))return;
  pendingSaving=true;save.disabled=true;
  try{
   const result=await window.AmorRemote.command('pending.import',{advisor:pendingPreviewAdvisor,
     rows:pendingPreview.map(p=>({row:p.row,version:p.version}))});
   pendingDialog().close();pendingBook=null;pendingPreview=null;pendingDialogRequest++;
   pendingFilters.advisor=operatorWorkspace()?workAdvisorId:pendingPreviewAdvisor;pendingFilters.page=0;pendingFilters.group='';pendingFilters.query='';
   invalidatePending();render();toast(`${result.insertadas} nuevos · ${result.actualizadas} actualizados · ${result.sin_cambios} sin cambios.`);
  }catch(error){status.textContent=error.message;save.disabled=false;}
  finally{pendingSaving=false;}
  return;
 }
 const calc=updatePendingPay(f),p=pendingAccount,active=workGroup();
 if(!calc||!p||!active||active.id!==Number(f.dataset.group)||active.advisor!==String(p.id_asesor))return;
 const mark=calc.promoter>0?confirm(`El pendiente quedará liquidado. ¿Marcar la comisión de la promotora de ${mxn(calc.promoter)} para pago inmediato?`):false;
 if(!confirm(`Registrar ${mxn(calc.payment)} en el corte ${active.name}. Saldo restante: ${mxn(calc.balance)}. ¿Confirmas?`))return;
 const v=pendingFormValues(f);pendingSaving=true;f.querySelector('#pending-pay-save').disabled=true;
 try{
  const result=await window.AmorRemote.command('pending.pay',{id:p.id,version:p.version,group:active.id,
   amount:v.amount===''?calc.payment:Number(v.amount),useSuggested:v.amount==='',mode:v.mode,credit:v.credit||0,creditFolio:f.elements.creditFolio?.value||'',
   expectedBalance:calc.due,expectedAmount:calc.payment,method:f.elements.method.value,notes:f.elements.notes.value,markCommission:mark});
  pendingDialog().close();pendingDialogRequest++;pendingAccount=null;invalidatePending();render();
  toast(`Abono registrado: ${mxn(result.amount)} · Saldo: ${mxn(result.balance)}.`);
 }catch(error){f.querySelector('#pending-pay-error').textContent=error.message;f.querySelector('#pending-pay-save').disabled=false;}
 finally{pendingSaving=false;}
});
document.addEventListener('cancel',event=>{if(event.target.id==='pending-dialog'){if(pendingSaving)event.preventDefault();else{pendingDialogRequest++;pendingBook=null;pendingPreview=null;pendingPreviewAdvisor=null;pendingAccount=null;}}},true);

Object.assign(globalThis,{pendingView,ensurePendingPage,resetPendingWorkspace,invalidatePending});
}
