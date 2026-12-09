alter table public.comisiones_pago
  add column id_grupo_pago bigint references public.grupos(id),
  add constraint comision_corte_pago_valido check (id_grupo_pago is null or pagada);

-- Atrasadas se descuentan una sola vez, en el corte que las paga.
create or replace function app_private.sicar_resumen(grupo bigint)
returns jsonb language sql stable set search_path='' as $$
  with totales as (
    select coalesce((select sum(c.pago_cliente) from public.cobranzas c
      where c.id_grupo=grupo and c.tipo not in ('Contado','Garantía','PXC','Bono','Regalo')),0) as cobros,
    coalesce((select sum(case
      when d.tipo in ('Contado','Cartón') then d.pago
      when d.tipo='Bono en Efectivo' then -d.pago
      when d.tipo in ('PXC','Garantía') or d.tipo like 'Bono%' then d.diferencia
      else 0 end) from public.diferencias d where d.id_grupo=grupo),0) as differences,
    coalesce((select sum(c.monto) from public.comisiones_pago c
      where c.id_grupo=grupo and c.pagada and coalesce(c.id_grupo_pago,c.id_grupo)=grupo),0) as commissions,
    coalesce((select sum(c.monto) from public.comisiones_atrasadas c where c.id_grupo=grupo),0) as overdue,
    coalesce((select sum(r.monto_abono) from public.recuperaciones r where r.id_grupo=grupo),0) as recoveries,
    coalesce((select sum(i.costo) from public.inscripciones i where i.id_grupo=grupo),0) as enrollments
  )
  select to_jsonb(t)||jsonb_build_object('total',cobros+differences-commissions-overdue+recoveries+enrollments)
  from totales t;
$$;

create function app_private.sicar_gestionar_comisiones(operacion uuid, accion text, datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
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
        insert into public.comisiones_atrasadas(id_grupo,folio,cliente_nombre,monto,mes,fecha,fecha_pago)
          values(corte.id,coalesce(folio,''),comision.cliente_nombre,importe,mes_pago,momento_pago,momento_pago);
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
$$;
revoke all on function app_private.sicar_gestionar_comisiones(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_gestionar_comisiones(uuid,text,jsonb) to authenticated;

create or replace function public.sicar_ejecutar(operacion uuid, accion text, datos jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select case
    when accion='group.create' then app_private.sicar_crear_o_usar_grupo(operacion,datos)
    when accion='sale.import' and datos->'rows' @? '$[*].cancellation' then
      app_private.sicar_importar_con_cancelaciones(operacion,datos)
    when accion='commission.mark' then app_private.sicar_marcar_comision(operacion,datos)
    when accion in ('commission.batch_select','commission.batch_pay') then app_private.sicar_gestionar_comisiones(operacion,accion,datos)
    else app_private.sicar_ejecutar(operacion,accion,datos)
  end;
$$;
