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
  diferencia bigint;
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

  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',corte,'name','Consigna redondeada','folio','C-001','date','2026-11-07','amount',747.49))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',
    jsonb_build_object('group',corte,'sale',venta,'tipo','Consigna','method','Efectivo','pago','200.25'));
  if not exists(select 1 from public.cobranzas where id_venta=venta and pago_cliente=200.25 and saldo=546.75) then
    raise exception 'El abono de Consigna no usa el total redondeado para su saldo.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',
    jsonb_build_object('group',corte,'sale',venta,'version',(select version from public.cobranzas where id_venta=venta),
      'tipo','Consigna','method','Efectivo','pago','546.75','creditNoteFolio','NC-C001'));
  if not exists(select 1 from public.cobranzas where id_venta=venta and pago_cliente=747 and saldo=0 and folio_nota_credito='NC-C001') then
    raise exception 'Quedaron centavos pendientes en la liquidación de Consigna.';
  end if;

  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',corte,'name','Consigna de medio peso','folio','C-002','date','2026-11-07','amount',7087))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',
    jsonb_build_object('group',corte,'sale',venta,'tipo','Consigna','method','Efectivo','nota',5937,'creditNoteFolio','NC-C002'));
  if not exists(select 1 from public.cobranzas where id_venta=venta and monto_neto=1150 and pago_cliente=748 and saldo=0
    and ganancia_vendedora=403 and comision_promotora=173) then
    raise exception 'La liquidación de Consigna debe redondear 747.50 a 748 después de descontar la nota de crédito.';
  end if;
  if not exists(select 1 from public.abonos where id_venta=venta and monto=748) then
    raise exception 'El abono registrado debe coincidir con la liquidación redondeada.';
  end if;

  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',corte,'name','Consigna con comisión','folio','C-003','date','2026-11-07','amount',7475))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',
    jsonb_build_object('group',corte,'sale',venta,'tipo','Consigna','method','Efectivo','creditNoteFolio','NC-C003'));
  if not exists(select 1 from public.comisiones_pago p join public.cobranzas c on c.id=p.id_cobranza
    where c.id_venta=venta and c.comision_promotora=748 and p.monto=748 and not p.pagada) then
    raise exception 'La comisión de 747.50 no se generó como 748 pendiente de pago.';
  end if;
  diferencia := (public.sicar_ejecutar(gen_random_uuid(),'difference.create',
    jsonb_build_object('group',corte,'name','Contado con comisión','folio','D-001','tipo','Contado','amount',7000,'paid',7475))->>'id')::bigint;
  if not exists(select 1 from public.comisiones_pago where id_diferencia=diferencia and monto=748 and not pagada) then
    raise exception 'La comisión de Diferencias conservó centavos al generarse.';
  end if;

  perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',corte,'cash',500,'deposit',0));
  if not exists (select 1 from public.arqueos where id_grupo=corte and (resumen->>'commissions')::numeric=100 and (resumen->>'overdue')::numeric=400)
    or not exists (select 1 from public.arqueos where id_grupo=origen and (resumen->>'commissions')::numeric=0) then
    raise exception 'El arqueo no conservó los cortes separados.';
  end if;
end;
$$;
rollback;
