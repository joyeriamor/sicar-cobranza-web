begin;
insert into app_private.sicar_instalacion(codigo_sha256,vence)
values (repeat('c',64),now()+interval '1 hour');
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
values ('d0000000-0000-4000-8000-000000000001','admin_tickets@cuentas-sicar.invalid',now(),
  jsonb_build_object('sicar_administrada','v1','sicar_usuario','admin_tickets','sicar_nombre','Administración',
    'sicar_rol','admin','sicar_codigo_sha256',repeat('c',64)));
set constraints all immediate;
set local role authenticated;
select set_config('request.jwt.claim.sub','d0000000-0000-4000-8000-000000000001',true);
do $$
declare
  asesor bigint;
  grupo bigint;
  venta bigint;
  otra_venta bigint;
  version_cobro integer;
  operacion uuid := gen_random_uuid();
  datos jsonb;
  resultado jsonb;
  recibo jsonb;
begin
  asesor := (public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Asesor de prueba"}')->>'id')::bigint;
  grupo := (public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Corte de prueba','advisor',asesor))->>'id')::bigint;
  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',grupo,'name','Cliente de prueba','folio','31646','date','2026-11-05','amount',10400))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',grupo,'sale',venta,'version',null,'tipo','Especial','aplicado','10400','method','Efectivo','creditNoteFolio','NC-PRUEBA','pago','100'));

  datos := jsonb_build_object('group',grupo,'rows','[
    {"date":"2026-11-05","folio":"31646","name":"Cliente de prueba","amount":10400,"cancellation":{"date":"2026-11-06","amount":-10400}},
    {"date":"2026-11-07","folio":"31647","name":"Cliente de prueba","amount":200,"cancellation":{"date":"2026-11-07","amount":-200}}
  ]'::jsonb);
  resultado := public.sicar_ejecutar(operacion,'sale.import',datos);
  if resultado<> '{"insertadas":1,"duplicadas":0,"canceladas":2}'::jsonb then
    raise exception 'La importación no marcó los dos tickets: %',resultado;
  end if;
  if resultado is distinct from public.sicar_ejecutar(operacion,'sale.import',datos) then
    raise exception 'La importación dejó de ser idempotente.';
  end if;
  if public.sicar_ejecutar(gen_random_uuid(),'sale.import',datos)<>'{"insertadas":0,"duplicadas":2,"canceladas":0}'::jsonb then
    raise exception 'Volver a importar el archivo duplicó una cancelación.';
  end if;

  recibo := public.sicar_estado();
  if not exists(select 1 from jsonb_array_elements(recibo->'sales') v
    where (v->>'id')::bigint=venta and v->>'cancelada_el'='2026-11-06')
    or (select count(*) from public.abonos a where a.id_venta=venta)<>1 then
    raise exception 'El folio perdió su identidad o su historial.';
  end if;

  select id into strict otra_venta from public.ventas where folio='ASE31647';
  select c.version into version_cobro from public.cobranzas c where c.id_venta=venta;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
      'group',grupo,'sale',otra_venta,'version',null,'tipo','Especial','aplicado','200','method','Efectivo','creditNoteFolio','NC-PRUEBA','pago','100'));
    raise exception 'Permitió registrar un cobro nuevo para un ticket cancelado.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm not like 'Este folio está cancelado%' then raise; end if;
  end;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
      'group',grupo,'sale',venta,'version',version_cobro,'tipo','Especial','aplicado','10400','method','Efectivo','creditNoteFolio','NC-PRUEBA','pago','100'));
    raise exception 'Permitió registrar un abono para un ticket cancelado.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm not like 'Este folio está cancelado%' then raise; end if;
  end;
end;
$$;
rollback;
