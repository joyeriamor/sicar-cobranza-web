-- Explicit primary-key predicates satisfy the API session requirement for DELETE.
create or replace function app_private.sicar_reiniciar_operacion(operacion uuid, datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  solicitud jsonb := jsonb_build_object('accion','operation.reset','datos',datos);
  guardada public.operaciones_idempotentes%rowtype;
  respuesta jsonb := '{"reiniciada":true}'::jsonb;
begin
  if actor is null then raise exception using message='Inicia sesión para continuar.',errcode='42501'; end if;
  if operacion is null or datos is distinct from '{"confirmation":"BORRAR DATOS"}'::jsonb then
    raise exception using message='Escribe BORRAR DATOS para confirmar.',errcode='22023';
  end if;
  perform pg_advisory_xact_lock(747691386210128122);
  perform 1 from public.perfiles where id=actor and activo and rol='admin' for share;
  if not found then raise exception using message='Esta acción requiere acceso de administrador.',errcode='42501'; end if;
  select * into guardada from public.operaciones_idempotentes where id=operacion;
  if found then
    if guardada.id_usuario<>actor or guardada.resultado->'solicitud' is distinct from solicitud then
      raise exception using message='El identificador ya corresponde a otra operación.',errcode='22023';
    end if;
    return guardada.resultado->'respuesta';
  end if;

  delete from public.abonos where id is not null;
  delete from public.comisiones_pago where id is not null;
  delete from public.comisiones_atrasadas where id is not null;
  delete from public.inasistencias_corte where id_venta is not null;
  delete from public.gastos_arqueo where id is not null;
  delete from public.arqueos where id is not null;
  delete from public.recuperaciones where id is not null;
  delete from public.inscripciones where id is not null;
  delete from public.diferencias where id is not null;
  delete from public.cobranzas where id is not null;
  delete from public.ventas where id is not null;
  delete from public.grupo_usuarios where id_grupo is not null;
  delete from public.auditoria where id is not null;
  delete from public.grupos where id is not null;
  -- Keep receipts for this command so a repeated request cannot clear newer data.
  delete from public.operaciones_idempotentes where resultado->'solicitud'->>'accion' is distinct from 'operation.reset';
  insert into public.auditoria(id_usuario,accion,despues,id_operacion) values(actor,'operation.reset',respuesta,operacion);
  insert into public.operaciones_idempotentes(id,id_usuario,resultado)
    values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$$;
