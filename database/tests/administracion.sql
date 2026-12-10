begin;
insert into app_private.sicar_instalacion(codigo_sha256,vence)
values (repeat('e',64),now()+interval '1 hour');
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
values ('f0000000-0000-4000-8000-000000000001','admin_pruebas@cuentas-sicar.invalid',now(),
  jsonb_build_object('sicar_administrada','v1','sicar_usuario','admin_pruebas','sicar_nombre','Administración',
    'sicar_rol','admin','sicar_codigo_sha256',repeat('e',64)));
set constraints all immediate;
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
values ('f0000000-0000-4000-8000-000000000002','operador_pruebas@cuentas-sicar.invalid',now(),
  jsonb_build_object('sicar_administrada','v1','sicar_usuario','operador_pruebas','sicar_nombre','Operador',
    'sicar_rol','usuario','sicar_actor','f0000000-0000-4000-8000-000000000001'));
set local role authenticated;
do $$
declare
  admin text:='f0000000-0000-4000-8000-000000000001';
  operador text:='f0000000-0000-4000-8000-000000000002';
  asesor bigint;
  asesor_nuevo bigint;
  origen bigint;
  destino bigint;
  borrable bigint;
  venta bigint;
  venta_retener bigint;
  contrato bigint;
  diferencia bigint;
  recuperacion bigint;
  comision bigint;
  atrasada bigint;
  abono uuid;
  datos_reabrir jsonb;
begin
  perform set_config('request.jwt.claim.sub',operador,true);
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'admin.tickets','{"enabled":true}');
    raise exception 'El operador pudo activar tickets.';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',admin,true);
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.tickets','{"enabled":true}');
  if not (public.sicar_estado()->>'ticketsEnabled')::boolean then
    raise exception 'La preferencia de tickets no está en el estado de la aplicación.';
  end if;
  asesor:=(public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Asesor pruebas admin"}')->>'id')::bigint;
  origen:=(public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Origen admin','advisor',asesor))->>'id')::bigint;
  destino:=(public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Destino admin','advisor',asesor))->>'id')::bigint;
  borrable:=(public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Borrable admin','advisor',asesor))->>'id')::bigint;
  venta:=(public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',origen,'name','Persona admin','folio','ACT-1','date','2026-11-01','amount',600))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',origen,'sale',venta,'version',null,'tipo','Especial','aplicado',600,'method','Efectivo','pago',100));
  select id into strict abono from public.abonos where id_venta=venta;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',origen,'sale',venta,'version',(select version from public.cobranzas where id_venta=venta),
    'tipo','Especial','method','Efectivo','pago',500,'creditNoteFolio','NC-ADMIN'));
  select c.id into strict comision from public.comisiones_pago c join public.cobranzas o on o.id=c.id_cobranza where o.id_venta=venta;
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.pay',jsonb_build_object('id',comision));
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.group.move',jsonb_build_object(
    'kind','payment','id',abono,'group',origen,'target',destino));
  if (select id_grupo from public.cobranzas where id_venta=venta) is distinct from origen
    or (select id_grupo from public.abonos where id=abono) is distinct from destino then
    raise exception 'Al mover un abono anterior se cambió el corte del cobro completo.';
  end if;

  contrato:=(public.sicar_ejecutar(gen_random_uuid(),'enrollment.create',jsonb_build_object(
    'name','Contrato admin','amount',20,'group',destino))->>'id')::bigint;
  diferencia:=(public.sicar_ejecutar(gen_random_uuid(),'difference.create',jsonb_build_object(
    'name','Garantía admin','tipo','Garantía','amount',20,'paid',0,'folio','GAR-1','group',destino))->>'id')::bigint;
  recuperacion:=(public.sicar_ejecutar(gen_random_uuid(),'recovery.create',jsonb_build_object(
    'name','Recuperación admin','tipo','Especial','amount',25,'folio','REC-1','month','NOV','originGroup','Origen','group',destino))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.record.edit',jsonb_build_object(
    'id',recuperacion,'kind','recoveries','name','Recuperación editada','amount',30,'concept','Especial',
    'folio','REC-1','debt',100,'balance',70,'date','2026-12-08'));
  if (select saldo_restante from public.recuperaciones where id=recuperacion)<>70 then raise exception 'No se guardó el saldo.'; end if;

  perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',destino,'cash',130,'deposit',0,
    'expenses',jsonb_build_array(jsonb_build_object('concept','Gasto', 'monto',5))));
  if (select importe_corte from public.arqueos where id_grupo=destino)<>130 then
    raise exception 'El abono movido no formó parte del arqueo de destino.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.record.edit',jsonb_build_object(
    'id',contrato,'kind','enrollments','name','Contrato editado','amount',35,'date','2026-12-08'));
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.record.delete',
    jsonb_build_object('id',diferencia,'kind','differences','confirmation','ELIMINAR'));
  if (select importe_corte from public.arqueos where id_grupo=destino)<>165 then
    raise exception 'No se recalculó el arqueo cerrado tras las correcciones.';
  end if;

  perform public.sicar_ejecutar(gen_random_uuid(),'admin.record.edit',jsonb_build_object(
    'id',comision,'kind','commissions','name','Persona admin','amount',60,'percent',10,'concept','Especial','date','2026-12-08','paidAt',''));
  if (select pagada from public.comisiones_pago where id=comision) then raise exception 'No regresó a pendiente.'; end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.batch_select',jsonb_build_object(
    'group',borrable,'arrears',true,'selected',true,'ids',jsonb_build_array(comision)));
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.batch_pay',jsonb_build_object(
    'group',borrable,'arrears',true,'rows',jsonb_build_array(jsonb_build_object('id',comision,'amount',60))));
  select id into strict atrasada from public.comisiones_atrasadas where id_comision_pago=comision;
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.record.edit',jsonb_build_object(
    'id',atrasada,'kind','overdue','name','Persona editada','folio','ACT-1 CORREGIDO','amount',65,
    'date','2026-12-08T12:15:00','paidAt','2026-12-09T13:24:05'));
  if not exists(select 1 from public.comisiones_atrasadas where id=atrasada and monto=65 and folio='ACT-1 CORREGIDO'
    and fecha='2026-12-08 18:15:00+00')
    or not exists(select 1 from public.comisiones_pago where id=comision and monto=65 and fecha_pago='2026-12-09 19:24:05+00' and pagada) then
    raise exception 'La corrección del pago atrasado no sincronizó la comisión ni la hora.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.record.delete',jsonb_build_object(
    'id',atrasada,'kind','overdue','confirmation','ELIMINAR'));
  if exists(select 1 from public.comisiones_atrasadas where id=atrasada)
    or not exists(select 1 from public.comisiones_pago where id=comision and not pagada and id_grupo_pago is null)
    or (select pago_promotora from public.cobranzas where id_venta=venta) then
    raise exception 'Eliminar el pago atrasado no devolvió la comisión a pendiente.';
  end if;

  venta_retener:=(public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',borrable,'name','Conservar venta','folio','ORIG-2','date','2026-11-02','amount',300))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',borrable,'sale',venta_retener,'version',null,'tipo','Especial','aplicado',300,'method','Efectivo','pago',100));
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.group.remove',jsonb_build_object('group',borrable,'confirmation','Borrable admin'));
  if exists(select 1 from public.grupos where id=borrable)
    or exists(select 1 from public.cobranzas where id_venta=venta_retener)
    or not exists(select 1 from public.ventas where id=venta_retener) then
    raise exception 'Eliminar grupo no conservó correctamente los folios originales.';
  end if;
  datos_reabrir:=jsonb_build_object('group',destino,'closedAt',(select cerrado_en from public.grupos where id=destino));
  perform set_config('request.jwt.claim.sub',operador,true);
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'admin.group.reopen',datos_reabrir);
    raise exception 'El operador pudo reabrir el corte.';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',admin,true);
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.group.reopen',datos_reabrir);
  if not exists(select 1 from public.grupos where id=destino and abierto and cerrado_en is null)
    or exists(select 1 from public.arqueos where id_grupo=destino)
    or exists(select 1 from public.gastos_arqueo where id_grupo=destino)
    or not exists(select 1 from public.abonos where id_grupo=destino and id=abono)
    or not exists(select 1 from public.auditoria where id_grupo=destino and accion='admin.group.reopen'
      and jsonb_array_length(antes->'gastos')=1) then
    raise exception 'Reabrir el corte no conservó los movimientos y el historial de cierre.';
  end if;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'admin.advisor.remove',jsonb_build_object('advisor',asesor));
    raise exception 'Se eliminó un asesor con grupos.';
  exception when object_not_in_prerequisite_state then null; end;
  asesor_nuevo:=(public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Asesor sin movimientos","routeNumber":"017"}')->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'admin.advisor.remove',jsonb_build_object('advisor',asesor_nuevo));
  if exists(select 1 from public.asesores where id=asesor_nuevo) then raise exception 'No eliminó el asesor sin movimientos.'; end if;
end;
$$;
rollback;
