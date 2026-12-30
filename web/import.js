'use strict';
(function (root) {
  const headers = ['Documento','Fecha','Folio','Cliente','Total'];
  const skipWords = ['Reporte','Periodo','Documento','Cliente','Total','Generado','Página','Notas',
    'Crédito','General','Ventas','Todos','Vendedor','Usuario','Estado','Orden','Caja','Detalle','Forma','Pago','SICAR','Pagina'];

  function dateValue(value, date1904 = false) {
    if (value instanceof Date) return value.toISOString().slice(0,10);
    if (typeof value === 'number' && Number.isFinite(value)) {
      if (value < 1 || value > 2950000) throw new Error('Fecha de Excel fuera de rango.');
      return new Date(Date.UTC(date1904?1904:1899,date1904?0:11,date1904?1:30)+Math.floor(value)*86400000)
        .toISOString().slice(0,10);
    }
    const text = String(value || '').trim().split(/[ T]/)[0];
    const mexican = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text);
    const iso = mexican ? [mexican[3],mexican[2].padStart(2,'0'),mexican[1].padStart(2,'0')].join('-') : text;
    const date = new Date(iso + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || Number.isNaN(+date) || date.toISOString().slice(0,10) !== iso) {
      throw new Error('Fecha inválida.');
    }
    return iso;
  }

  function amountValue(amount) {
    const cleaned = String(amount ?? '').replace(/[$,\s]/g,'');
    if (!/^-?\d{1,9}(\.\d{1,2})?$/.test(cleaned)) throw new Error('Importe inválido.');
    return Number(cleaned);
  }

  function record(date,folio,name,amount,date1904) {
    folio = String(folio ?? '').trim();
    name = String(name ?? '').trim();
    if (!/^\d{1,80}$/.test(folio) || Number(folio)>2147483647) throw new Error('Folio numérico inválido.');
    if (name.length < 5 || name.length > 200) throw new Error('Nombre de cliente inválido.');
    if (name !== 'Público en General' && skipWords.some(word => name.includes(word))) {
      throw new Error('Renglón de encabezado o resumen.');
    }
    return {date:dateValue(date,date1904),folio,name,amount};
  }

  function collect(sources, convert) {
    const rows = [];
    const issues = [];
    const seen = new Set();
    for (const source of sources) {
      try {
        const row = convert(source);
        if (!row) continue;
        const key = row.date+'|'+row.folio;
        if (seen.has(key)) throw new Error('Folio y fecha repetidos dentro del archivo.');
        if (rows.length>=2000) throw new Error('Se alcanzó el máximo de 2,000 ventas por archivo.');
        seen.add(key);
        rows.push(row);
      } catch (error) {
        issues.push({row:source.label,message:error.message});
      }
    }
    return {rows,issues};
  }

  function parseExcelRows(rows, date1904 = false, readCell = value => value) {
    let columns;
    let statusColumn=-1;
    const header = rows.slice(0,30).findIndex(row => {
      const labels = row.map(cell => String(readCell(cell)??'').trim().toLowerCase());
      if (!labels.includes('documento')) return false;
      columns = headers.map(label => labels.findIndex(value => value.includes(label.toLowerCase())));
      statusColumn = labels.findIndex(value=>['est','est.','estado','estatus'].includes(value));
      return columns.every(column => column>=0) && new Set(columns).size===headers.length;
    });
    if (header < 0) throw new Error('En la primera hoja deben aparecer Documento, Fecha, Folio, Cliente y Total.');
    const omittedTotals = {negative:0,zero:0};
    const reversals=[];
    const marked=new WeakSet();
    const result = collect(rows.slice(header+1).map((cells,index)=>({cells,label:'Fila '+(header+index+2)})),({cells,label})=>{
      if (String(readCell(cells[columns[0]])??'').trim() !== 'Ticket') return null;
      const values = columns.slice(1).map((column,index)=>readCell(cells[column],headers[index+1]));
      const missing = values.findIndex(value=>value==null||value==='');
      if (missing!==-1) throw new Error(`Falta el valor de ${headers[missing+1]}.`);
      const [date,folio,name,total] = values;
      const amount = amountValue(total);
      const cancelled = statusColumn>=0 && String(readCell(cells[statusColumn])??'').trim().toUpperCase()==='X';
      if (amount<=0) {
        omittedTotals[amount<0?'negative':'zero']++;
        if(amount<0&&cancelled)reversals.push({...record(date,folio,name,-amount,date1904),label});
        return null;
      }
      const sale=record(date,folio,name,amount,date1904);
      if(cancelled)marked.add(sale);
      return sale;
    });
    const key=sale=>`${sale.folio}|${sale.amount}`;
    const positives=new Map();
    for(const row of result.rows.filter(sale=>marked.has(sale))){
      const id=key(row);
      if(!positives.has(id))positives.set(id,[]);
      positives.get(id).push(row);
    }
    for(const reversal of reversals.sort((a,b)=>a.date.localeCompare(b.date))){
      const matches=(positives.get(key(reversal))??[]).filter(row=>row.date<=reversal.date);
      if(matches.length>1){
        result.issues.push({row:reversal.label,message:'Hay más de un Ticket positivo con el mismo folio e importe.'});
      }else if(!matches.length){
        result.issues.push({row:reversal.label,message:'Cancelación sin Ticket positivo X del mismo folio e importe. Incluye ambos renglones para confirmarla.'});
      }else if(matches.length===1&&!matches[0].cancellation){
        matches[0].cancellation={date:reversal.date,amount:-reversal.amount};
        omittedTotals.negative--;
      }
    }
    return {...result,omittedTotals};
  }

  function excelCellValue(cell, column) {
    // ExcelJS calls null.toString() for a merged cell whose master is empty.
    if (!cell || cell.master!==cell) return null;
    let value = cell.value;
    if (value?.formula || value?.sharedFormula) value = cell.result;
    if (Array.isArray(value?.richText)) return value.richText.map(part=>part.text??'').join('');
    if (value?.hyperlink) return value.text??null;
    if (value?.error) return null;
    if (column==='Folio' && Number.isInteger(value) && value>=0) {
      const format = cell.numFmt?.split(';',1)[0];
      if (/^0+$/.test(format??'')) return String(value).padStart(format.length,'0');
    }
    return value;
  }

  function parsePdfLines(lines) {
    return collect(lines.map((text,index)=>({text,label:'Línea '+(index+1)})),({text})=>{
      if (!/Ticket/i.test(text)) return null;
      const dateAndFolio = /Ticket\s*(\d{2}\/\d{2}\/\d{4})\s*(\d+)/i.exec(text);
      if (!dateAndFolio) throw new Error('No se distingue la fecha o el folio del Ticket.');
      const rest = text.slice(dateAndFolio.index+dateAndFolio[0].length).trim();
      const total = /(?:\$\s*)?(\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2})\s*$/.exec(rest);
      if (!total) throw new Error('No se distingue el total del Ticket.');
      const name = rest.slice(0,total.index).replace(/[^\p{L}\p{M}.'’\s-]/gu,'').replace(/\s+/g,' ').trim();
      const amount = amountValue(total[1]);
      if (amount<=0) throw new Error('Importe inválido.');
      return record(dateAndFolio[1],dateAndFolio[2],name,amount);
    });
  }

  let excelLoading;
  function loadExcel() {
    if (root.ExcelJS) return Promise.resolve(root.ExcelJS);
    if (!excelLoading) {
      excelLoading = new Promise((resolve,reject)=>{
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
        script.integrity = 'sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz';
        script.crossOrigin = 'anonymous';
        script.onload = ()=>root.ExcelJS ? resolve(root.ExcelJS) : reject(new Error('No se pudo inicializar el lector de Excel.'));
        script.onerror = ()=>reject(new Error('No se pudo descargar el lector de Excel.'));
        document.head.append(script);
      }).catch(error=>{excelLoading=undefined;throw error;});
    }
    return excelLoading;
  }

  function linesFromPage(items) {
    const lines = [];
    for (const item of items) {
      if (!item.str || !item.transform) continue;
      const y = item.transform[5];
      let line = lines.find(line=>Math.abs(line.y-y)<2);
      if (!line) {
        line = {y,items:[]};
        lines.push(line);
      }
      line.items.push(item);
    }
    return lines.sort((a,b)=>b.y-a.y).map(line=>line.items.sort((a,b)=>a.transform[4]-b.transform[4]).map(item=>item.str).join(' '));
  }

  async function read(file) {
    if (!file || file.size>10*1024*1024) throw new Error('Selecciona un archivo de hasta 10 MB.');
    const bytes = await file.arrayBuffer();
    if (/\.xlsx$/i.test(file.name)) {
      const ExcelJS = await loadExcel();
      const book = new ExcelJS.Workbook();
      try {
        await book.xlsx.load(bytes);
      } catch {
        throw new Error('No se pudo leer el libro. Usa el reporte de SICAR guardado como archivo .xlsx.');
      }
      const sheet = book.worksheets[0];
      if (!sheet) throw new Error('El libro de Excel no contiene una hoja de trabajo.');
      const {rowCount,columnCount} = sheet;
      if (rowCount>10000 || columnCount>128) throw new Error('La primera hoja debe tener hasta 10,000 filas y 128 columnas.');
      const rows = [];
      for (let n=1;n<=rowCount;n++) {
        const row = sheet.getRow(n);
        rows.push(Array.from({length:columnCount},(_,i)=>row.findCell(i+1)));
      }
      return parseExcelRows(rows,book.properties.date1904,excelCellValue);
    }
    if (!/\.pdf$/i.test(file.name)) throw new Error('Selecciona un Excel .xlsx o un PDF con texto.');
    const base = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.4.624/build/';
    const pdf = await import(base+'pdf.mjs');
    pdf.GlobalWorkerOptions.workerSrc = base+'pdf.worker.mjs';
    const loading = pdf.getDocument({data:bytes,isEvalSupported:false});
    try {
      const doc = await loading.promise;
      if (doc.numPages>150) throw new Error('El PDF debe tener hasta 150 páginas.');
      const lines = [];
      for (let page=1;page<=doc.numPages;page++) {
        const text = await (await doc.getPage(page)).getTextContent();
        lines.push(...linesFromPage(text.items));
      }
      if (!lines.length) throw new Error('El PDF no contiene texto seleccionable.');
      return parsePdfLines(lines);
    } finally {await loading.destroy();}
  }
  const api = {read,loadExcel,dateValue,excelCellValue,parseExcelRows,parsePdfLines,linesFromPage};
  if (typeof module!=='undefined'&&module.exports) module.exports=api;
  else root.AmorImport=api;
})(globalThis);

let importPreview=null;
let importSession=0;
function clearImportPreview(){importPreview=null;importSession++;}
function importAdvisor(form){
  const data=new FormData(form),id=Number(data.get('group'));
  const group=ledger.groups.find(g=>g.id===id&&g.open);
  const advisorId=group?.advisor??(operatorWorkspace()?workAdvisorId:data.get('advisor'));
  return ledger.advisors.find(a=>a.id===advisorId);
}
function describeImportAdvisor(form){
  const advisor=importAdvisor(form);
  form.querySelector('#import-advisor').textContent=advisor?'Asesor: '+advisorCaption(advisor)+(advisor.routeNumber?'':' · Ruta sin asignar'):'';
}
function importView(){
  const operator=operatorWorkspace(),advisor=ledger.advisors.find(a=>a.id===workAdvisorId);
  if(operator&&!advisor)return head('Importar ventas','Selecciona un asesor de trabajo.')+workPrompt;
  if(operator&&!workGroups().length)return head('Importar ventas','Selecciona un archivo de SICAR.')+'<p class="empty">Crea el primer grupo del asesor para habilitar su importación. Después podrás importar sin grupo activo.</p>'+workPrompt;
  const fieldHtml=operator?'<label>Asesor<input readonly value="'+esc(advisorCaption(advisor))+'"></label>':
    '<label>Asesor<select name="advisor" required><option value="">Selecciona un asesor</option>'+ledger.advisors.map(a=>'<option value="'+esc(a.id)+'">'+esc(advisorCaption(a))+'</option>').join('')+'</select></label>';
  return head('Importar ventas','Importa Excel .xlsx o PDF con texto. Cada folio queda sin grupo hasta registrar su cobro.')
    +'<section class="panel report-card"><form id="sales-import"><div class="form-grid">'+fieldHtml+
    '<label>Archivo de ventas<input type="file" id="sales-file" accept=".xlsx,.pdf" required></label></div>'+
    '<p id="import-advisor" class="muted">'+(advisor?esc(advisorCaption(advisor)):'')+'</p>'+
    '<p id="import-status" role="status"></p><div id="import-preview"></div><div class="dialog-actions">'+
    '<button type="button" class="button secondary" data-import-preview>Revisar archivo</button>'+
    '<button class="button primary" type="submit" id="import-save" disabled>Guardar importación</button></div></form></section>';
}

function showImportPreview(result,advisor){
  const known = new Map(sales.filter(s=>s.advisor===advisor.id).map(s=>[s.date+'|'+s.folio,s]));
  const rows = result.rows.flatMap(row=>{
    const folio=AmorWorkflow.importFolio(row.folio,advisor.name);
    const prior=known.get(row.date+'|'+row.folio)||known.get(row.date+'|'+folio);
    return !prior||(row.cancellation&&!prior.cancelledOn)?[{row,folio:prior?.folio||folio}]:[];
  });
  const existing = result.rows.length-rows.length;
  const {negative=0,zero=0} = result.omittedTotals??{};
  const cancelled = rows.filter(({row})=>row.cancellation);
  const visible = [...cancelled,...rows.filter(({row})=>!row.cancellation)].slice(0,30);
  // In production, send unchanged tickets too: the server may find a prior
  // Difference that was registered after an earlier import. No duplicate sale
  // or income is created by this check.
  importPreview=liveMode()?result.rows:rows.map(({row})=>row);
  document.getElementById('import-preview').innerHTML=`<p>${rows.length} listas para guardar · ${existing} duplicadas conocidas · ${result.issues.length} por revisar</p>
    ${liveMode()?'<p class="muted">Al guardar se compararán los folios con Diferencias del mismo asesor. Los que coincidan quedarán como informativos, sin grupo y sin cobros ni comisiones nuevas.</p>':''}
    ${cancelled.length?`<p><span class="pill cancelled">${cancelled.length} con estado Cancelado</span> Estos folios quedan bloqueados para cobranza.</p>`:''}
    ${negative||zero?`<p class="muted">Tickets omitidos por su total (${[negative&&`${negative} con total negativo`,zero&&`${zero} con total en cero`].filter(Boolean).join(' y ')}). Solo se guardan ventas con un total mayor a cero.</p>`:''}
    ${rows.length?`<div class="table-scroll"><table><thead><tr><th>Fecha</th><th>Folio</th><th>Cliente</th><th>Total</th><th>Estado</th></tr></thead>
    <tbody>${visible.map(({row,folio})=>`<tr><td>${esc(row.date)}</td><td>${esc(folio)}</td><td>${esc(row.name)}</td><td>${mxn(row.amount)}</td><td>${row.cancellation?'<span class="pill cancelled">Cancelado</span>':'—'}</td></tr>`).join('')}</tbody></table></div>`:''}
    ${rows.length>30?'<p>Se muestran las primeras 30 ventas.</p>':''}
    ${result.issues.length?`<details><summary>Ver renglones omitidos</summary><ul>${result.issues.slice(0,100).map(i=>`<li>${esc(i.row)} · ${esc(i.message)}</li>`).join('')}</ul>${result.issues.length>100?'<p>Se muestran los primeros 100 avisos.</p>':''}</details>`:''}`;
  document.getElementById('import-save').disabled=!importPreview.length;
}

if(typeof document!=='undefined'){
document.addEventListener('change',event=>{
  const {form}=event.target;
  if(form?.id!=='sales-import'||(event.target.id!=='sales-file'&&!['group','advisor'].includes(event.target.name)))return;
  describeImportAdvisor(form);
  clearImportPreview();
  document.getElementById('import-save').disabled=true;
  document.getElementById('import-preview').innerHTML='';
  document.getElementById('import-status').textContent='';
});
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-import-preview]');
  if(!button)return;
  const file=document.getElementById('sales-file').files[0];
  const status=document.getElementById('import-status');
  const current=++importSession;
  button.disabled=true;
  document.getElementById('import-save').disabled=true;
  status.textContent='Leyendo archivo…';
  try{
    const advisor=importAdvisor(button.form);
    if(!advisor)throw new Error('Selecciona un asesor para importar ventas.');
    const result=await AmorImport.read(file);
    if(current!==importSession||!status.isConnected)return;
    showImportPreview(result,advisor);
    status.textContent=result.rows.length?'Revisa las ventas antes de guardar.':'No se detectaron ventas válidas.';
  }catch(error){if(current===importSession)status.textContent=error.message;}
  finally{button.disabled=false;}
});
document.addEventListener('submit',async event=>{
  if(event.target.id!=='sales-import')return;
  event.preventDefault();
  const save=document.getElementById('import-save');
  if(save.disabled||!importPreview?.length)return;
  const status=document.getElementById('import-status');
  save.disabled=true;
  try{
    const advisor=importAdvisor(event.target);
    if(!advisor)throw new Error('Selecciona un asesor para importar ventas.');
    const group=workGroup()?.advisor===advisor.id?workGroup().id:ledger.groups.find(g=>g.open&&g.advisor===advisor.id&&canWriteInGroup(g.id))?.id;
    const rows=importPreview;
    let result;
    if(window.AmorRemote?.live)result=await window.AmorRemote.command('sale.import',group?{group,rows}:{advisor:advisor.id,rows});
    else{
      let next=ledger;
      for(const row of rows)next=AmorWorkflow.apply(next,{id:crypto.randomUUID(),type:'sale.import',data:{...row,group}});
      saveLedger(next);
      syncCatalogs();
      render();
      result={insertadas:rows.length,duplicadas:0,canceladas:rows.filter(row=>row.cancellation).length};
    }
    clearImportPreview();
    toast(`${result.insertadas} ventas nuevas · ${result.duplicadas} duplicadas omitidas${result.canceladas?` · ${result.canceladas} marcadas como canceladas`:''}${result.informativas?` · ${result.informativas} informativas sin grupo`:''}${result.informativas_por_revisar?` · ${result.informativas_por_revisar} coincidencias requieren revisión`:''}.`);
  }catch(error){status.textContent=error.message;save.disabled=false;}
});
}
