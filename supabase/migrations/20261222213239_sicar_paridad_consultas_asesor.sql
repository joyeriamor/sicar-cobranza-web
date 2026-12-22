-- Functional parity: imports by advisor, permission checks, separate adviser commission.
-- Scope uniqueness to the advisor's internal ID while retaining the displayed prefix.
alter table public.ventas add constraint ventas_fecha_folio_asesor_key unique(fecha,folio,id_asesor);
alter table public.ventas drop constraint ventas_fecha_folio_key;
do $$
declare codigo text := pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
begin
  if strpos(codigo,'on conflict (fecha,folio)')=0 then
    raise exception 'No se encontró el bloque de importación esperado.';
  end if;
  execute replace(codigo,'on conflict (fecha,folio)','on conflict (fecha,folio,id_asesor)');
end;
$$;
CREATE OR REPLACE FUNCTION app_private.sicar_puede_ver_venta(venta bigint, asesor bigint)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select auth.uid() is not null and (
    app_private.es_admin()
    or exists(select 1 from public.cobranzas c where c.id_venta=venta and app_private.puede_ver_grupo(c.id_grupo))
    or exists(select 1 from public.abonos a where a.id_venta=venta and app_private.puede_ver_grupo(a.id_grupo))
    or exists(select 1 from public.inasistencias_corte a where a.id_venta=venta and app_private.puede_ver_grupo(a.id_grupo))
    or (not exists(select 1 from public.cobranzas c where c.id_venta=venta) and exists(
      select 1 from public.grupos g where g.id_asesor=asesor and app_private.puede_ver_grupo(g.id)
    ))
  );
$function$
;
CREATE OR REPLACE FUNCTION app_private.sicar_importar_con_cancelaciones(operacion uuid, datos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  grupo public.grupos%rowtype;
  asesor_id bigint;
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

  if nullif(datos->>'group','') is not null then
    select g.* into grupo from public.grupos g
      where g.id=(datos->>'group')::bigint and app_private.puede_ver_grupo(g.id) for update;
    if not found then raise exception using message='Grupo no disponible para tu cuenta.',errcode='42501'; end if;
    if not grupo.abierto then raise exception using message='El corte está cerrado.',errcode='55000'; end if;
    asesor_id := grupo.id_asesor;
  else
    asesor_id := (datos->>'advisor')::bigint;
    if not exists (select 1 from public.asesores a where a.id=asesor_id)
      or not (app_private.es_admin() or exists(select 1 from public.grupos g
        where g.id_asesor=asesor_id and app_private.puede_ver_grupo(g.id))) then
      raise exception using message='Asesor no disponible para importar. Solicita acceso a un grupo de este asesor.',errcode='42501';
    end if;
  end if;

  select upper(left(btrim(a.nombre),3)) into strict prefijo_asesor
    from public.asesores a where a.id=asesor_id;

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
        where v.fecha=fecha_venta and v.folio=folio_original and v.id_asesor=asesor_id) then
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
      values (fecha_venta,folio_venta,cliente,importe,asesor_id,fecha_cancelacion)
      on conflict (fecha,folio,id_asesor) do nothing;
    if found then
      nuevas := nuevas+1;
      if fecha_cancelacion is not null then canceladas := canceladas+1; end if;
    else
      select v.* into previa from public.ventas v where v.fecha=fecha_venta and v.folio=folio_venta and v.id_asesor=asesor_id for update;
      if previa.monto<>importe then
        raise exception using message=format('El folio %s ya está registrado con otro asesor o importe.',folio_venta),errcode='23505';
      end if;
      if fecha_cancelacion is not null and not app_private.sicar_puede_ver_venta(previa.id,previa.id_asesor) then
        raise exception using message=format('Tu cuenta no tiene acceso al corte del folio %s.',folio_venta),errcode='42501';
      end if;
      if fecha_cancelacion is not null and previa.cancelada_el is null then
        update public.ventas set cancelada_el=fecha_cancelacion where id=previa.id;
        canceladas := canceladas+1;
      else
        repetidas := repetidas+1;
      end if;
    end if;
  end loop;

  respuesta := jsonb_build_object('insertadas',nuevas,'duplicadas',repetidas,'canceladas',canceladas);
  insert into public.auditoria (id_usuario,id_grupo,accion,despues,id_operacion)
    values (actor,grupo.id,'sale.import',respuesta||jsonb_build_object('asesor',asesor_id),operacion);
  insert into public.operaciones_idempotentes (id,id_usuario,resultado)
    values (operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$function$
;
CREATE OR REPLACE FUNCTION app_private.sicar_gestionar_comisiones(operacion uuid, accion text, datos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
  solicitud jsonb := jsonb_build_object('accion',accion,'datos',datos);
  recibo public.operaciones_idempotentes%rowtype;
  corte public.grupos%rowtype;
  comision public.comisiones_pago%rowtype;
  cobro public.cobranzas%rowtype;
  seleccion boolean := accion='commission.batch_select';
  atrasadas boolean;
  marcar boolean;
  elementos jsonb;
  elemento jsonb;
  ajuste20 jsonb;
  id_comision bigint;
  importe numeric;
  tasa_pago integer;
  folio text;
  momento_pago timestamptz := statement_timestamp();
  mes_pago text := to_char(momento_pago at time zone 'America/Mexico_City','YYYY-MM');
  total numeric := 0;
  cambiadas integer := 0;
  respuesta jsonb;
  detalle jsonb := '[]'::jsonb;
begin
  if actor is null then raise exception using message='Inicia sesión para guardar.',errcode='42501'; end if;
  if operacion is null or accion not in ('commission.batch_select','commission.batch_pay')
    or jsonb_typeof(datos) is distinct from 'object' or octet_length(datos::text)>350000
    or jsonb_typeof(datos->'arrears') is distinct from 'boolean' then
    raise exception using message='Operación o datos inválidos.',errcode='22023';
  end if;
  atrasadas := (datos->>'arrears')::boolean;
  elementos := case when seleccion then datos->'ids' else datos->'rows' end;
  if jsonb_typeof(elementos) is distinct from 'array' then
    raise exception using message='Selecciona las comisiones del filtro actual.',errcode='22023';
  end if;
  if jsonb_array_length(elementos) not between 1 and 2000 then
    raise exception using message='Selecciona de 1 a 2,000 comisiones.',errcode='22023';
  end if;
  if seleccion then
    if jsonb_typeof(datos->'selected') is distinct from 'boolean' then
      raise exception using message='Indica si las comisiones quedarán marcadas.',errcode='22023';
    end if;
    marcar := (datos->>'selected')::boolean;
  end if;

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

  select g.* into corte from public.grupos g
    where g.id=(datos->>'group')::bigint and app_private.puede_ver_grupo(g.id) for update;
  if not found then raise exception using message='Corte no disponible para tu cuenta.',errcode='42501'; end if;
  if not corte.abierto then raise exception using message='El corte que paga está cerrado.',errcode='55000'; end if;

  for elemento in select value from jsonb_array_elements(elementos) loop
    id_comision := case when seleccion then (elemento #>> '{}')::bigint else (elemento->>'id')::bigint end;
    select cp.* into comision from public.comisiones_pago cp
      where cp.id=id_comision and app_private.puede_ver_grupo(cp.id_grupo) for update;
    if not found then raise exception using message='Comisión no disponible para tu cuenta.',errcode='42501'; end if;
    if not app_private.es_admin() and not exists (select 1 from public.grupos g
      where g.id=comision.id_grupo and g.id_asesor=corte.id_asesor) then
      raise exception using message='La comisión pertenece a otro asesor.',errcode='42501';
    end if;
    if (comision.id_grupo<>corte.id) is distinct from atrasadas then
      raise exception using message='La comisión no corresponde al modo de trabajo elegido.',errcode='22023';
    end if;
    if comision.pagada then raise exception using message='Una comisión ya fue pagada.',errcode='55000'; end if;

    if seleccion then
      if comision.preseleccionada=marcar then continue; end if;
      update public.comisiones_pago set preseleccionada=marcar where id=comision.id;
      detalle := detalle||jsonb_build_object('id',comision.id,'grupo_origen',comision.id_grupo,'seleccionada',marcar);
    else
      if not comision.preseleccionada then
        raise exception using message='La selección de comisiones cambió. Revisa el listado.',errcode='40001';
      end if;
      select c.* into cobro from public.cobranzas c where c.id=comision.id_cobranza;
      importe := comision.monto;
      tasa_pago := comision.porcentaje;
      ajuste20 := elemento->'adjust20';
      if ajuste20 is not null and ajuste20<>'null'::jsonb then
        if jsonb_typeof(ajuste20)<>'boolean' or coalesce(cobro.monto_neto,0)<=0
          or comision.concepto in ('Especial','Especial/Consigna','Especial 60%','Promotora 50%','Contado') then
          raise exception using message='Esta comisión no admite cambiar el 20%.',errcode='22023';
        end if;
        if ajuste20='true'::jsonb then
          importe := round(cobro.monto_neto * case when cobro.porcentaje_ganancia>=50 then 0.14 else 0.20 end);
          tasa_pago := 20;
        else
          importe := coalesce(nullif(cobro.comision_promotora,0),comision.monto);
          tasa_pago := 15;
        end if;
      end if;
      if importe<>app_private.sicar_importe(elemento->>'amount') then
        raise exception using message='El importe de una comisión cambió. Revisa el listado.',errcode='40001';
      end if;
      update public.comisiones_pago
        set monto=importe,porcentaje=tasa_pago,
            pagada=true,preseleccionada=false,fecha_pago=momento_pago,id_grupo_pago=corte.id
        where id=comision.id;
      update public.cobranzas set pago_promotora=true where id=comision.id_cobranza;

      if atrasadas then
        if cobro.id is not null then
          select v.folio into folio from public.ventas v where v.id=cobro.id_venta;
        else
          select d.folio into folio from public.diferencias d where d.id=comision.id_diferencia;
        end if;
        insert into public.comisiones_atrasadas(id_grupo,folio,cliente_nombre,monto,mes,fecha,fecha_pago,id_comision_pago)
          values(corte.id,coalesce(folio,''),comision.cliente_nombre,importe,mes_pago,momento_pago,momento_pago,comision.id);
      end if;
      total := total+importe;
      detalle := detalle||jsonb_build_object('id',comision.id,'grupo_origen',comision.id_grupo,'monto',importe);
    end if;
    cambiadas := cambiadas+1;
  end loop;

  respuesta := jsonb_build_object('grupo',corte.id,'cantidad',cambiadas,'total',total);
  if cambiadas>0 then
    insert into public.auditoria(id_usuario,id_grupo,accion,despues,id_operacion)
      values(actor,corte.id,accion,respuesta||jsonb_build_object('comisiones',detalle),operacion);
  end if;
  insert into public.operaciones_idempotentes(id,id_usuario,resultado)
    values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$function$
;

-- This separate report is not included in the standard cut XLSX/PDF.
-- SECURITY INVOKER preserves the existing RLS. Reject every non-admin caller.
create function public.sicar_comision_asesor(grupo bigint)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare resultado jsonb;
begin
  if not app_private.es_admin() then
    raise exception using message='La comisión del asesor es una consulta administrativa.',errcode='42501';
  end if;
  if not exists(select 1 from public.arqueos a where a.id_grupo=grupo) then
    raise exception using message='Selecciona un corte cerrado.',errcode='22023';
  end if;
  with movimientos as (
    select c.id,c.tipo,c.saldo,
      case when exists(select 1 from public.abonos a where a.id_venta=c.id_venta)
        then coalesce((select sum(a.monto) from public.abonos a where a.id_venta=c.id_venta and a.id_grupo=grupo),0)
        when c.id_grupo=grupo then c.pago_cliente else 0 end as pago,
      coalesce(cp.porcentaje,0) as porcentaje,
      case when cp.pagada and coalesce(cp.id_grupo_pago,cp.id_grupo)=grupo then cp.monto else 0 end as comision
    from public.cobranzas c
    left join public.comisiones_pago cp on cp.id_cobranza=c.id and cp.id_grupo=grupo
    where c.tipo in ('Consigna','Consigna/PXC','Especial','Especial 60%','Promotora 50%')
      and (c.id_grupo=grupo or exists(select 1 from public.abonos a where a.id_venta=c.id_venta and a.id_grupo=grupo))
  ), bases as (
    select tipo,porcentaje,pago-case when saldo<=0 or tipo in ('Especial 60%','Promotora 50%') then comision else 0 end as neto
    from movimientos where pago<>0
  ), acumulados as (
    select coalesce(sum(neto) filter (where tipo in ('Consigna','Consigna/PXC') and porcentaje<>20),0) as base15,
      coalesce(sum(neto) filter (where tipo in ('Consigna','Consigna/PXC') and porcentaje=20),0) as base5,
      coalesce(sum(round(neto*0.05,2)) filter (where tipo='Promotora 50%'),0) as promotora,
      coalesce(sum(round(neto*0.05,2)) filter (where tipo in ('Especial','Especial 60%')),0) as especial
    from bases
  ), auxiliares as (
    select (select a.total_gastos from public.arqueos a where a.id_grupo=grupo) as gastos,
      coalesce((select sum(a.monto) from public.comisiones_atrasadas a where a.id_grupo=grupo),0) as atrasadas,
      coalesce((select sum(round((d.pago-case when cp.pagada and coalesce(cp.id_grupo_pago,cp.id_grupo)=grupo then cp.monto else 0 end)*0.05,2))
        from public.diferencias d left join public.comisiones_pago cp on cp.id_diferencia=d.id and cp.id_grupo=grupo
        where d.id_grupo=grupo and d.tipo='Contado'),0) as contado,
      coalesce((select sum(round(r.monto_abono*0.05,2)) from public.recuperaciones r where r.id_grupo=grupo),0) as recuperaciones
  ), calculo as (
    select a.*,x.*,round(greatest(0,a.base15-x.gastos)*0.15,2) as consigna15,round(a.base5*0.05,2) as consigna5
    from acumulados a cross join auxiliares x
  )
  select to_jsonb(c)||jsonb_build_object(
    'generada',consigna15+consigna5+promotora,
    'consigna_neta',consigna15+consigna5+promotora-atrasadas,
    'especial_contado',especial+contado,
    'total',consigna15+consigna5+promotora-atrasadas+especial+contado+recuperaciones)
  into resultado from calculo c;
  return resultado;
end;
$$;
revoke all on function public.sicar_comision_asesor(bigint) from public,anon,authenticated;
grant execute on function public.sicar_comision_asesor(bigint) to authenticated;

