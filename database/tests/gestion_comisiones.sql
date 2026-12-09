begin;
insert into app_private.sicar_instalacion(codigo_sha256,vence)
values (repeat('d',64),now()+interval '1 hour');
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
values ('f0000000-0000-4000-8000-000000000001','admin_gestion@cuentas-sicar.invalid',now(),
  jsonb_build_object('sicar_administrada','v1','sicar_usuario','admin_gestion','sicar_nombre','Administración',
    'sicar_rol','admin','sicar_codigo_sha256',repeat('d',64)));
set constraints all immediate;
set local role authenticated;
select set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000001',true);

do $$
declare
  asesor bigint;
  origen bigint;
  corte bigint;
  venta bigint;
  anterior public.comisiones_pago%rowtype;
  actual public.comisiones_pago%rowtype;
  resultado jsonb;
  pago uuid := gen_random_uuid();
  solicitud jsonb;
begin
  asesor := (public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Asesor de prueba"}')->>'id')::bigint;
  origen := (public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Grupo anterior','advisor',asesor))->>'id')::bigint;
  corte := (public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Grupo actual','advisor',asesor))->>'id')::bigint;
  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',origen,'name','Cliente de prueba','folio','A-001','date','2026-11-05','amount',2000))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',
    jsonb_build_object('group',origen,'sale',venta,'tipo','Consigna','method','Efectivo','creditNoteFolio','NC-PRUEBA','pago','2000'));
  select cp.* into strict anterior from public.comisiones_pago cp join public.cobranzas c on c.id=cp.id_cobranza where c.id_venta=venta;
  perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',origen,'cash',1000,'deposit',0));

  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',corte,'name','Cliente de prueba','folio','B-001','date','2026-11-06','amount',1000))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',
    jsonb_build_object('group',corte,'sale',venta,'tipo','Especial','method','Efectivo','creditNoteFolio','NC-PRUEBA','pago','1000'));
  select cp.* into strict actual from public.comisiones_pago cp join public.cobranzas c on c.id=cp.id_cobranza where c.id_venta=venta;

  perform public.sicar_ejecutar(gen_random_uuid(),'commission.batch_select',
    jsonb_build_object('group',corte,'arrears',true,'selected',true,'ids',jsonb_build_array(anterior.id)));
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.batch_select',
    jsonb_build_object('group',corte,'arrears',false,'selected',true,'ids',jsonb_build_array(actual.id)));

  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'commission.batch_pay',
      jsonb_build_object('group',corte,'arrears',true,'rows',jsonb_build_array(
        jsonb_build_object('id',anterior.id,'amount',anterior.monto),
        jsonb_build_object('id',actual.id,'amount',actual.monto))));
    raise exception 'Permitió mezclar pagos de ambos modos.';
  exception when invalid_parameter_value then null; end;
  if exists (select 1 from public.comisiones_pago where id=anterior.id and pagada)
    or exists (select 1 from public.comisiones_atrasadas where id_grupo=corte) then
    raise exception 'Se guardó parte del pago inválido.';
  end if;

  solicitud := jsonb_build_object('group',corte,'arrears',true,'rows',jsonb_build_array(jsonb_build_object('id',anterior.id,'amount',400,'adjust20',true)));
  resultado := public.sicar_ejecutar(pago,'commission.batch_pay',solicitud);
  if resultado->>'total'<>'400' or public.sicar_ejecutar(pago,'commission.batch_pay',solicitud) is distinct from resultado then
    raise exception 'El pago atrasado calculado al 20%% no fue correcto o se duplicó.';
  end if;
  if not exists (select 1 from public.comisiones_pago where id=anterior.id and id_grupo=origen and id_grupo_pago=corte and pagada and not preseleccionada)
    or (select count(*) from public.comisiones_atrasadas where id_grupo=corte and monto=400 and folio='A-001' and fecha_pago is not null)<>1 then
    raise exception 'El pago perdió el origen o no quedó como atrasado en el corte pagador.';
  end if;

  perform public.sicar_ejecutar(gen_random_uuid(),'commission.batch_pay',
    jsonb_build_object('group',corte,'arrears',false,'rows',jsonb_build_array(jsonb_build_object('id',actual.id,'amount',actual.monto))));
  perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',corte,'cash',500,'deposit',0));
  if not exists (select 1 from public.arqueos where id_grupo=corte and (resumen->>'commissions')::numeric=100 and (resumen->>'overdue')::numeric=400)
    or not exists (select 1 from public.arqueos where id_grupo=origen and (resumen->>'commissions')::numeric=0) then
    raise exception 'El arqueo no conservó los cortes separados.';
  end if;
end;
$$;
rollback;
