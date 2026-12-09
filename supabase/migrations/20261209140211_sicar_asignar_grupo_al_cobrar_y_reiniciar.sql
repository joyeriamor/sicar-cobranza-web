create table public.inasistencias_corte (
  id_grupo bigint not null references public.grupos(id),
  id_venta bigint not null references public.ventas(id),
  saldo numeric(18,2) not null check (saldo>0),
  primary key (id_grupo,id_venta)
);
create index inasistencias_corte_venta_idx on public.inasistencias_corte(id_venta);
alter table public.inasistencias_corte enable row level security;
create policy inasistencias_lectura on public.inasistencias_corte for select to authenticated
  using (app_private.puede_ver_grupo(id_grupo));
revoke all on public.inasistencias_corte from public,anon,authenticated;
grant select on public.inasistencias_corte to authenticated;

insert into public.inasistencias_corte(id_grupo,id_venta,saldo)
select coalesce(c.id_grupo,v.id_grupo_importacion),v.id,coalesce(c.saldo,v.monto)
from public.ventas v left join public.cobranzas c on c.id_venta=v.id
where v.no_llego and coalesce(c.id_grupo,v.id_grupo_importacion) is not null and coalesce(c.saldo,v.monto)>0;

-- Remove the association that used to be applied to every imported ticket.
update public.ventas set id_grupo_importacion=null,no_llego=false where id_grupo_importacion is not null or no_llego;

create or replace function app_private.sicar_puede_ver_venta(venta bigint, asesor bigint)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (
    app_private.es_admin()
    or exists(select 1 from public.cobranzas c where c.id_venta=venta and app_private.puede_ver_grupo(c.id_grupo))
    or exists(select 1 from public.inasistencias_corte a where a.id_venta=venta and app_private.puede_ver_grupo(a.id_grupo))
    or (not exists(select 1 from public.cobranzas c where c.id_venta=venta) and exists(
      select 1 from public.grupos g where g.id_asesor=asesor and g.abierto and app_private.puede_ver_grupo(g.id)
    ))
  );
$$;

create function app_private.sicar_reiniciar_operacion(operacion uuid, datos jsonb)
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

  delete from public.abonos;
  delete from public.comisiones_pago;
  delete from public.comisiones_atrasadas;
  delete from public.inasistencias_corte;
  delete from public.gastos_arqueo;
  delete from public.arqueos;
  delete from public.recuperaciones;
  delete from public.inscripciones;
  delete from public.diferencias;
  delete from public.cobranzas;
  delete from public.ventas;
  delete from public.grupo_usuarios;
  delete from public.auditoria;
  delete from public.grupos;
  -- Keep receipts for this command so a repeated request cannot clear newer data.
  delete from public.operaciones_idempotentes where resultado->'solicitud'->>'accion' is distinct from 'operation.reset';
  insert into public.auditoria(id_usuario,accion,despues,id_operacion) values(actor,'operation.reset',respuesta,operacion);
  insert into public.operaciones_idempotentes(id,id_usuario,resultado)
    values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$$;
revoke all on function app_private.sicar_reiniciar_operacion(uuid,jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_reiniciar_operacion(uuid,jsonb) to authenticated;

do $$
declare
  codigo text := pg_get_functiondef('app_private.sicar_importar_con_cancelaciones(uuid,jsonb)'::regprocedure);
  cambio record;
begin
  for cambio in select * from (values
    ($a$  vinculadas integer := 0;
  vinculada boolean;
$a$,''),
    ($a$,cancelada_el,id_grupo_importacion)$a$,$b$,cancelada_el)$b$),
    ($a$,fecha_cancelacion,grupo.id)$a$,$b$,fecha_cancelacion)$b$),
    ($a$      vinculada := false;
$a$,''),
    ($a$      if previa.id_grupo_importacion is null and previa.id_asesor=grupo.id_asesor and previa.monto=importe
        and not exists(select 1 from public.cobranzas c where c.id_venta=previa.id) then
        update public.ventas set id_grupo_importacion=grupo.id where id=previa.id;
        vinculadas := vinculadas+1;
        vinculada := true;
      end if;
$a$,''),
    ($a$      elsif not vinculada then$a$,$b$      else$b$),
    ($a$  if vinculadas>0 then respuesta := respuesta||jsonb_build_object('vinculadas',vinculadas); end if;
$a$,'')
  ) as cambios(antes,despues) loop
    if strpos(codigo,cambio.antes)=0 then raise exception 'No se encontró el bloque esperado de importación.'; end if;
    codigo := replace(codigo,cambio.antes,cambio.despues);
  end loop;
  execute codigo;

  codigo := pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  for cambio in select * from (values
    ($a$coalesce((select c.id_grupo from public.cobranzas c where c.id_venta=venta.id),venta.id_grupo_importacion,grupo.id)$a$,
     $b$coalesce((select c.id_grupo from public.cobranzas c where c.id_venta=venta.id),grupo.id)$b$),
    ($a$      antes := to_jsonb(venta);
      update public.ventas as v set no_llego=(datos->>'absent')::boolean,
        id_grupo_importacion=coalesce(venta.id_grupo_importacion,grupo.id)
        where v.id=venta.id returning v.id,to_jsonb(v) into id,despues;$a$,
     $b$      id := venta.id;
      if (datos->>'absent')::boolean then
        insert into public.inasistencias_corte(id_grupo,id_venta,saldo)
          values(grupo.id,venta.id,coalesce((select c.saldo from public.cobranzas c where c.id_venta=venta.id),venta.monto))
          on conflict on constraint inasistencias_corte_pkey do nothing;
      else
        delete from public.inasistencias_corte a where a.id_grupo=grupo.id and a.id_venta=venta.id;
      end if;
      despues := jsonb_build_object('venta',venta.id,'no_llego',(datos->>'absent')::boolean);$b$),
    ($a$      if venta.id_grupo_importacion is not null and anterior.id is null and venta.id_grupo_importacion<>grupo.id then
        raise exception using message='El folio pertenece a otro corte.',errcode='42501';
      end if;
$a$,''),
    ($a$      if venta.no_llego then
        update public.ventas set no_llego=false where ventas.id=venta.id;
      end if;$a$,
     $b$      delete from public.inasistencias_corte a where a.id_grupo=grupo.id and a.id_venta=venta.id;$b$)
  ) as cambios(antes,despues) loop
    if strpos(codigo,cambio.antes)=0 then raise exception 'No se encontró el bloque esperado de cobranza.'; end if;
    codigo := replace(codigo,cambio.antes,cambio.despues);
  end loop;
  execute codigo;

  codigo := pg_get_functiondef('public.sicar_estado()'::regprocedure);
  if strpos(codigo,$a$  'sales',coalesce$a$)=0 then raise exception 'No se encontró el estado esperado de SICAR.'; end if;
  execute replace(codigo,$a$  'sales',coalesce$a$,$b$  'absences',coalesce((select jsonb_agg(a order by a.id_grupo,a.id_venta) from public.inasistencias_corte a),'[]'),
  'sales',coalesce$b$);

  codigo := pg_get_functiondef('public.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  if strpos(codigo,$a$    when accion='group.create'$a$)=0 then raise exception 'No se encontró el despacho esperado de SICAR.'; end if;
  execute replace(codigo,$a$    when accion='group.create'$a$,$b$    when accion='operation.reset' then app_private.sicar_reiniciar_operacion(operacion,datos)
    when accion='group.create'$b$);
end;
$$;
