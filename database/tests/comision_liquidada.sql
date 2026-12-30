begin;
insert into app_private.sicar_instalacion(codigo_sha256,vence)
values (repeat('e',64),now()+interval '1 hour');
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
values ('e0000000-0000-4000-8000-000000000001','admin_comision@cuentas-sicar.invalid',now(),
  jsonb_build_object('sicar_administrada','v1','sicar_usuario','admin_comision','sicar_nombre','Administración',
    'sicar_rol','admin','sicar_codigo_sha256',repeat('e',64)));
set constraints all immediate;
set local role authenticated;
select set_config('request.jwt.claim.sub','e0000000-0000-4000-8000-000000000001',true);

do $$
declare
  asesor bigint;
  grupo bigint;
  nota bigint;
  cobro_version bigint;
  comision public.comisiones_pago%rowtype;
  solicitud uuid := gen_random_uuid();
  reintento uuid := gen_random_uuid();
  datos jsonb;
  resultado jsonb;
begin
  asesor := (public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Asesor de prueba"}')->>'id')::bigint;
  grupo := (public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Corte para comisiones','advisor',asesor))->>'id')::bigint;
  nota := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',grupo,'name','Cliente de prueba','folio','CONSIGNA-1','date','2026-11-05','amount',2000))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',grupo,'sale',nota,'tipo','Consigna','method','Efectivo','creditNoteFolio','NC-PRUEBA','pago','200'));
  select cp.* into strict comision from public.comisiones_pago cp join public.cobranzas c on c.id=cp.id_cobranza where c.id_venta=nota;
  if comision.preseleccionada or comision.pagada then raise exception 'Abono parcial marcado'; end if;
  datos := jsonb_build_object('id',comision.id,'amount',comision.monto);
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'commission.mark',datos);
    raise exception 'Permitió marcar una comisión antes de liquidar.';
  exception when object_not_in_prerequisite_state then
    if sqlerrm not like 'La nota ya no está disponible%' then raise; end if;
  end;

  select c.version into cobro_version from public.cobranzas c where c.id_venta=nota;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',grupo,'sale',nota,'version',cobro_version,'tipo','Consigna','method','Efectivo','creditNoteFolio','NC-PRUEBA','pago','1800'));
  select cp.* into strict comision from public.comisiones_pago cp join public.cobranzas c on c.id=cp.id_cobranza where c.id_venta=nota;
  datos := jsonb_build_object('id',comision.id,'amount',comision.monto);
  if not comision.preseleccionada or comision.pagada then raise exception 'Liquidación no dejó la comisión preseleccionada sin pagar'; end if;
  resultado := public.sicar_ejecutar(solicitud,'commission.mark',datos);
  if not (resultado->>'seleccionada')::boolean or (resultado->>'pagada')::boolean then
    raise exception 'La confirmación no dejó la comisión marcada y pendiente.';
  end if;
  if public.sicar_ejecutar(reintento,'commission.mark',datos) is distinct from resultado then
    raise exception 'Una segunda confirmación cambió la selección.';
  end if;
  if (select count(*) from public.auditoria where accion='commission.mark')<>0 then
    raise exception 'La selección quedó duplicada en el historial.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.select',jsonb_build_object('id',comision.id));
  if public.sicar_ejecutar(reintento,'commission.mark',datos) is distinct from resultado
    or (select preseleccionada from public.comisiones_pago where id=comision.id) then
    raise exception 'Un reintento revirtió la deselección explícita.';
  end if;
end;
$$;
rollback;
