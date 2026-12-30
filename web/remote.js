'use strict';
(function () {
  let client = null;
  let role = null;
  let demonstration = null;
  let generation = 0;
  let saving = false;
  let snapshot = null;
  let incrementalAvailable = true;
  const retryKeys = new Map();
  // Keep provider-specific technical errors out of user-facing messages.
  const userMessage = (message, fallback) => !message || /supabase/i.test(message) ? fallback : message;

  function fromServer(rows) {
    const groups = rows.groups.map(g => ({id:g.id, name:g.nombre, advisor:String(g.id_asesor),
      open:g.abierto, special:g.comision_especial, date:g.creado_en, closedAt:g.cerrado_en,closedBy:g.cerrado_por}));
    const collectionBySale = new Map(rows.collections.map(c => [c.id_venta, c]));
    const collectionById = new Map(rows.collections.map(c => [c.id, c]));
    const differenceById = new Map(rows.differences.map(d => [d.id, d]));
    const saleById = new Map(rows.sales.map(v => [v.id, v]));
    const groupIndex = new Map(groups.map((group, index) => [group.id, index]));
    const expensesByClose = new Map();
    for (const expense of rows.expenses) {
      if (!expensesByClose.has(expense.id_arqueo)) expensesByClose.set(expense.id_arqueo, []);
      expensesByClose.get(expense.id_arqueo).push({concept:expense.concepto,monto:expense.monto});
    }
    return AmorWorkflow.normalize({
      groups,ticketsEnabled:!!rows.ticketsEnabled, advisors:rows.advisors.map(a => ({id:String(a.id),name:a.nombre,routeNumber:a.numero_ruta})),
      sales:rows.sales.map(v => {
        const c = collectionBySale.get(v.id);
        const route=groupIndex.get(c?.id_grupo??v.id_grupo_informativo)??-1;
        return {id:v.id,route,advisor:String(v.id_asesor),
          date:v.fecha,folio:v.folio,name:v.cliente_nombre,amount:v.monto,cancelledOn:v.cancelada_el,importGroup:v.id_grupo_importacion,
          informative:v.diferencias_informativas??[],informativeGroup:v.id_grupo_informativo,informativeAt:v.informativo_asignado_en};
      }),
      absences:(rows.absences??[]).map(a=>({group:a.id_grupo,sale:a.id_venta,balance:a.saldo})),
      operations:rows.collections.map(c => {
        const amount = saleById.get(c.id_venta)?.monto || 0;
        return {id:c.id, sale:c.id_venta, group:c.id_grupo, revision:c.version, date:c.creado_en,
          tipo:c.tipo, monto:amount, nota:c.nota_credito, creditNoteFolio:c.folio_nota_credito,montoBase:c.monto_base, montoNeto:c.monto_neto,
          pagoCliente:c.pago_cliente, saldo:c.saldo ?? Math.max(0,c.monto_base-c.pago_cliente-c.ganancia_vendedora-c.ajuste),
          pase:c.pase_cambio, ajuste:c.ajuste, gananciaVendedora:c.ganancia_vendedora,
          porcentajeGanancia:c.porcentaje_ganancia, comisionPromotora:c.comision_promotora, notes:c.observaciones,
          comisionEsperaLiquidacion:c.comision_espera_liquidacion,
          input:{consigna:c.monto_consigna_mixta,especial:c.monto_especial_mixta}};
      }),
      payments:rows.payments.map(p => ({id:p.id,sale:p.id_venta,group:p.id_grupo,amount:p.monto,
        date:p.fecha,method:p.forma_pago,notes:p.observaciones,correction:p.es_correccion,tipo:p.tipo_cobro})),
      commissions:rows.commissions.map(c => ({id:String(c.id),group:c.id_grupo,sale:collectionById.get(c.id_cobranza)?.id_venta,
        name:c.cliente_nombre,collection:c.id_cobranza,folio:c.folio_pendiente||differenceById.get(c.id_diferencia)?.folio,difference:c.id_diferencia,pending:c.id_pendiente,
        amount:c.monto,tipo:c.concepto,percent:c.porcentaje,paidGroup:c.id_grupo_pago,
        paid:c.pagada,selected:c.preseleccionada,paidAt:c.fecha_pago,date:c.fecha_generacion})),
      differences:rows.differences.map(d => ({id:String(d.id),group:d.id_grupo,date:d.fecha,folio:d.folio,
        name:d.cliente_nombre,tipo:d.tipo,amount:d.monto_otorgado,paid:d.pago,difference:d.diferencia,notes:d.observaciones,bonus:d.clave_bono})),
      recoveries:rows.recoveries.map(r => ({id:String(r.id),group:r.id_grupo,date:r.fecha,folio:r.folio,debt:r.total_deuda,balance:r.saldo_restante,
        name:r.cliente_nombre,tipo:r.tipo,amount:r.monto_abono,month:r.mes,originGroup:r.grupo_origen,pending:r.id_pendiente,method:r.forma_pago_pendiente,notes:r.observaciones_pendiente})),
      enrollments:rows.enrollments.map(i => ({id:String(i.id),group:i.id_grupo,date:i.fecha,name:i.cliente_nombre,amount:i.costo})),
      overdue:rows.overdue.map(c => ({id:String(c.id),group:c.id_grupo,date:c.fecha,folio:c.folio,
        name:c.cliente_nombre,amount:c.monto,month:c.mes,paid:!!c.fecha_pago,paidAt:c.fecha_pago,linkedCommission:c.id_comision_pago})),
      closings:rows.closings.map(a => ({id:String(a.id),group:a.id_grupo,date:a.fecha,report:a.resumen,
        cash:a.efectivo,deposit:a.deposito,deposits:a.depositos??null,totalGastos:a.total_gastos,totalEntregado:a.total_entregado,
        esperado:a.importe_corte-a.total_gastos,difference:a.diferencia,expenses:expensesByClose.get(a.id)||[]})),
      audit:rows.audit.map(a => ({id:a.id,date:a.fecha,group:a.id_grupo,actor:a.id_usuario,action:a.accion,
        before:a.antes,after:a.despues})),
      assignments:rows.assignments,bonusPlans:rows.bonusPlans
    });
  }

  function display(next, resetFilters = false) {
    ledger = next;
    payments = ledger.payments;
    syncCatalogs();
    if(resetFilters||!workGroup()){
      activeGroupId=role==='usuario'?null:ledger.groups.find(g=>g.open)?.id??null;
    }
    if(workAdvisorId&&!ledger.advisors.some(a=>a.id===workAdvisorId)){
      workAdvisorId=null;
    }
    if (resetFilters) {
      query = '';
      routeFilter = '';
      collectionRouteFilter = '';
      collectionGroupFilter = '';
      collectionPage = 1;
      statusFilter = '';
      collectionFrom = '';
      collectionTo = '';
      cutGroup = activeGroupId??ledger.groups[0]?.id;
    }
    render();
  }

  function unpack(blocks) {
    const rows = {};
    for (const [key, [, value]] of blocks) {
      const [section, block] = key.split(':');
      if (block === undefined) {
        rows[section] = value;
      } else {
        rows[section] ??= [];
        for (const row of value) rows[section].push(row);
      }
    }
    const compareDate = (a, b) => a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0;
    rows.sales.sort((a,b) => compareDate(b,a) || b.id-a.id);
    rows.payments.sort((a,b) => compareDate(a,b) || a.id.localeCompare(b.id));
    for (const section of ['collections','commissions','differences','recoveries','enrollments','overdue','audit','expenses','closings']) {
      rows[section].sort((a,b) => a.id-b.id);
    }
    return rows;
  }

  async function read(connection, previous) {
    const message = 'No se pudo cargar la operación de SICAR Cobranza. Revisa la conexión y vuelve a intentarlo.';
    if (incrementalAvailable) {
      const known = Object.fromEntries(Array.from(previous ?? [], ([key, [hash]]) => [key, hash]));
      const {data, error} = await connection.rpc('sicar_estado_incremental',{conocidos:known});
      if (!error && data) {
        const changes = Object.entries(data.blocks);
        if (previous && !changes.length && !data.removed.length) return null;
        const blocks = new Map(previous);
        for (const key of data.removed) blocks.delete(key);
        for (const [key, block] of changes) blocks.set(key, block);
        return {blocks, state:fromServer(unpack(blocks))};
      }
      if (error?.code !== 'PGRST202') throw new Error(message);
      incrementalAvailable = false;
    }
    const {data, error} = await connection.rpc('sicar_estado');
    if (error || !data) throw new Error(message);
    return {blocks:null, state:fromServer(data)};
  }

  function show(next, resetFilters = false) {
    if (next) {
      snapshot = next;
      display(next.state, resetFilters);
    } else if (resetFilters) {
      display(ledger, true);
    }
  }

  async function activate(connection, nextRole, isCurrent) {
    const ticket = generation;
    const firstLiveLoad = client === null;
    const resetFilters = firstLiveLoad || role !== nextRole;
    const previous = resetFilters ? null : snapshot;
    const next = resetFilters || !saving ? await read(connection, previous?.blocks) : null;
    if (ticket !== generation || !isCurrent()) return false;
    if (firstLiveLoad) demonstration = ledger;
    if (!firstLiveLoad && resetFilters) {
      generation++;
      saving = false;
      retryKeys.clear();
    }
    if (resetFilters) {resetWorkspace();if(typeof resetAuditPage==='function')resetAuditPage();}
    client = connection;
    role = nextRole;
    if (resetFilters || (!saving && snapshot === previous)) show(next, resetFilters);
    if(firstLiveLoad&&role==='admin'&&location.hash.split('?')[0]==='#usuarios')navigate();
    return true;
  }

  function leave() {
    generation++;
    const previous = demonstration;
    client = null;
    role = null;
    demonstration = null;
    saving = false;
    snapshot = null;
    incrementalAvailable = true;
    retryKeys.clear();
    resetWorkspace();
    if(typeof resetAuditPage==='function')resetAuditPage();
    if(typeof clearAdvisorCommission==='function')clearAdvisorCommission();
    if(typeof clearImportPreview==="function")clearImportPreview();
    if(typeof clearAdminUsers==="function")clearAdminUsers();
    if(typeof clearReportFilters==='function')clearReportFilters();
    resetCommissionView();
    const dialog=document.getElementById('operation-dialog');
    if(dialog?.open)dialog.close();
    dialog?.remove();
    activeSale=undefined;
    activeOperation=undefined;
    correctingOperation=false;
    if (previous) display(previous, true);
  }

  async function refresh() {
    if (!client || saving) return;
    const ticket = generation;
    const previous = snapshot;
    const next = await read(client, previous?.blocks);
    if (ticket === generation && !saving && snapshot === previous) show(next);
  }

  async function command(action, data) {
    if (!client) throw new Error('Inicia sesión para guardar.');
    if (saving) throw new Error('Hay otra operación en curso.');
    const connection = client;
    const ticket = generation;
    const signature = JSON.stringify([action,data]);
    const id = retryKeys.get(signature) || crypto.randomUUID();
    if (retryKeys.size >= 20) retryKeys.delete(retryKeys.keys().next().value);
    retryKeys.set(signature,id);
    saving = true;
    try {
      const request=action==='profile.set'
        ?connection.rpc('sicar_editar_perfil',{operacion:id,usuario_id:data.user,nombre:data.name,rol:data.role,activo:data.active==='true'})
        :connection.rpc(action.startsWith('pending.')?'sicar_pendientes_operar':'sicar_ejecutar',{operacion:id,accion:action,datos:data});
      const {data:result,error}=await request;
      if (ticket !== generation) throw new Error('La sesión cambió.');
      if (error) {
        if (/^[0-9A-Z]{5}$/.test(error.code || '') && !error.code.startsWith('08')) retryKeys.delete(signature);
        const message = /^[0-9A-Z]{5}$/.test(error.code || '')
          ? userMessage(error.message,'No se pudo completar la operación. Revisa la conexión y vuelve a intentarlo.') : 'No se recibió confirmación. Vuelve a enviar los mismos datos para comprobar el guardado.';
        throw new Error(message);
      }
      try {
        const next = await read(connection, snapshot?.blocks);
        if (ticket !== generation) throw new Error('La sesión cambió.');
        if(action==='operation.reset'){
          clearImportPreview();
          clearReportFilters();
          resetCommissionView();
          resetPendingWorkspace();
        }
        show(next,action==='operation.reset');
      } catch {
        throw new Error('El sistema confirmó el guardado. Reintenta con los mismos datos para actualizar la pantalla.');
      }
      retryKeys.delete(signature);
      return result;
    } finally {
      if (ticket === generation) saving = false;
    }
  }

  async function users() {
    const connection = client;
    const ticket = generation;
    if (role !== 'admin') throw new Error('Esta consulta requiere acceso de administrador.');
    const {data,error} = await connection.from('perfiles').select('id,usuario,nombre,rol,activo').order('usuario');
    if (ticket !== generation) return [];
    if (error) throw new Error(userMessage(error.message,'No se pudo consultar las cuentas. Intenta de nuevo.'));
    return data;
  }

  async function auditPage({group,action,from,to,offset=0}){
    if(!client)throw new Error('Inicia sesión para consultar.');
    const ticket=generation,advisor=workAdvisorId;
    let query=client.from('auditoria').select('id,fecha,accion,id_grupo,id_usuario,antes,despues,autor:perfiles!auditoria_id_usuario_fkey(nombre,usuario)',{count:'exact'});
    if(role!=='admin'){
      const ids=workGroups().map(g=>g.id);
      if(!ids.length)return {entries:[],count:0};
      query=query.in('id_grupo',ids);
    }
    if(group)query=query.eq('id_grupo',group);
    if(action)query=query.eq('accion',action);
    if(from)query=query.gte('fecha',from+'T00:00:00-06:00');
    if(to)query=query.lt('fecha',new Date(Date.parse(to+'T00:00:00-06:00')+86400000).toISOString());
    const {data,error,count}=await query.order('id',{ascending:false}).range(offset,offset+99);
    if(ticket!==generation||advisor!==workAdvisorId)throw new Error('El contexto de trabajo cambió.');
    if(error)throw new Error(userMessage(error.message,'No se pudo consultar la bitácora. Intenta de nuevo.'));
    return {entries:data.map(a=>({id:a.id,date:a.fecha,group:a.id_grupo,actor:a.id_usuario,actorName:a.autor?.nombre||a.autor?.usuario||null,actorUsername:a.autor?.usuario||null,action:a.accion,before:a.antes,after:a.despues})),count};
  }

  async function advisorCommission(group) {
    if (!client || role!=='admin') throw new Error('Esta consulta requiere acceso de administrador.');
    const ticket=generation;
    const {data,error}=await client.rpc('sicar_comision_asesor',{grupo:group});
    if(ticket!==generation||role!=='admin')throw new Error('La sesión cambió.');
    if(error)throw new Error(userMessage(error.message,'No se pudo consultar la comisión. Intenta de nuevo.'));
    return data;
  }

  async function pendingRead(rpc,args){
    if(!client)throw new Error('Inicia sesión para consultar pendientes.');
    const ticket=generation,advisor=workAdvisorId;
    const {data,error}=await client.rpc(rpc,args);
    if(ticket!==generation||advisor!==workAdvisorId)throw new Error('El contexto de trabajo cambió.');
    if(error)throw new Error(userMessage(error.message,'No se pudieron consultar los pendientes. Intenta de nuevo.'));
    if(data==null)throw new Error('No se recibió la información de pendientes.');
    return data;
  }
  function pendingList({advisor,query,status,group,page}){
    return pendingRead('sicar_pendientes_lista',{asesor:advisor?Number(advisor):null,busqueda:query,estado:status,grupo:group,pagina:page});
  }
  function pendingPreview(advisor,rows){
    return pendingRead('sicar_pendientes_previsualizar',{asesor:Number(advisor),filas:rows});
  }
  function pendingHistory(id){
    return pendingRead('sicar_pendiente_historial',{cuenta:Number(id)});
  }

  async function cutAdvisorCommission(group) {
    if(!client)throw new Error('Inicia sesión para descargar el corte.');
    const ticket=generation,advisor=workAdvisorId;
    const {data,error}=await client.rpc('sicar_comision_asesor_corte',{grupo:Number(group)});
    if(ticket!==generation||advisor!==workAdvisorId)throw new Error('El contexto de trabajo cambió.');
    if(error)throw new Error(userMessage(error.message,'No se pudo calcular la comisión del corte. Intenta de nuevo.'));
    if(!data||!['consigna','especial','total'].every(k=>typeof data[k]==='number'&&Number.isFinite(data[k])))throw new Error('No se recibió el cálculo del corte.');
    return {consigna:data.consigna,especial:data.especial,total:data.total};
  }

  async function verifyDeposits(group,folios){
    if(!client)throw new Error('Inicia sesión para verificar los folios.');
    const ticket=generation,advisor=workAdvisorId;
    const {data,error}=await client.rpc('sicar_consultar_depositos',{corte:Number(group),folios});
    if(ticket!==generation||advisor!==workAdvisorId)throw new Error('El contexto de trabajo cambió.');
    if(error)throw new Error(userMessage(error.message,'No se pudieron verificar los folios de depósito. Intenta de nuevo.'));
    if(!Array.isArray(data))throw new Error('No se recibió la verificación de los depósitos.');
    return data;
  }

  window.AmorRemote = {activate,leave,refresh,command,users,pendingList,pendingPreview,pendingHistory,advisorCommission,cutAdvisorCommission,auditPage,verifyDeposits,
    get live(){return client !== null;},get admin(){return role === 'admin';}};
})();
