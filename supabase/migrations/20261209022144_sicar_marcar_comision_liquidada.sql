create function app_private.sicar_marcar_comision(operacion uuid, datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  solicitud jsonb := jsonb_build_object('accion','commission.mark','datos',datos);
  recibo public.operaciones_idempotentes%rowtype;
  comision public.comisiones_pago%rowtype;
  respuesta jsonb;
  antes jsonb;
begin
  if actor is null then raise exception using message='Inicia sesión para guardar.',errcode='42501'; end if;
  if operacion is null or jsonb_typeof(datos) is distinct from 'object' or octet_length(datos::text)>350000 then
    raise exception using message='Operación o datos inválidos.',errcode='22023';
  end if;

  -- Share the lock used by cobros, commission payments, and cut closing.
  perform pg_advisory_xact_lock(747691386210128122);
  perform 1 from public.perfiles p where p.id=actor and p.activo for share;
  if not found then raise exception using message='Tu cuenta no tiene acceso habilitado.',errcode='42501'; end if;
  select o.* into recibo from public.operaciones_idempotentes o where o.id=operacion;
  if found then
    if recibo.id_usuario<>actor or recibo.resultado->'solicitud' is distinct from solicitud then
      raise exception using message='El identificador ya corresponde a otra operación.',errcode='22023';
    end if;
    return recibo.resultado->'respuesta';
  end if;

  select c.* into comision from public.comisiones_pago c
    where c.id=(datos->>'id')::bigint and app_private.puede_ver_grupo(c.id_grupo) for update;
  if not found then raise exception using message='Comisión no disponible para tu cuenta.',errcode='42501'; end if;
  if not comision.pagada and not comision.preseleccionada then
    if not exists (select 1 from public.grupos g where g.id=comision.id_grupo and g.abierto) then
      raise exception using message='El corte está cerrado.',errcode='55000';
    end if;
    if not exists (
      select 1 from public.cobranzas c join public.ventas v on v.id=c.id_venta
      where c.id=comision.id_cobranza and c.saldo=0 and c.pago_cliente>0 and v.cancelada_el is null
    ) then
      raise exception using message='La nota ya no está disponible como liquidada.',errcode='55000';
    end if;
    if comision.monto<>app_private.sicar_importe(datos->>'amount') then
      raise exception using message='El importe de la comisión cambió.',errcode='40001';
    end if;
    antes := to_jsonb(comision);
    update public.comisiones_pago c set preseleccionada=true
      where c.id=comision.id returning c.* into comision;
    insert into public.auditoria(id_usuario,id_grupo,accion,antes,despues,id_operacion)
      values(actor,comision.id_grupo,'commission.mark',antes,to_jsonb(comision),operacion);
  end if;

  respuesta := jsonb_build_object('id',comision.id,'grupo',comision.id_grupo,
    'seleccionada',comision.preseleccionada,'pagada',comision.pagada);
  insert into public.operaciones_idempotentes(id,id_usuario,resultado)
    values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$$;
revoke all on function app_private.sicar_marcar_comision(uuid,jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_marcar_comision(uuid,jsonb) to authenticated;

create or replace function public.sicar_ejecutar(operacion uuid, accion text, datos jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select case
    when accion='group.create' then app_private.sicar_crear_o_usar_grupo(operacion,datos)
    when accion='sale.import' and datos->'rows' @? '$[*].cancellation' then
      app_private.sicar_importar_con_cancelaciones(operacion,datos)
    when accion='commission.mark' then app_private.sicar_marcar_comision(operacion,datos)
    else app_private.sicar_ejecutar(operacion,accion,datos)
  end;
$$;
