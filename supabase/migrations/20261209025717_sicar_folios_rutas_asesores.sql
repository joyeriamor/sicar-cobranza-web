alter table public.asesores add column numero_ruta text
  check (numero_ruta ~ '^[0-9]{1,12}$');

create function app_private.sicar_guardar_ruta_asesor(operacion uuid, accion text, datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  solicitud jsonb := jsonb_build_object('accion',accion,'datos',datos);
  guardado public.operaciones_idempotentes%rowtype;
  asesor public.asesores%rowtype;
  antes jsonb;
  respuesta jsonb;
  ruta text;
  nombre_asesor text;
begin
  if actor is null then raise exception using message='Inicia sesión para guardar.',errcode='42501'; end if;
  if accion is null or accion not in ('advisor.create','advisor.route') or operacion is null
    or jsonb_typeof(datos) is distinct from 'object' or octet_length(datos::text)>1000 then
    raise exception using message='Operación o datos inválidos.',errcode='22023';
  end if;
  perform pg_advisory_xact_lock(747691386210128122);
  perform 1 from public.perfiles p where p.id=actor and p.activo and p.rol='admin' for share;
  if not found then raise exception using message='Esta acción requiere acceso de administrador.',errcode='42501'; end if;

  select o.* into guardado from public.operaciones_idempotentes o where o.id=operacion;
  if found then
    if guardado.id_usuario<>actor or guardado.resultado->'solicitud' is distinct from solicitud then
      raise exception using message='El identificador ya corresponde a otra operación.',errcode='22023';
    end if;
    return guardado.resultado->'respuesta';
  end if;

  ruta := btrim(coalesce(datos->>'routeNumber',''));
  if ruta !~ '^[0-9]{1,12}$' then
    raise exception using message='El número de ruta debe tener de 1 a 12 dígitos.',errcode='22023';
  end if;
  if accion='advisor.create' then
    nombre_asesor := app_private.sicar_texto(datos->>'name','Nombre del asesor',100);
    if exists (select 1 from public.asesores a where lower(btrim(a.nombre))=lower(nombre_asesor)) then
      raise exception using message='Ya existe un asesor con ese nombre.',errcode='23505';
    end if;
    insert into public.asesores (nombre,numero_ruta) values (nombre_asesor,ruta) returning * into asesor;
  else
    select a.* into asesor from public.asesores a where a.id=(datos->>'advisor')::bigint for update;
    if not found then raise exception using message='Selecciona un asesor existente.',errcode='22023'; end if;
    antes := to_jsonb(asesor);
    update public.asesores set numero_ruta=ruta where id=asesor.id returning * into asesor;
  end if;

  respuesta := jsonb_build_object('id',asesor.id,'accion',accion);
  insert into public.auditoria(id_usuario,accion,antes,despues,id_operacion)
    values(actor,accion,antes,to_jsonb(asesor),operacion);
  insert into public.operaciones_idempotentes(id,id_usuario,resultado)
    values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$$;
revoke all on function app_private.sicar_guardar_ruta_asesor(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_guardar_ruta_asesor(uuid,text,jsonb) to authenticated;

create or replace function app_private.sicar_importar_con_cancelaciones(operacion uuid, datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  grupo public.grupos%rowtype;
  guardado public.operaciones_idempotentes%rowtype;
  solicitud jsonb := jsonb_build_object('accion','sale.import','datos',datos);
  respuesta jsonb;
  registro jsonb;
  reversa jsonb;
  importe numeric;
  fecha_venta date;
  fecha_cancelacion date;
  folio_venta text;
  folio_original text;
  prefijo_asesor text;
  cliente text;
  previa public.ventas%rowtype;
  nuevas integer := 0;
  repetidas integer := 0;
  canceladas integer := 0;
begin
  if actor is null then raise exception using message='Inicia sesión para guardar.',errcode='42501'; end if;
  if operacion is null or octet_length(datos::text)>350000
    or jsonb_typeof(datos->'rows') is distinct from 'array' then
    raise exception using message='Operación o datos inválidos.',errcode='22023';
  end if;
  if jsonb_array_length(datos->'rows') not between 1 and 2000 then
    raise exception using message='La importación debe tener de 1 a 2,000 ventas.',errcode='22023';
  end if;

  perform pg_advisory_xact_lock(747691386210128122);
  perform 1 from public.perfiles p where p.id=actor and p.activo for share;
  if not found then raise exception using message='Tu cuenta no tiene acceso habilitado.',errcode='42501'; end if;
  select o.* into guardado from public.operaciones_idempotentes o where o.id=operacion;
  if found then
    if guardado.id_usuario<>actor or guardado.resultado->'solicitud' is distinct from solicitud then
      raise exception using message='El identificador ya corresponde a otra operación.',errcode='22023';
    end if;
    return guardado.resultado->'respuesta';
  end if;

  select g.* into grupo from public.grupos g
    where g.id=(datos->>'group')::bigint and app_private.puede_ver_grupo(g.id) for update;
  if not found then raise exception using message='Grupo no disponible para tu cuenta.',errcode='42501'; end if;
  if not grupo.abierto then raise exception using message='El corte está cerrado.',errcode='55000'; end if;

  select upper(left(btrim(a.nombre),3)) into strict prefijo_asesor
    from public.asesores a where a.id=grupo.id_asesor;

  for registro in select value from jsonb_array_elements(datos->'rows') loop
    importe := app_private.sicar_importe(registro->>'amount');
    if importe<=0 or coalesce(registro->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception using message='Captura una fecha válida y un importe mayor a cero.',errcode='22023';
    end if;
    fecha_venta := (registro->>'date')::date;
    folio_original := app_private.sicar_texto(registro->>'folio','Folio',80);
    folio_venta := folio_original;
    if folio_original ~ '^[0-9]+$' then
      -- Numeric folios saved before prefixes were added still identify the same sale.
      if not exists (select 1 from public.ventas v
        where v.fecha=fecha_venta and v.folio=folio_original and v.id_asesor=grupo.id_asesor) then
        folio_venta := app_private.sicar_texto(prefijo_asesor||folio_original,'Folio',80);
      end if;
    end if;
    cliente := app_private.sicar_texto(registro->>'name','Cliente');
    reversa := registro->'cancellation';
    fecha_cancelacion := null;
    if reversa is not null then
      if jsonb_typeof(reversa)<>'object' or coalesce(reversa->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        or coalesce(reversa->>'amount','') !~ '^-[0-9]+([.][0-9]{1,2})?$'
        or app_private.sicar_importe(substring(reversa->>'amount' from 2))<>importe
        or (reversa->>'date')::date<fecha_venta then
        raise exception using message=format('La cancelación del folio %s no coincide con su fecha o importe.',folio_venta),errcode='22023';
      end if;
      fecha_cancelacion := (reversa->>'date')::date;
    end if;

    insert into public.ventas as v (fecha,folio,cliente_nombre,monto,id_asesor,cancelada_el)
      values (fecha_venta,folio_venta,cliente,importe,grupo.id_asesor,fecha_cancelacion)
      on conflict (fecha,folio) do nothing;
    if found then
      nuevas := nuevas+1;
      if fecha_cancelacion is not null then canceladas := canceladas+1; end if;
    elsif fecha_cancelacion is not null then
      select v.* into previa from public.ventas v where v.fecha=fecha_venta and v.folio=folio_venta for update;
      if previa.id_asesor<>grupo.id_asesor or previa.monto<>importe then
        raise exception using message=format('El folio %s ya está registrado con otro asesor o importe.',folio_venta),errcode='23505';
      end if;
      if not app_private.sicar_puede_ver_venta(previa.id,previa.id_asesor) then
        raise exception using message=format('Tu cuenta no tiene acceso al corte del folio %s.',folio_venta),errcode='42501';
      end if;
      if previa.cancelada_el is null then
        update public.ventas set cancelada_el=fecha_cancelacion where id=previa.id;
        canceladas := canceladas+1;
      else
        repetidas := repetidas+1;
      end if;
    else
      repetidas := repetidas+1;
    end if;
  end loop;

  respuesta := jsonb_build_object('insertadas',nuevas,'duplicadas',repetidas,'canceladas',canceladas);
  insert into public.auditoria (id_usuario,id_grupo,accion,despues,id_operacion)
    values (actor,grupo.id,'sale.import',respuesta,operacion);
  insert into public.operaciones_idempotentes (id,id_usuario,resultado)
    values (operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$$;
create or replace function public.sicar_ejecutar(operacion uuid, accion text, datos jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select case
    when accion='group.create' then app_private.sicar_crear_o_usar_grupo(operacion,datos)
    when accion='advisor.route' or (accion='advisor.create' and datos ? 'routeNumber') then
      app_private.sicar_guardar_ruta_asesor(operacion,accion,datos)
    when accion='sale.import' then
      app_private.sicar_importar_con_cancelaciones(operacion,datos)
    when accion='commission.mark' then app_private.sicar_marcar_comision(operacion,datos)
    when accion in ('commission.batch_select','commission.batch_pay') then app_private.sicar_gestionar_comisiones(operacion,accion,datos)
    else app_private.sicar_ejecutar(operacion,accion,datos)
  end;
$$;
