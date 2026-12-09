alter table public.ventas
  add column id_grupo_importacion bigint references public.grupos(id),
  add column no_llego boolean not null default false;
create index ventas_grupo_importacion_idx on public.ventas(id_grupo_importacion) where id_grupo_importacion is not null;
alter table public.cobranzas add column folio_nota_credito text
  check (length(btrim(folio_nota_credito)) between 1 and 80);
alter table public.grupos add column cerrado_por text;

-- The audit records the actual actor for earlier closures.
update public.grupos g set cerrado_por=p.nombre
from (
  select distinct on (a.id_grupo) a.id_grupo,a.id_usuario
  from public.auditoria a where a.accion='group.close' order by a.id_grupo,a.fecha desc,a.id desc
) a join public.perfiles p on p.id=a.id_usuario
where g.id=a.id_grupo and not g.abierto and g.cerrado_por is null;

create or replace function app_private.sicar_puede_ver_venta(venta bigint, asesor bigint)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (
    app_private.es_admin()
    or exists (select 1 from public.cobranzas c where c.id_venta=venta and app_private.puede_ver_grupo(c.id_grupo))
    or (
      not exists (select 1 from public.cobranzas c where c.id_venta=venta)
      and exists (
        select 1 from public.ventas v join public.grupos g on g.id_asesor=v.id_asesor
        where v.id=venta and v.id_asesor=asesor and app_private.puede_ver_grupo(g.id)
          and (g.id=v.id_grupo_importacion or (v.id_grupo_importacion is null and g.abierto))
      )
    )
  );
$$;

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
  vinculadas integer := 0;
  vinculada boolean;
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

    insert into public.ventas as v (fecha,folio,cliente_nombre,monto,id_asesor,cancelada_el,id_grupo_importacion)
      values (fecha_venta,folio_venta,cliente,importe,grupo.id_asesor,fecha_cancelacion,grupo.id)
      on conflict (fecha,folio) do nothing;
    if found then
      nuevas := nuevas+1;
      if fecha_cancelacion is not null then canceladas := canceladas+1; end if;
    else
      select v.* into previa from public.ventas v where v.fecha=fecha_venta and v.folio=folio_venta for update;
      vinculada := false;
      if fecha_cancelacion is not null and (previa.id_asesor<>grupo.id_asesor or previa.monto<>importe) then
        raise exception using message=format('El folio %s ya está registrado con otro asesor o importe.',folio_venta),errcode='23505';
      end if;
      if fecha_cancelacion is not null and not app_private.sicar_puede_ver_venta(previa.id,previa.id_asesor) then
        raise exception using message=format('Tu cuenta no tiene acceso al corte del folio %s.',folio_venta),errcode='42501';
      end if;
      if previa.id_grupo_importacion is null and previa.id_asesor=grupo.id_asesor and previa.monto=importe
        and not exists(select 1 from public.cobranzas c where c.id_venta=previa.id) then
        update public.ventas set id_grupo_importacion=grupo.id where id=previa.id;
        vinculadas := vinculadas+1;
        vinculada := true;
      end if;
      if fecha_cancelacion is not null and previa.cancelada_el is null then
        update public.ventas set cancelada_el=fecha_cancelacion where id=previa.id;
        canceladas := canceladas+1;
      elsif not vinculada then
        repetidas := repetidas+1;
      end if;
    end if;
  end loop;

  respuesta := jsonb_build_object('insertadas',nuevas,'duplicadas',repetidas,'canceladas',canceladas);
  if vinculadas>0 then respuesta := respuesta||jsonb_build_object('vinculadas',vinculadas); end if;
  insert into public.auditoria (id_usuario,id_grupo,accion,despues,id_operacion)
    values (actor,grupo.id,'sale.import',respuesta,operacion);
  insert into public.operaciones_idempotentes (id,id_usuario,resultado)
    values (operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$$;
-- Extend the installed transactional command without replacing unrelated branches.
do $$
declare
  codigo text := pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  cambio record;
begin
  for cambio in select * from (values
    ($antes$    when 'cobro.guardar','cobro.corregir' then
      if venta.id_asesor <> grupo.id_asesor then$antes$,
     $despues$    when 'sale.attendance' then
      select v.* into venta from public.ventas v where v.id=(datos->>'sale')::bigint for update;
      if not found or venta.id_asesor<>grupo.id_asesor
        or coalesce((select c.id_grupo from public.cobranzas c where c.id_venta=venta.id),venta.id_grupo_importacion,grupo.id)<>grupo.id
        or not app_private.sicar_puede_ver_venta(venta.id,venta.id_asesor) then
        raise exception using message='El folio no pertenece a este corte.',errcode='42501';
      end if;
      if venta.cancelada_el is not null or exists(select 1 from public.cobranzas c where c.id_venta=venta.id and c.saldo=0) then
        raise exception using message='Solo los folios con saldo pueden marcarse como No llegó.',errcode='55000';
      end if;
      if jsonb_typeof(datos->'absent') is distinct from 'boolean' then
        raise exception using message='Selecciona un estado de asistencia válido.',errcode='22023';
      end if;
      antes := to_jsonb(venta);
      update public.ventas as v set no_llego=(datos->>'absent')::boolean,
        id_grupo_importacion=coalesce(venta.id_grupo_importacion,grupo.id)
        where v.id=venta.id returning v.id,to_jsonb(v) into id,despues;

    when 'cobro.guardar','cobro.corregir' then
      if venta.id_grupo_importacion is not null and anterior.id is null and venta.id_grupo_importacion<>grupo.id then
        raise exception using message='El folio pertenece a otro corte.',errcode='42501';
      end if;
      if venta.id_asesor <> grupo.id_asesor then$despues$),
    ($antes$      select c.* into comision from public.comisiones_pago c where c.id_cobranza=anterior.id;$antes$,
     $despues$      if modalidad in ('Especial','Consigna') and (calculo->>'saldo')::numeric=0
        and (anterior.id is null or anterior.tipo<>modalidad or anterior.saldo is distinct from 0
          or nullif(btrim(datos->>'creditNoteFolio'),'') is not null) then
        perform app_private.sicar_texto(datos->>'creditNoteFolio','Folio de la nota de crédito',80);
      end if;
      select c.* into comision from public.comisiones_pago c where c.id_cobranza=anterior.id;$despues$),
    ($antes$        pago_cliente,ajuste,pase_cambio,es_dev_todo,observaciones,saldo)$antes$,
     $despues$        pago_cliente,ajuste,pase_cambio,es_dev_todo,observaciones,saldo,folio_nota_credito)$despues$),
    ($antes$        (calculo->>'dev_todo')::boolean,notas,(calculo->>'saldo')::numeric)$antes$,
     $despues$        (calculo->>'dev_todo')::boolean,notas,(calculo->>'saldo')::numeric,
        case when modalidad in ('Especial','Consigna') and (calculo->>'saldo')::numeric=0 then
          coalesce(nullif(btrim(datos->>'creditNoteFolio'),''),
            case when anterior.tipo=modalidad and anterior.saldo=0 then anterior.folio_nota_credito end)
        end)$despues$),
    ($antes$        saldo=excluded.saldo,version=c.version+1,$antes$,
     $despues$        saldo=excluded.saldo,folio_nota_credito=excluded.folio_nota_credito,version=c.version+1,$despues$),
    ($antes$      id := cobro.id;$antes$,
     $despues$      id := cobro.id;
      if venta.no_llego then
        update public.ventas set no_llego=false where ventas.id=venta.id;
      end if;$despues$),
    ($antes$      update public.grupos g set abierto=false,cerrado_en=fecha_operacion where g.id=grupo.id;$antes$,
     $despues$      update public.grupos g set abierto=false,cerrado_en=fecha_operacion,cerrado_por=perfil.nombre where g.id=grupo.id;$despues$)
  ) as sustituciones(antes,despues) loop
    if strpos(codigo,cambio.antes)=0 then
      raise exception 'No se encontró el bloque de cobranza esperado para el formato de corte.';
    end if;
    codigo := replace(codigo,cambio.antes,cambio.despues);
  end loop;
  execute codigo;
end;
$$;
