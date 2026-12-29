-- Correcciones administrativas de un corte sin borrar ni reabrir su arqueo.
-- Reutiliza el cálculo y las reglas de cobranza que ya están instalados.
do $patch$
declare f text;
begin
 select pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure) into f;
 if position('admin_cut_editor' in f)>0 then return; end if;
 if position('  clave_bono text;' in f)=0 or position('    if not grupo.abierto then' in f)=0 then
   raise exception 'La función de cobranza cambió; revisar antes de migrar';
 end if;
 f:=replace(f,'  clave_bono text;', '  clave_bono text;
  admin_cut_editor boolean := accion=''cobro.corregir'' and coalesce(datos->>''cutEditor''=''true'',false);
  corte_afectado bigint;');
 f:=replace(f,'  select o.* into resultado_guardado', $s$  if admin_cut_editor and (perfil.rol<>'admin' or length(btrim(coalesce(datos->>'reason',''))) not between 1 and 300) then
    raise exception using message='La edición de corte requiere administrador y motivo.',errcode='42501';
  end if;
  select o.* into resultado_guardado$s$);
 f:=replace(f,'    if not grupo.abierto then','    if not grupo.abierto and not admin_cut_editor then');
 f:=replace(f,'      datos_calculo := datos;', $s$      if admin_cut_editor then
        if datos->>'group' is distinct from grupo.id::text or venta.cancelada_el is not null then
          raise exception using message='El cobro no pertenece a este corte o está cancelado.',errcode='42501';
        end if;
        if exists(select 1 from public.comisiones_pago c where c.id_cobranza=anterior.id and c.pagada) then
          raise exception using message='Primero devuelve a pendiente la comisión pagada de este folio.',errcode='55000';
        end if;
        if modalidad is distinct from anterior.tipo and exists(select 1 from public.abonos a where a.id_venta=venta.id and a.id_grupo<>grupo.id) then
          raise exception using message='Este folio tiene abonos en otros cortes; no se puede cambiar su modalidad.',errcode='55000';
        end if;
      end if;
      datos_calculo := datos;$s$);
 f:=replace(f,'  respuesta := coalesce(respuesta,', $s$  if admin_cut_editor then
    for corte_afectado in select grupo.id union select a.id_grupo from public.abonos a where a.id_venta=venta.id loop
      perform app_private.sicar_actualizar_arqueo(corte_afectado);
    end loop;
    despues := coalesce(despues,'{}'::jsonb)||jsonb_build_object('motivo',btrim(datos->>'reason'));
  end if;
  respuesta := coalesce(respuesta,$s$);
 execute f;
end
$patch$;

create or replace function app_private.sicar_editar_corte(operacion uuid, accion text, datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $fn$
<<cmd>>
declare
 actor uuid := auth.uid();
 solicitud jsonb := jsonb_build_object('accion',accion,'datos',datos);
 recibo public.operaciones_idempotentes%rowtype;
 corte bigint := (datos->>'group')::bigint;
 clase text := datos->>'kind';
 accion_audit text := accion;
 motivo text := btrim(coalesce(datos->>'reason',''));
 borrar boolean := accion='admin.cut.delete';
 tabla text;
 registro bigint;
 antes jsonb;
 despues jsonb;
 previo jsonb;
 cierre_previo jsonb;
 cierre_nuevo jsonb;
 gastos_previos jsonb;
 gastos_nuevos jsonb;
 pago public.abonos%rowtype;
 cobro public.cobranzas%rowtype;
 cierre public.arqueos%rowtype;
 comision public.comisiones_pago%rowtype;
 diferencia public.diferencias%rowtype;
 importe numeric;
 nuevo_total numeric;
 total_gastos numeric := 0;
 gasto jsonb;
 ajustes jsonb;
 metodo text;
begin
 if actor is null or operacion is null or jsonb_typeof(datos) is distinct from 'object' or octet_length(datos::text)>50000 then
   raise exception using message='Datos inválidos.',errcode='22023';
 end if;
 perform pg_advisory_xact_lock(747691386210128122);
 perform 1 from public.perfiles p where p.id=actor and p.activo and p.rol='admin' for share;
 if not found then raise exception using message='Solo un administrador puede editar un corte.',errcode='42501'; end if;
 select * into recibo from public.operaciones_idempotentes o where o.id=operacion;
 if found then
   if recibo.id_usuario<>actor or recibo.resultado->'solicitud' is distinct from solicitud then
     raise exception using message='El identificador ya corresponde a otra operación.',errcode='22023';
   end if;
   return recibo.resultado->'respuesta';
 end if;
 if accion not in ('admin.cut.edit','admin.cut.delete') or length(motivo) not between 1 and 300 then
   raise exception using message='Escribe el motivo de la corrección (1 a 300 caracteres).',errcode='22023';
 end if;
 if borrar and datos->>'confirmation' is distinct from 'ELIMINAR' then
   raise exception using message='Confirma la eliminación.',errcode='22023';
 end if;
 perform 1 from public.grupos g where g.id=corte for update;
 if not found then raise exception using message='Selecciona un corte existente.',errcode='22023'; end if;
 select to_jsonb(a) into cierre_previo from public.arqueos a where a.id_grupo=corte;

 if clase='collection' and not borrar then
   select c.* into cobro from public.cobranzas c where c.id=(datos->>'id')::bigint and c.id_grupo=corte for update;
   if not found then raise exception using message='El cobro no pertenece al corte.',errcode='42501'; end if;
   perform app_private.sicar_ejecutar(operacion,'cobro.corregir',
     datos||jsonb_build_object('sale',cobro.id_venta,'cutEditor',true));
   select h.antes,h.despues into antes,despues from public.auditoria h where h.id_operacion=operacion;

 elsif clase='payment' then
   select a.* into pago from public.abonos a where a.id=(datos->>'id')::uuid and a.id_grupo=corte for update;
   if not found then raise exception using message='El abono no pertenece al corte.',errcode='42501'; end if;
   select c.* into cobro from public.cobranzas c where c.id_venta=pago.id_venta for update;
   if not found or exists(select 1 from public.ventas v where v.id=pago.id_venta and v.cancelada_el is not null) then
     raise exception using message='El cobro no está disponible o está cancelado.',errcode='55000';
   end if;
   if cobro.version is distinct from (datos->>'version')::bigint or pago.monto is distinct from (datos->>'expectedAmount')::numeric then
     raise exception using message='El abono cambió. Recarga antes de editar.',errcode='40001';
   end if;
   antes:=jsonb_build_object('abono',to_jsonb(pago),'cobranza',to_jsonb(cobro),
     'comision',(select to_jsonb(c) from public.comisiones_pago c where c.id_cobranza=cobro.id));
   importe:=case when borrar then 0 else
     (case when pago.monto<0 then -1 else 1 end)*app_private.sicar_importe(datos->>'amount') end;
   metodo:=coalesce(datos->>'method',pago.forma_pago);
   if metodo not in ('Efectivo','Transferencia','Tarjeta') then raise exception using message='Forma de pago inválida.',errcode='22023'; end if;
   if importe<>pago.monto then
     if cobro.tipo not in ('Consigna','Especial','Especial/Consigna','Especial 60%','Promotora 50%')
       or cobro.pago_cliente is distinct from (select coalesce(sum(a.monto),0) from public.abonos a where a.id_venta=pago.id_venta) then
       raise exception using message='Este historial no coincide con el cobro. Corrige el cobro completo.',errcode='55000';
     end if;
     nuevo_total:=cobro.pago_cliente+importe-pago.monto;
     if nuevo_total<0 or nuevo_total>cobro.pago_cliente+cobro.saldo then
       raise exception using message='El pago corregido excede el saldo o queda negativo.',errcode='22023';
     end if;
     ajustes:=jsonb_build_object('group',cobro.id_grupo,'sale',cobro.id_venta,'version',cobro.version,
       'tipo',cobro.tipo,'nota',cobro.nota_credito,'aplicado',cobro.monto_base,'pase',cobro.pase_cambio,
       'consigna',cobro.monto_consigna_mixta,'especial',cobro.monto_especial_mixta,'pago',nuevo_total,
       'method',metodo,'notes',cobro.observaciones,'creditNoteFolio',coalesce(nullif(datos->>'creditNoteFolio',''),cobro.folio_nota_credito),
       'cutEditor',true,'reason',motivo);
     perform app_private.sicar_ejecutar(operacion,'cobro.corregir',ajustes);
     if (select c.pago_cliente from public.cobranzas c where c.id=cobro.id) is distinct from nuevo_total then
       raise exception using message='La modalidad requiere otro total. Corrige el cobro completo.',errcode='22023';
     end if;
     -- La corrección original creó un movimiento por la diferencia. Se sustituye
     -- por la modificación exacta del abono seleccionado (incluso en otro corte).
     delete from public.abonos a where a.id_operacion=operacion;
   end if;
   if importe=0 then delete from public.abonos a where a.id=pago.id;
   else update public.abonos a set monto=importe,forma_pago=metodo,
      fecha=app_private.sicar_admin_fecha(datos->>'date',pago.fecha),
      observaciones=left(coalesce(datos->>'notes',pago.observaciones),300) where a.id=pago.id;
   end if;
   if importe=pago.monto then update public.cobranzas c set version=c.version+1 where c.id=cobro.id; end if;
   perform app_private.sicar_actualizar_arqueo(cobro.id_grupo);
   despues:=jsonb_build_object('abono',(select to_jsonb(a) from public.abonos a where a.id=pago.id),
     'cobranza',(select to_jsonb(c) from public.cobranzas c where c.id=cobro.id),
     'comision',(select to_jsonb(c) from public.comisiones_pago c where c.id_cobranza=cobro.id));

 elsif clase='closing' and not borrar then
   select a.* into cierre from public.arqueos a where a.id_grupo=corte for update;
   if not found then raise exception using message='Este corte aún no tiene arqueo.',errcode='55000'; end if;
   if cierre.efectivo is distinct from (datos->>'expectedCash')::numeric
     or cierre.deposito is distinct from (datos->>'expectedDeposit')::numeric
     or cierre.total_gastos is distinct from (datos->>'expectedExpenses')::numeric then
     raise exception using message='El arqueo cambió. Recarga antes de editar.',errcode='40001';
   end if;
   if jsonb_typeof(datos->'expenses') is distinct from 'array' or jsonb_array_length(datos->'expenses')>100 then
     raise exception using message='Lista de gastos inválida.',errcode='22023';
   end if;
   select coalesce(jsonb_agg(to_jsonb(g) order by g.id),'[]') into gastos_previos from public.gastos_arqueo g where g.id_arqueo=cierre.id;
   antes:=jsonb_build_object('arqueo',to_jsonb(cierre),'gastos',gastos_previos);
   delete from public.gastos_arqueo g where g.id_arqueo=cierre.id;
   for gasto in select value from jsonb_array_elements(datos->'expenses') loop
     importe:=app_private.sicar_importe(gasto->>'monto');
     if importe<=0 then raise exception using message='Cada gasto debe ser mayor a cero.',errcode='22023'; end if;
     insert into public.gastos_arqueo(id_arqueo,id_grupo,concepto,monto) values
       (cierre.id,corte,app_private.sicar_texto(gasto->>'concept','Concepto del gasto',200),importe);
     total_gastos:=total_gastos+importe;
   end loop;
   update public.arqueos a set efectivo=app_private.sicar_importe(datos->>'cash'),
      deposito=app_private.sicar_importe(datos->>'deposit'),total_gastos=cmd.total_gastos where a.id=cierre.id;
   -- Qualify local variable to avoid column ambiguity (see declaration label).
   perform app_private.sicar_actualizar_arqueo(corte);
   select coalesce(jsonb_agg(to_jsonb(g) order by g.id),'[]') into gastos_nuevos from public.gastos_arqueo g where g.id_arqueo=cierre.id;
   despues:=jsonb_build_object('arqueo',(select to_jsonb(a) from public.arqueos a where a.id=cierre.id),'gastos',gastos_nuevos);

 else
   tabla:=case clase when 'enrollments' then 'inscripciones' when 'commissions' then 'comisiones_pago'
     when 'overdue' then 'comisiones_atrasadas' when 'differences' then 'diferencias' when 'recoveries' then 'recuperaciones' end;
   if tabla is null or (borrar and clase='commissions') then raise exception using message='Acción inválida para este registro.',errcode='22023'; end if;
   registro:=(datos->>'id')::bigint;
   execute format('select to_jsonb(t) from public.%I t where t.id=$1 for update',tabla) into previo using registro;
   if previo is null or ((previo->>'id_grupo')::bigint is distinct from corte and
      not (clase='commissions' and coalesce((previo->>'id_grupo_pago')::bigint=corte,false))) then
     raise exception using message='El registro no pertenece a este corte.',errcode='42501';
   end if;
   if coalesce(previo->>'monto',previo->>'monto_otorgado',previo->>'monto_abono',previo->>'costo')::numeric
       is distinct from (datos->>'expectedAmount')::numeric then
     raise exception using message='El registro cambió. Recarga antes de editar.',errcode='40001';
   end if;
   if clase='commissions' and (previo->>'pagada')::boolean is distinct from (datos->>'expectedPaid')::boolean then
     raise exception using message='El estado de la comisión cambió. Recarga.',errcode='40001';
   end if;
   if clase='differences' then
     select c.* into comision from public.comisiones_pago c where c.id_diferencia=registro;
     if comision.pagada and (borrar or (datos->>'payment')::numeric is distinct from (previo->>'pago')::numeric or datos->>'concept' is distinct from previo->>'tipo') then
       raise exception using message='Primero devuelve a pendiente la comisión pagada de esta diferencia.',errcode='55000';
     end if;
   end if;
   if clase='commissions' and previo->>'pagada'='false' then
     if nullif(datos->>'paidAt','') is not null then raise exception using message='Paga una comisión pendiente desde Comisiones.',errcode='22023'; end if;
     antes:=previo;
     if (datos->>'percent')::integer not between 0 and 100 then raise exception using message='Porcentaje inválido.',errcode='22023'; end if;
     update public.comisiones_pago c set monto=app_private.sicar_importe(datos->>'amount'),
       cliente_nombre=app_private.sicar_texto(datos->>'name','Cliente'),concepto=app_private.sicar_texto(datos->>'concept','Concepto'),
       porcentaje=(datos->>'percent')::integer,fecha_generacion=app_private.sicar_admin_fecha(datos->>'date',c.fecha_generacion)
       where c.id=registro returning to_jsonb(c) into despues;
   else
     perform app_private.sicar_admin_operar(operacion,case when borrar then 'admin.record.delete' else 'admin.record.edit' end,datos);
     select h.antes,h.despues into antes,despues from public.auditoria h where h.id_operacion=operacion;
   end if;
   if not borrar and clase='recoveries' then
     if nullif(datos->>'month','') is not null and datos->>'month' !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
       raise exception using message='Mes inválido.',errcode='22023';
     end if;
     update public.recuperaciones r set mes=coalesce(nullif(datos->>'month',''),r.mes),
       grupo_origen=coalesce(nullif(btrim(datos->>'originGroup'),''),r.grupo_origen)
       where r.id=registro returning to_jsonb(r) into despues;
   elsif not borrar and clase='overdue' and previo->>'id_comision_pago' is null then
     if nullif(datos->>'month','') is not null and datos->>'month' !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
       raise exception using message='Mes inválido.',errcode='22023';
     end if;
     update public.comisiones_atrasadas r set mes=coalesce(nullif(datos->>'month',''),r.mes)
       where r.id=registro returning to_jsonb(r) into despues;
   end if;
   if clase='differences' and not borrar then
     update public.diferencias d set observaciones=left(coalesce(datos->>'notes',d.observaciones),300)
       where d.id=registro returning to_jsonb(d) into despues;
     select d.* into diferencia from public.diferencias d where d.id=registro;
     if not coalesce(comision.pagada,false) then
       if diferencia.tipo='Contado' and round(diferencia.pago/10)>0 then
         insert into public.comisiones_pago as c(id_grupo,id_diferencia,cliente_nombre,concepto,monto,porcentaje,preseleccionada)
         values(corte,registro,diferencia.cliente_nombre,'Contado',round(diferencia.pago/10),10,true)
         on conflict(id_diferencia) where id_diferencia is not null do update set monto=excluded.monto,cliente_nombre=excluded.cliente_nombre where not c.pagada;
       else delete from public.comisiones_pago c where c.id_diferencia=registro and not c.pagada; end if;
     end if;
     antes:=jsonb_build_object('registro',antes,'comision',to_jsonb(comision));
     despues:=jsonb_build_object('registro',despues,'comision',(select to_jsonb(c) from public.comisiones_pago c where c.id_diferencia=registro));
   end if;
 end if;
 perform app_private.sicar_actualizar_arqueo(corte);
 select to_jsonb(a) into cierre_nuevo from public.arqueos a where a.id_grupo=corte;
 antes:=jsonb_build_object('registro',antes,'arqueo',cierre_previo);
 despues:=jsonb_build_object('registro',despues,'arqueo',cierre_nuevo,'motivo',motivo,'tipo_registro',clase);
 -- Nested actions are atomic and use the same idempotency key. Replace their
 -- audit/receipt with the complete administrative change, not a second entry.
 update public.auditoria h set accion=cmd.accion_audit,id_grupo=corte,antes=cmd.antes,despues=cmd.despues where h.id_operacion=operacion;
 if not found then
   insert into public.auditoria(id_usuario,id_grupo,accion,antes,despues,id_operacion) values(actor,corte,accion,antes,despues,operacion);
 end if;
 insert into public.operaciones_idempotentes as o(id,id_usuario,resultado)
 values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',jsonb_build_object('guardado',true)))
 on conflict(id) do update set resultado=excluded.resultado;
 return jsonb_build_object('guardado',true);
end
$fn$;
revoke all on function app_private.sicar_editar_corte(uuid,text,jsonb) from public,anon;
grant execute on function app_private.sicar_editar_corte(uuid,text,jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.sicar_ejecutar(operacion uuid, accion text, datos jsonb)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select case
    when accion in ('admin.cut.edit','admin.cut.delete') then app_private.sicar_editar_corte(operacion,accion,datos)
    when accion in ('admin.tickets','admin.advisor.remove','admin.group.reopen','admin.group.remove','admin.group.move','admin.record.edit','admin.record.delete') then
      app_private.sicar_admin_operar(operacion,accion,datos)
    when accion='operation.reset' then app_private.sicar_reiniciar_operacion(operacion,datos)
    when accion='group.create' then app_private.sicar_crear_o_usar_grupo(operacion,datos)
    when accion='advisor.route' or (accion='advisor.create' and datos ? 'routeNumber') then
      app_private.sicar_guardar_ruta_asesor(operacion,accion,datos)
    when accion='sale.import' then
      app_private.sicar_importar_con_cancelaciones(operacion,datos)
    when accion='commission.mark' then app_private.sicar_marcar_comision(operacion,datos)
    when accion in ('commission.batch_select','commission.batch_pay') then app_private.sicar_gestionar_comisiones(operacion,accion,datos)
    else app_private.sicar_ejecutar(operacion,accion,datos)
  end;
$function$

