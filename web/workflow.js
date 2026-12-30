'use strict';
(function(root){
 const R=typeof module!=='undefined'&&module.exports?require('./business-rules.js'):root.AmorRules;
 const arrays=['groups','advisors','sales','absences','differences','recoveries','enrollments','overdue','closings','audit','commands'];
 function normalize(state){const s=JSON.parse(JSON.stringify(state));for(const k of arrays)s[k]??=[];return s;}
 const required=(x,label)=>{const v=String(x??'').trim();if(!v)throw new Error(label+' es obligatorio.');return v;};
 const money=x=>R.centavos(x??0)/100;
 const positive=x=>{const n=money(x);if(n<=0)throw new Error('El importe debe ser mayor a cero.');return n;};
 const importFolio=(folio,advisorName)=>/^\d+$/.test(folio)
  ?Array.from(advisorName.trim()).slice(0,3).join('').toLocaleUpperCase('es-MX')+folio:folio;
 function routeNumber(value){
  const route=String(value??'').trim();
  if(!/^\d{1,12}$/.test(route))throw new Error('El número de ruta debe tener de 1 a 12 dígitos.');
  return route;
 }
 const signedCents=n=>n<0?-R.centavos(-n):R.centavos(n);
 const sum=(list,fn)=>list.reduce((s,x)=>s+signedCents(fn(x)||0),0)/100;
 function normalizeDepositFolio(value){
  const folio=String(value??'').trim().toUpperCase();
  if(!folio||folio.length>80)throw new Error('Captura el folio de cada depósito (hasta 80 caracteres).');
  return folio;
 }
 function normalizeDeposits(items){
  if(!Array.isArray(items)||items.length>100)throw new Error('Captura hasta 100 depósitos por corte.');
  const seen=new Set();
  return items.map(d=>{
   const folio=normalizeDepositFolio(d.folio);
   if(seen.has(folio))throw new Error('El folio '+folio+' está repetido en este corte.');
   seen.add(folio);
   return {folio,monto:positive(d.monto)};
  });
 }
 const totalDeposits=items=>sum(items,d=>d.monto);
 function depositConflicts(state,group,folios){
  const requested=new Set(folios.map(normalizeDepositFolio));
  return state.closings.filter(c=>String(c.group)!==String(group)).flatMap(c=>(c.deposits||[])
   .filter(d=>requested.has(d.folio)).map(d=>({folio:d.folio,group:c.group,name:state.groups.find(g=>g.id===c.group)?.name||'Grupo',date:c.date})));
 }
 function openGroup(s,id){const g=s.groups.find(g=>g.id===Number(id));if(!g)throw new Error('Selecciona un grupo existente.');if(!g.open)throw new Error('El corte está cerrado; no admite modificaciones.');return g;}
 function summary(state,group){
  const s=normalize(state),ops=s.operations.filter(o=>o.group===group),pays=s.payments.filter(p=>p.group===group);
  const cashFromPayments=sum(pays,p=>R.conAbonos.includes(s.operations.find(o=>o.sale===p.sale)?.tipo)?p.amount:0);
  const cashFromOperations=sum(ops,o=>!R.informativos.includes(o.tipo)&&(!R.conAbonos.includes(o.tipo)||!s.payments.some(p=>p.sale===o.sale))?o.pagoCliente:0);
  const cobros=(signedCents(cashFromPayments)+signedCents(cashFromOperations))/100;
  // FrmArqueo, lines 170–296: auxiliary concepts differ from FrmPrincipal.
  let differenceCents=0;
  for(const d of s.differences.filter(d=>d.group===group)){
   const tipo=d.tipo,amount=R.centavos(d.amount),paid=R.centavos(d.paid);
   if(['Contado','Carton','Cartón'].includes(tipo))differenceCents+=paid;
   else if(tipo==='Bono en Efectivo')differenceCents-=paid;
   else if(tipo==='PXC'||tipo==='Garantía'||tipo.startsWith('Bono'))differenceCents+=paid-amount;
  }
  const commissions=sum(s.commissions.filter(c=>c.group===group&&c.paid&&(!c.paidGroup||c.paidGroup===group)),c=>c.amount);
  const overdue=sum(s.overdue.filter(c=>c.group===group&&(c.paid||c.paidAt)),c=>c.amount); // Sólo pagos confirmados.
  const recoveries=sum(s.recoveries.filter(c=>c.group===group),c=>c.amount);
  const enrollments=sum(s.enrollments.filter(c=>c.group===group),c=>c.amount);
  const differences=differenceCents/100;
  const totalCents=R.centavos(cobros)+differenceCents-R.centavos(commissions)-R.centavos(overdue)+R.centavos(recoveries)+R.centavos(enrollments);
  return {cobros,differences,commissions,overdue,recoveries,enrollments,total:totalCents/100};
 }
 function apply(state,command,meta){
  const s=normalize(state),{type,data={}}=command;
  const id=required(command.id,'Identificador de operación'),date=meta?.date||new Date().toISOString();
  if(s.commands.includes(id))return s;
  const record={id,group:Number(data.group),date};
  switch(type){
   case 'advisor.create':s.advisors.push({id,name:required(data.name,'Nombre del asesor'),routeNumber:data.routeNumber?routeNumber(data.routeNumber):null});break;
   case 'advisor.route':{
    const advisor=s.advisors.find(a=>a.id===data.advisor);
    if(!advisor)throw new Error('Selecciona un asesor existente.');
    advisor.routeNumber=routeNumber(data.routeNumber);break;
   }
   case 'group.create':{
    const advisor=s.advisors.find(a=>a.id===data.advisor);if(!advisor)throw new Error('Selecciona un asesor.');
    const name=required(data.name,'Nombre del grupo');
    if(s.groups.some(g=>g.name.toLowerCase()===name.toLowerCase()))throw new Error('Ya existe otro grupo con ese nombre.');
    s.groups.push({id:Math.max(0,...s.groups.map(g=>g.id))+1,name,advisor:advisor.id,open:true,special:!!data.special,date});break;
   }
   case 'group.rename':{
    const g=openGroup(s,data.group),name=required(data.name,'Nombre del grupo');
    if(s.groups.some(x=>x.id!==g.id&&x.name.toLowerCase()===name.toLowerCase()))throw new Error('Ya existe otro grupo con ese nombre.');g.name=name;break;
   }
   case 'sale.create':case 'sale.import':{
    const g=openGroup(s,data.group),original=required(data.folio,'Folio'),saleDate=required(data.date,'Fecha');
    const advisor=s.advisors.find(a=>a.id===g.advisor);
    const folio=type==='sale.import'?importFolio(original,advisor?.name??''):original;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)||Number.isNaN(Date.parse(saleDate))||new Date(saleDate).toISOString().slice(0,10)!==saleDate)throw new Error('Fecha inválida.');
    const amount=positive(data.amount),cancelledOn=type==='sale.import'?data.cancellation?.date:null;
    const prior=s.sales.find(x=>x.date===saleDate&&(x.folio===folio||
     (type==='sale.import'&&x.advisor===g.advisor&&x.folio===original)));
    if(prior){
     if(type!=='sale.import'||prior.advisor!==g.advisor||prior.amount!==amount)throw new Error('Ya existe ese folio en esa fecha.');
     if(cancelledOn)prior.cancelledOn??=cancelledOn;
    }else{
     s.sales.push({id:Math.max(0,...s.sales.map(x=>x.id))+1,folio,name:required(data.name,'Cliente'),amount,
      date:saleDate,advisor:g.advisor,basePaid:0,cancelledOn});
    }
    break;
   }
   case 'sale.attendance':{
    const g=openGroup(s,data.group),sale=s.sales.find(v=>v.id===Number(data.sale)),operation=s.operations.find(o=>o.sale===sale?.id);
    if(!sale||sale.advisor!==g.advisor||(operation?.group??g.id)!==g.id||sale.cancelledOn||operation?.saldo===0)
     throw new Error('El folio no está pendiente en este corte.');
    s.absences=s.absences.filter(a=>a.group!==g.id||a.sale!==sale.id);
    if(data.absent)s.absences.push({group:g.id,sale:sale.id,balance:operation?.saldo??sale.amount});
    break;
   }
   case 'difference.create':{
    openGroup(s,data.group);
    const tipo=required(data.tipo,'Concepto'),amount=money(data.amount),paid=money(data.paid);
    const types=['PXC','Garantía','Contado','Cartón','REGALO X VTA ESP','REGALO AUTORIZADO','CANCELACION N. CREDITO','DEVOLUCION N. CREDITO','Bono Invitada','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar','Bono de Casa','Bono en Efectivo'];
    if(!types.includes(tipo))throw new Error('Concepto inválido.');
    if(amount===0&&paid===0)throw new Error('Captura un monto o pago mayor a cero.');
    const d={...record,tipo,amount,paid,difference:(R.centavos(paid)-R.centavos(amount))/100,name:required(data.name,'Cliente'),folio:required(data.folio,'Folio'),notes:String(data.notes||'').trim()};s.differences.push(d);
    if(tipo==='Contado'){
     const commission=R.porcentajeEnPesos(paid,10);
     if(commission>0)s.commissions.push({...record,id:'difference-'+id,difference:id,name:d.name,folio:d.folio,amount:commission,tipo:'Contado',selected:true,paid:false});
    }break;
   }
   case 'recovery.create':case 'enrollment.create':case 'overdue.create':{
    openGroup(s,data.group);
    const row={...record,name:required(data.name,'Cliente'),amount:positive(data.amount),notes:String(data.notes||'')};
    if(type!=='enrollment.create')row.folio=required(data.folio,'Folio');
    if(type==='recovery.create'){
     row.month=required(data.month,'Mes').toUpperCase();row.originGroup=required(data.originGroup,'Grupo de origen');row.tipo=data.tipo;
     if(!['Consigna','Especial'].includes(row.tipo))throw new Error('Modalidad de recuperación inválida.');
     s.recoveries.push(row);
    }else if(type==='enrollment.create')s.enrollments.push(row);
    else{s.overdue.push({...row,paid:false,month:required(data.month,'Mes')});}break;
   }
   case 'commission.select':case 'commission.pay':case 'overdue.pay':{
    const list=type==='overdue.pay'?s.overdue:s.commissions,row=list.find(x=>x.id===data.id);
    if(!row)throw new Error('No existe la comisión.');openGroup(s,row.group);
    if(type==='commission.select'){if(row.paid)throw new Error('La comisión ya fue pagada.');row.selected=!row.selected;}
    else{if(row.paid)throw new Error('La comisión ya fue pagada.');row.paid=true;row.paidAt=date;}break;
   }
   case 'group.close':{
    const g=openGroup(s,data.group),report=summary(s,g.id);
    const gastos=(data.expenses||[]).map(e=>({concept:required(e.concept,'Concepto de gasto'),monto:positive(e.monto)}));
    const deposits=normalizeDeposits(data.deposits??[]);
    if(data.deposits===undefined&&money(data.deposit)>0)throw new Error('Registra cada depósito con su folio.');
    const matches=depositConflicts(s,g.id,deposits.map(d=>d.folio));
    if(matches.some(c=>!(data.depositConflicts||[]).some(a=>a.folio===c.folio&&String(a.group)===String(c.group))))
     throw new Error('Verifica los folios de depósito ya registrados en otros cortes.');
    const efectivo=money(data.cash),deposito=totalDeposits(deposits),totalGastos=sum(gastos,g=>g.monto);
    const esperado=(Math.round(report.total*100)-R.centavos(totalGastos))/100,totalEntregado=(R.centavos(efectivo)+R.centavos(deposito))/100;
    s.closings.push({...record,report,expenses:gastos,cash:efectivo,deposit:deposito,deposits,totalGastos,esperado,totalEntregado,difference:Math.round((esperado-totalEntregado)*100)/100});
    g.open=false;g.closedAt=date;break;
   }
   default:throw new Error('Operación desconocida.');
  }
  s.commands.push(id);s.audit.push({id,date,action:type,group:record.group||null});return s;
 }
 const api={normalize,openGroup,summary,apply,importFolio,normalizeDepositFolio,normalizeDeposits,totalDeposits,depositConflicts};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.AmorWorkflow=api;
})(globalThis);
