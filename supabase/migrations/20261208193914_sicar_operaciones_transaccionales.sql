-- Financial writes are only available through the validated command below.
alter table public.cobranzas add column saldo numeric(18,2) check (saldo >= 0);
alter table public.abonos add column es_correccion boolean not null default false;
alter table public.abonos drop constraint abonos_monto_check;
alter table public.abonos add constraint abonos_monto_valido
  check (monto > 0 or (es_correccion and monto < 0));
alter table public.diferencias add column clave_bono text;
create unique index diferencias_bono_unico on public.diferencias(id_grupo, clave_bono)
  where clave_bono is not null;

create function app_private.sicar_importe(valor text, defecto numeric default 0)
returns numeric language plpgsql immutable set search_path = '' as $$
begin
  if valor is null or valor = '' then return defecto; end if;
  if length(valor) > 13 or valor !~ '^[0-9]+([.][0-9]{1,2})?$'
    or valor::numeric > 999999999.99 then
    raise exception using message = 'Captura un importe válido con hasta dos decimales.', errcode = '22023';
  end if;
  return valor::numeric;
end;
$$;

create function app_private.sicar_texto(valor text, etiqueta text, limite integer default 200)
returns text language plpgsql immutable set search_path = '' as $$
begin
  valor := btrim(coalesce(valor, ''));
  if length(valor) not between 1 and limite then
    raise exception using message = etiqueta || ' es obligatorio o excede la longitud permitida.', errcode = '22023';
  end if;
  return valor;
end;
$$;

-- Decimal port of web/business-rules.js, checked against the desktop examples.
create function app_private.sicar_calcular(monto numeric, modalidad text, datos jsonb,
    previo numeric default 0, neto_guardado numeric default null)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  nota numeric := least(monto, app_private.sicar_importe(datos->>'nota'));
  neto numeric;
  base numeric;
  ganancia numeric := 0;
  comision numeric := 0;
  tasa integer := 0;
  tasa_comision integer := 0;
  ajuste numeric := 0;
  pase numeric := app_private.sicar_importe(datos->>'pase');
  mixta_consigna numeric := 0;
  mixta_especial numeric := 0;
  objetivo numeric;
  ingresado numeric := app_private.sicar_importe(datos->>'pago', null);
  anterior numeric;
  abono numeric := 0;
  pago numeric;
  saldo numeric;
  auto boolean := false;
  informativo boolean := modalidad in ('Contado','Garantía','PXC','Bono','Regalo');
  admite_abonos boolean := modalidad in ('Consigna','Especial','Especial/Consigna','Especial 60%','Promotora 50%');
  espera boolean := modalidad in ('Especial','Especial/Consigna','Especial 60%','Promotora 50%');
begin
  if modalidad is null or modalidad not in ('Consigna','Especial','Especial/Consigna','Contado','Garantía','PXC','Bono','Regalo','Especial 60%','Promotora 50%','Consigna/PXC') then
    raise exception using message = 'Selecciona una modalidad válida.', errcode = '22023';
  end if;
  if modalidad in ('Garantía','PXC','Bono') then nota := 0; end if;
  neto := case when modalidad in ('Consigna','Promotora 50%') then coalesce(neto_guardado, monto - nota) else monto - nota end;
  if neto_guardado is null and modalidad in ('Consigna','Promotora 50%')
    and neto < 1000 and ingresado > neto and ingresado >= 1000 and mod(ingresado, 1000) = 0 then
    neto := ingresado;
    nota := greatest(monto - neto, 0);
    auto := true;
  end if;
  base := neto;
  objetivo := neto;

  case modalidad
    when 'Consigna','Consigna/PXC' then
      if modalidad = 'Consigna/PXC' and pase > 0 then
        pase := greatest(pase, 5000 - neto);
        neto := neto + pase;
        base := neto;
      end if;
      tasa := case when base >= 5000 then 50 when base >= 1000 then 35 else 0 end;
      tasa_comision := case when base >= 5000 then 10 when base >= 1000 then 15 else 0 end;
      ganancia := round(base * tasa / 100);
      comision := round(base * tasa_comision / 100);
      objetivo := round(neto - ganancia);
    when 'Especial','Contado' then
      base := least(app_private.sicar_importe(datos->>'aplicado',neto),neto);
      objetivo := base;
      if modalidad = 'Especial' then tasa_comision := 10; comision := round(base / 10); end if;
    when 'Especial/Consigna' then
      mixta_consigna := app_private.sicar_importe(datos->>'consigna');
      mixta_especial := app_private.sicar_importe(datos->>'especial');
      base := mixta_consigna + mixta_especial;
      if least(mixta_consigna,mixta_especial) <= 0 or base > neto then
        raise exception using message = 'Captura importes positivos de Consigna y Especial cuya suma no supere el neto.', errcode='22023';
      end if;
      objetivo := base;
      ajuste := neto - base;
      tasa_comision := 10;
      comision := round(base / 10);
    when 'Especial 60%' then
      objetivo := round(neto * 0.40);
      ajuste := greatest(neto - objetivo, 0);
      tasa_comision := 10;
    when 'Promotora 50%' then
      if base < 1000 then raise exception using message = 'Promotora 50% requiere mínimo $1,000.', errcode = '22023'; end if;
      objetivo := round(neto * 0.50);
      ajuste := neto - objetivo;
      tasa_comision := 10;
      comision := round(base / 10);
    when 'Regalo' then objetivo := 0;
    else null;
  end case;

  anterior := greatest(objetivo - previo, 0);
  case modalidad
    when 'Regalo' then pago := 0;
    when 'Consigna/PXC' then pago := objetivo;
    when 'Contado' then pago := anterior;
    when 'Garantía','PXC','Bono' then pago := app_private.sicar_importe(datos->>'aplicado');
    else
      abono := case when modalidad = 'Especial/Consigna' or auto then anterior
                   else least(coalesce(ingresado, case when neto_guardado is not null then 0 else anterior end), anterior) end;
      pago := previo + abono;
      if modalidad <> 'Consigna' then pago := least(pago, objetivo); end if;
  end case;
  if modalidad in ('Contado','Garantía','PXC','Bono') and app_private.sicar_importe(datos->>'aplicado') <= 0 then
    raise exception using message = 'Este concepto requiere un monto aplicado mayor a cero.', errcode='22023';
  end if;
  if modalidad = 'Especial 60%' then comision := round(pago / 10); end if;
  saldo := greatest(objetivo - pago, 0);
  if modalidad = 'Consigna' then saldo := greatest(monto - nota - ganancia - pago,0); end if;
  if modalidad in ('Especial','Contado') and base = 0 then saldo := greatest(neto - pago, 0); end if;
  if modalidad = 'Regalo' then saldo := neto; end if;
  if neto <= 0 then saldo := 0; end if;

  return jsonb_build_object('tipo', modalidad, 'nota', nota, 'neto', neto, 'base', base,
    'consigna',mixta_consigna,'especial',mixta_especial,'ganancia',ganancia,'tasa',tasa,
    'comision',comision,'tasa_comision',tasa_comision,'pago',pago,'abono',abono,'ajuste',ajuste,
    'pase',pase,'saldo',saldo,'con_abonos',admite_abonos,
    'dev_todo', modalidad = 'Consigna' and neto = 0 and nota = monto,
    'elegible', not informativo and pago > 0 and comision > 0 and (not espera or saldo = 0));
end;
$$;

create function app_private.sicar_resumen(grupo bigint)
returns jsonb language sql stable set search_path = '' as $$
  with totales as (
    select coalesce((select sum(c.pago_cliente) from public.cobranzas c
      where c.id_grupo = grupo and c.tipo not in ('Contado','Garantía','PXC','Bono','Regalo')), 0) as cobros,
    coalesce((select sum(case
      when d.tipo in ('Contado','Cartón') then d.pago
      when d.tipo = 'Bono en Efectivo' then -d.pago
      when d.tipo in ('PXC','Garantía') or d.tipo like 'Bono%' then d.diferencia
      else 0 end) from public.diferencias d where d.id_grupo = grupo), 0) as differences,
    coalesce((select sum(c.monto) from public.comisiones_pago c where c.id_grupo = grupo and c.pagada), 0) as commissions,
    coalesce((select sum(c.monto) from public.comisiones_atrasadas c where c.id_grupo = grupo), 0) as overdue,
    coalesce((select sum(r.monto_abono) from public.recuperaciones r where r.id_grupo = grupo), 0) as recoveries,
    coalesce((select sum(i.costo) from public.inscripciones i where i.id_grupo = grupo), 0) as enrollments
  )
  select to_jsonb(t) || jsonb_build_object('total', cobros + differences - commissions - overdue + recoveries + enrollments)
  from totales t;
$$;

-- A sale belongs to an advisor. Its assigned cut is determined on the first collection.
create or replace function app_private.sicar_puede_ver_venta(venta bigint, asesor bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (
    app_private.es_admin()
    or exists (select 1 from public.cobranzas c where c.id_venta=venta and app_private.puede_ver_grupo(c.id_grupo))
    or (
      not exists (select 1 from public.cobranzas c where c.id_venta=venta)
      and exists (select 1 from public.grupos g where g.id_asesor=asesor and g.abierto and app_private.puede_ver_grupo(g.id))
    )
  );
$$;
revoke all on function app_private.sicar_puede_ver_venta(bigint,bigint) from public, anon, authenticated;
grant execute on function app_private.sicar_puede_ver_venta(bigint,bigint) to authenticated;
drop policy ventas_lectura on public.ventas;
create policy ventas_lectura on public.ventas for select to authenticated
  using (app_private.sicar_puede_ver_venta(id,id_asesor));

create function app_private.sicar_objetivos(grupo bigint)
returns jsonb language sql stable set search_path='' as $$
  with documentos as (
    select btrim(v.cliente_nombre) as nombre, v.folio, v.id, v.fecha,
      case c.tipo when 'Especial 60%' then c.pago_cliente when 'Especial' then c.monto_base
        else greatest(c.monto_base,c.monto_neto) end as base
    from public.cobranzas c join public.ventas v on v.id=c.id_venta
    where c.id_grupo=grupo and c.tipo in ('Consigna','Consigna/PXC','Promotora 50%','Especial','Especial 60%')
      and btrim(v.cliente_nombre)<>''
  ), personas as (
    select distinct on (lower(nombre)) nombre,folio,base
    from documentos where base>0 order by lower(nombre),base desc,fecha,id
  ), nivel as (
    select count(*) filter (where base>=1000) as n, count(*) filter (where base>=1500) as candidatas from personas
  ), candidatas as (
    select nombre,folio,base,row_number() over (order by base desc,nombre,folio) as lugar from personas where base>=1500
  ), premios as (
    select c.*, case
      when n>=20 then (array[1700,1200,700])[lugar::int]
      when n>=15 then (array[1200,500,300])[lugar::int]
      when n>=10 then (array[1200,500])[lugar::int]
      when n>=7 and lugar=1 then 700
    end as premio
    from candidatas c cross join nivel
    where lugar<=3
  )
  select jsonb_build_object('nivel',n,'personasMinimo1500',candidatas,
    'bonoCasa',case when n<7 then 0 when n<=20 then n*100 when n<50 then 2000 else 5000 end,
    'bonoEfectivo',case when n>=20 then 1000 when n>=15 then 700 else 0 end,
    'premios',coalesce((select jsonb_agg(jsonb_build_object('lugar',p.lugar,'nombre',p.nombre,
      'folio',p.folio,'monto',p.base,'premio',p.premio) order by p.lugar)
      from premios p where p.premio>0),'[]'))
  from nivel;
$$;

create function app_private.sicar_ejecutar(operacion uuid, accion text, datos jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
<<cmd>>
declare
  actor uuid := auth.uid();
  perfil public.perfiles%rowtype;
  grupo public.grupos%rowtype;
  venta public.ventas%rowtype;
  anterior public.cobranzas%rowtype;
  cobro public.cobranzas%rowtype;
  comision public.comisiones_pago%rowtype;
  atrasada public.comisiones_atrasadas%rowtype;
  arqueo public.arqueos%rowtype;
  diferencia public.diferencias%rowtype;
  id_grupo bigint := nullif(datos->>'group','')::bigint;
  id bigint;
  id_asesor bigint;
  id_usuario uuid;
  nombre text;
  modalidad text;
  forma text;
  notas text;
  importe numeric;
  importe_aux numeric;
  abono numeric;
  previo_registrado numeric;
  total_gastos numeric := 0;
  datos_calculo jsonb;
  calculo jsonb;
  antes jsonb;
  despues jsonb;
  respuesta jsonb;
  solicitud jsonb := jsonb_build_object('accion',accion,'datos',datos);
  gasto jsonb;
  registro jsonb;
  resultado_guardado public.operaciones_idempotentes%rowtype;
  fecha_operacion timestamptz := statement_timestamp();
  fecha_negocio date := (fecha_operacion at time zone 'America/Mexico_City')::date;
  incorporadas integer := 0;
  duplicadas integer := 0;
  lugar integer;
  clave_bono text;
begin
  if actor is null then raise exception using message = 'Inicia sesión para guardar.', errcode = '42501'; end if;
  if operacion is null or accion is null or jsonb_typeof(datos) is distinct from 'object'
     or octet_length(datos::text) > 350000 then
    raise exception using message = 'Operación o datos inválidos.', errcode = '22023';
  end if;

  -- Serialize financial commands, including a close racing a payment.
  perform pg_advisory_xact_lock(747691386210128122);
  select p.* into perfil from public.perfiles p where p.id = actor and p.activo for share;
  if not found then raise exception using message = 'Tu cuenta no tiene acceso habilitado.', errcode = '42501'; end if;
  select o.* into resultado_guardado from public.operaciones_idempotentes o where o.id = operacion;
  if found then
    if resultado_guardado.id_usuario <> actor or resultado_guardado.resultado->'solicitud' is distinct from solicitud then
      raise exception using message = 'El identificador ya corresponde a otra operación.', errcode = '22023';
    end if;
    return resultado_guardado.resultado->'respuesta';
  end if;

  if accion in ('advisor.create','group.create','profile.set','group.assign','cobro.corregir')
     and perfil.rol <> 'admin' then
    raise exception using message = 'Esta acción requiere acceso de administrador.', errcode = '42501';
  end if;

  if accion in ('cobro.guardar','cobro.corregir') then
    select v.* into venta from public.ventas v where v.id = (datos->>'sale')::bigint for update;
    if not found then raise exception using message = 'Venta no disponible.', errcode = '42501'; end if;
    select c.* into anterior from public.cobranzas c where c.id_venta = venta.id for update;
    if anterior.id is not null then id_grupo := anterior.id_grupo; end if;
  elsif accion in ('commission.select','commission.pay') then
    select c.* into comision from public.comisiones_pago c where c.id=(datos->>'id')::bigint for update;
    id_grupo := comision.id_grupo;
  elsif accion = 'overdue.pay' then
    select c.* into atrasada from public.comisiones_atrasadas c where c.id=(datos->>'id')::bigint for update;
    id_grupo := atrasada.id_grupo;
  end if;

  if accion not in ('advisor.create','group.create','profile.set') then
    if not coalesce(app_private.puede_ver_grupo(id_grupo),false) then
      raise exception using message = 'Grupo no disponible para tu cuenta.', errcode = '42501';
    end if;
    select g.* into grupo from public.grupos g where g.id = id_grupo for update;
    if not found then raise exception using message = 'Grupo no disponible para tu cuenta.', errcode = '42501'; end if;
    if not grupo.abierto then raise exception using message = 'El corte está cerrado.', errcode = '55000'; end if;
  end if;

  case accion
    when 'advisor.create' then
      nombre := app_private.sicar_texto(datos->>'name','Nombre del asesor',100);
      if exists(select 1 from public.asesores a where lower(btrim(a.nombre))=lower(cmd.nombre)) then
        raise exception using message = 'Ya existe un asesor con ese nombre.', errcode='23505';
      end if;
      insert into public.asesores as a (nombre) values (nombre) returning a.id,to_jsonb(a) into id,despues;

    when 'group.create' then
      nombre := app_private.sicar_texto(datos->>'name','Nombre del grupo',100);
      id_asesor := (datos->>'advisor')::bigint;
      if not exists(select 1 from public.asesores a where a.id=id_asesor) then
        raise exception using message = 'Selecciona un asesor existente.', errcode='22023';
      end if;
      insert into public.grupos as g (nombre,id_asesor,comision_especial)
        values (nombre,id_asesor,coalesce((datos->>'special')::boolean,false)) returning g.id,to_jsonb(g) into id,despues;
      id_grupo := id;

    when 'group.rename' then
      antes := to_jsonb(grupo);
      update public.grupos as g set nombre=app_private.sicar_texto(datos->>'name','Nombre del grupo',100)
        where g.id=grupo.id returning g.id,to_jsonb(g) into id,despues;

    when 'sale.create','sale.import' then
      if accion = 'sale.create' then
        datos_calculo := jsonb_build_array(datos);
      else
        datos_calculo := datos->'rows';
      end if;
      if jsonb_typeof(datos_calculo) is distinct from 'array' or jsonb_array_length(datos_calculo) not between 1 and 2000 then
        raise exception using message = 'La importación debe tener de 1 a 2,000 ventas.', errcode='22023';
      end if;
      for registro in select value from jsonb_array_elements(datos_calculo) loop
        importe := app_private.sicar_importe(registro->>'amount');
        if importe <= 0 or registro->>'date' is null or (registro->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          raise exception using message = 'Captura una fecha válida y un importe mayor a cero.', errcode='22023';
        end if;
        insert into public.ventas as v (fecha,folio,cliente_nombre,monto,id_asesor)
          values ((registro->>'date')::date,app_private.sicar_texto(registro->>'folio','Folio',80),
            app_private.sicar_texto(registro->>'name','Cliente'),importe,grupo.id_asesor)
          on conflict (fecha,folio) do nothing returning v.id,to_jsonb(v) into id,despues;
        if found then incorporadas := incorporadas + 1; else duplicadas := duplicadas + 1; end if;
      end loop;
      if accion = 'sale.create' and duplicadas = 1 then
        raise exception using message = 'Ya existe ese folio en esa fecha.', errcode='23505';
      end if;
      if accion = 'sale.import' then
        respuesta := jsonb_build_object('insertadas',incorporadas,'duplicadas',duplicadas);
        despues := respuesta;
      end if;

    when 'cobro.guardar','cobro.corregir' then
      if venta.id_asesor <> grupo.id_asesor then
        raise exception using message = 'La venta pertenece a otro asesor.', errcode='42501';
      end if;
      if (datos->>'version')::bigint is distinct from anterior.version then
        raise exception using message = 'El cobro cambió desde que lo abriste. Recarga antes de continuar.', errcode='40001';
      end if;
      if accion = 'cobro.corregir' and anterior.id is null then
        raise exception using message = 'Primero registra el cobro.', errcode='22023';
      end if;
      forma := datos->>'method';
      if forma is null or forma not in ('Efectivo','Transferencia','Tarjeta') then
        raise exception using message = 'Selecciona una forma de pago válida.', errcode='22023';
      end if;
      notas := coalesce(datos->>'notes','');
      if length(notas)>300 then raise exception using message = 'Las observaciones admiten hasta 300 caracteres.', errcode='22023'; end if;
      modalidad := datos->>'tipo';
      datos_calculo := datos;
      if anterior.id is not null and accion = 'cobro.guardar' then
        modalidad := anterior.tipo;
        datos_calculo := jsonb_build_object('nota',anterior.nota_credito,'aplicado',anterior.monto_base,
           'pase',anterior.pase_cambio,'consigna',anterior.monto_consigna_mixta,
           'especial',anterior.monto_especial_mixta,'pago',coalesce(nullif(datos->>'pago',''),'0'));
      end if;
      if modalidad = 'Regalo' and anterior.id is null then return jsonb_build_object('regalo',true); end if;
      if modalidad = 'Regalo' then
        raise exception using message = 'Regalo no registra cobranza. Elige una modalidad que permita guardar la corrección.', errcode='22023';
      end if;
      if accion = 'cobro.corregir' and modalidad in ('Consigna','Especial','Especial 60%','Promotora 50%')
        and coalesce(datos->>'pago','') = '' then
        raise exception using message = 'Captura explícitamente el total corregido, incluso si queda en cero.', errcode='22023';
      end if;
      if anterior.id is not null and accion = 'cobro.guardar' then
        calculo := app_private.sicar_calcular(venta.monto, modalidad, datos_calculo, anterior.pago_cliente, anterior.monto_neto);
        if not (calculo->>'con_abonos')::boolean or (calculo->>'abono')::numeric <= 0 then
          raise exception using message = 'Captura un abono positivo en un cobro con saldo.', errcode='22023';
        end if;
      else
        calculo := app_private.sicar_calcular(venta.monto, modalidad, datos_calculo);
      end if;

      select c.* into comision from public.comisiones_pago c where c.id_cobranza=anterior.id;
      if anterior.id is not null then
        antes := jsonb_build_object('cobranza',to_jsonb(anterior),'comision',to_jsonb(comision));
      end if;
      insert into public.cobranzas as c (id_venta,id_grupo,fecha,tipo,nota_credito,monto_neto,monto_base,
        monto_consigna_mixta,monto_especial_mixta,ganancia_vendedora,porcentaje_ganancia,comision_promotora,
        pago_cliente,ajuste,pase_cambio,es_dev_todo,observaciones,saldo)
      values (venta.id,grupo.id,fecha_negocio,modalidad,(calculo->>'nota')::numeric,(calculo->>'neto')::numeric,
        (calculo->>'base')::numeric,(calculo->>'consigna')::numeric,(calculo->>'especial')::numeric,
        (calculo->>'ganancia')::numeric,(calculo->>'tasa')::int,(calculo->>'comision')::numeric,
        (calculo->>'pago')::numeric,(calculo->>'ajuste')::numeric,(calculo->>'pase')::numeric,
        (calculo->>'dev_todo')::boolean,notas,(calculo->>'saldo')::numeric)
      on conflict (id_venta) do update set
        tipo=excluded.tipo,nota_credito=excluded.nota_credito,monto_neto=excluded.monto_neto,monto_base=excluded.monto_base,
        monto_consigna_mixta=excluded.monto_consigna_mixta,monto_especial_mixta=excluded.monto_especial_mixta,
        ganancia_vendedora=excluded.ganancia_vendedora,porcentaje_ganancia=excluded.porcentaje_ganancia,
        comision_promotora=excluded.comision_promotora,pago_cliente=excluded.pago_cliente,ajuste=excluded.ajuste,
        pase_cambio=excluded.pase_cambio,es_dev_todo=excluded.es_dev_todo,observaciones=excluded.observaciones,
        saldo=excluded.saldo,version=c.version+1,
        comision20_manual=case when c.tipo=excluded.tipo then c.comision20_manual else false end
      returning c.* into cobro;
      id := cobro.id;

      if accion = 'cobro.corregir' then
        select coalesce(sum(a.monto),0) into previo_registrado from public.abonos a where a.id_venta=venta.id;
        abono := case when (calculo->>'con_abonos')::boolean then cobro.pago_cliente else 0 end - previo_registrado;
      elsif (calculo->>'con_abonos')::boolean then abono := (calculo->>'abono')::numeric;
      else abono := 0;
      end if;
      if abono <> 0 then
        insert into public.abonos (id_venta,id_grupo,monto,fecha,forma_pago,observaciones,id_operacion,es_correccion)
        values (venta.id,grupo.id,abono,fecha_operacion,forma,notas,operacion,accion='cobro.corregir');
      end if;
      if accion='cobro.corregir' and (anterior.tipo<>cobro.tipo or cobro.pago_cliente=0) then
        delete from public.comisiones_pago c where c.id_cobranza=cobro.id;
      end if;
      if (calculo->>'elegible')::boolean then
        insert into public.comisiones_pago as c (id_grupo,id_cobranza,cliente_nombre,concepto,monto,porcentaje)
          values (grupo.id,cobro.id,venta.cliente_nombre,modalidad,cobro.comision_promotora,(calculo->>'tasa_comision')::int)
        on conflict (id_cobranza) where id_cobranza is not null
          do update set monto=excluded.monto,porcentaje=excluded.porcentaje where not c.pagada;
      elsif accion='cobro.corregir' then
        delete from public.comisiones_pago c where c.id_cobranza=cobro.id and not c.pagada;
      end if;
      select c.* into comision from public.comisiones_pago c where c.id_cobranza=cobro.id;
      update public.cobranzas c set pago_promotora=coalesce(comision.pagada,false) where c.id=cobro.id returning c.* into cobro;
      despues := jsonb_build_object('cobranza',to_jsonb(cobro),'comision',to_jsonb(comision),'movimiento',abono);

    when 'bonus.register' then
      clave_bono := datos->>'bonus';
      calculo := app_private.sicar_objetivos(grupo.id);
      case clave_bono
        when 'casa' then
          importe := (calculo->>'bonoCasa')::numeric;
          modalidad := 'Bono de Casa';
          nombre := app_private.sicar_texto(datos->>'name','Nombre de la ganadora');
        when 'efectivo' then
          importe := (calculo->>'bonoEfectivo')::numeric;
          modalidad := 'Bono en Efectivo';
          nombre := app_private.sicar_texto(datos->>'name','Nombre de la ganadora');
        when 'premio-1','premio-2','premio-3' then
          lugar := right(clave_bono,1)::integer;
          modalidad := (array['Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar'])[lugar];
          select p->>'nombre',(p->>'premio')::numeric into nombre,importe
          from jsonb_array_elements(calculo->'premios') p where (p->>'lugar')::integer=lugar;
          if nombre is distinct from datos->>'name' then
            raise exception using message='La ganadora cambió. Actualiza los datos del grupo.',errcode='40001';
          end if;
        else raise exception using message='Tipo de bono inválido.',errcode='22023';
      end case;
      if coalesce(importe,0)<=0 or importe is distinct from app_private.sicar_importe(datos->>'expected') then
        raise exception using message='El importe autorizado cambió. Actualiza los datos del grupo.',errcode='40001';
      end if;
      if exists(select 1 from public.diferencias d where d.id_grupo=grupo.id and d.tipo=modalidad
        and (d.monto_otorgado>0 or d.pago>0)) then
        raise exception using message='Este bono ya fue registrado en el grupo.',errcode='23505';
      end if;
      if clave_bono='efectivo' then
        importe_aux := importe;
        notas := 'Bono en efectivo completo';
      else
        importe_aux := app_private.sicar_importe(datos->>'documentAmount');
        if importe_aux<=0 then raise exception using message='Captura el total del documento de SICAR.',errcode='22023'; end if;
        notas := 'Total del documento SICAR: ' || importe_aux::text;
        importe_aux := greatest(importe,importe_aux);
      end if;
      insert into public.diferencias (id_grupo,folio,cliente_nombre,tipo,monto_otorgado,pago,observaciones,clave_bono)
        values (grupo.id,case when clave_bono='efectivo' then 'BONO-EFECTIVO-G'||grupo.id::text
          else app_private.sicar_texto(datos->>'folio','Folio SICAR',80) end,
          nombre,modalidad,importe,importe_aux,notas,clave_bono) returning * into diferencia;
      id := diferencia.id;
      despues := to_jsonb(diferencia);

    when 'difference.create' then
      modalidad := datos->>'tipo';
      if modalidad is null or modalidad not in ('PXC','Garantía','Contado','Cartón','REGALO X VTA ESP','REGALO AUTORIZADO',
        'CANCELACION N. CREDITO','DEVOLUCION N. CREDITO','Bono Invitada','Bono Primer Lugar','Bono Segundo Lugar',
        'Bono Tercer Lugar','Bono de Casa','Bono en Efectivo') then
        raise exception using message = 'Concepto inválido.', errcode='22023';
      end if;
      if modalidad in ('Bono de Casa','Bono en Efectivo','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar') then
        raise exception using message='Registra este concepto desde el módulo Bonos.',errcode='22023';
      end if;
      importe := app_private.sicar_importe(datos->>'amount');
      importe_aux := app_private.sicar_importe(datos->>'paid');
      if importe = 0 and importe_aux = 0 then
        raise exception using message = 'Captura un monto o pago mayor a cero.', errcode='22023';
      end if;
      insert into public.diferencias (id_grupo,folio,cliente_nombre,tipo,monto_otorgado,pago,observaciones)
        values (grupo.id,app_private.sicar_texto(datos->>'folio','Folio',80),app_private.sicar_texto(datos->>'name','Cliente'),
          modalidad,importe,importe_aux,left(coalesce(datos->>'notes',''),300)) returning * into diferencia;
      id := diferencia.id;
      if modalidad='Contado' and round(importe_aux/10)>0 then
        insert into public.comisiones_pago (id_grupo,id_diferencia,cliente_nombre,concepto,monto,porcentaje,preseleccionada)
          values (grupo.id,diferencia.id,diferencia.cliente_nombre,'Contado',round(importe_aux/10),10,true);
      end if;
      despues := to_jsonb(diferencia);

    when 'recovery.create','enrollment.create','overdue.create' then
      importe := app_private.sicar_importe(datos->>'amount');
      nombre := app_private.sicar_texto(datos->>'name','Cliente');
      if importe <= 0 then raise exception using message = 'El importe debe ser mayor a cero.', errcode='22023'; end if;
      if accion = 'recovery.create' then
        insert into public.recuperaciones as r (id_grupo,folio,cliente_nombre,monto_abono,tipo,mes,grupo_origen)
          values (grupo.id,app_private.sicar_texto(datos->>'folio','Folio',80),nombre,importe,datos->>'tipo',
            upper(app_private.sicar_texto(datos->>'month','Mes',40)),app_private.sicar_texto(datos->>'originGroup','Grupo de origen',100))
          returning r.id,to_jsonb(r) into id,despues;
      elsif accion = 'enrollment.create' then
        insert into public.inscripciones as i (id_grupo,cliente_nombre,costo)
          values (grupo.id,nombre,importe) returning i.id,to_jsonb(i) into id,despues;
      else
        insert into public.comisiones_atrasadas as c (id_grupo,folio,cliente_nombre,monto,mes)
          values (grupo.id,app_private.sicar_texto(datos->>'folio','Grupo de referencia',100),nombre,importe,
            app_private.sicar_texto(datos->>'month','Mes',40)) returning c.id,to_jsonb(c) into id,despues;
      end if;

    when 'commission.select','commission.pay' then
      if comision.pagada then raise exception using message = 'La comisión ya se pagó.', errcode='55000'; end if;
      antes := to_jsonb(comision);
      if accion = 'commission.select' then
        update public.comisiones_pago as c set preseleccionada=not c.preseleccionada where c.id=comision.id
          returning c.id,to_jsonb(c) into id,despues;
      else
        update public.comisiones_pago as c set pagada=true,fecha_pago=fecha_operacion where c.id=comision.id
          returning c.id,to_jsonb(c) into id,despues;
        update public.cobranzas as c set pago_promotora=true where c.id=comision.id_cobranza;
      end if;

    when 'overdue.pay' then
      if atrasada.fecha_pago is not null then raise exception using message = 'La comisión ya se pagó.', errcode='55000'; end if;
      antes := to_jsonb(atrasada);
      update public.comisiones_atrasadas as c set fecha_pago=fecha_operacion where c.id=atrasada.id
        returning c.id,to_jsonb(c) into id,despues;

    when 'group.close' then
      datos_calculo := coalesce(datos->'expenses','[]');
      if jsonb_typeof(datos_calculo) is distinct from 'array' or jsonb_array_length(datos_calculo)>100 then
        raise exception using message = 'Captura hasta 100 gastos por corte.', errcode='22023';
      end if;
      for gasto in select value from jsonb_array_elements(datos_calculo) loop
        importe := app_private.sicar_importe(gasto->>'monto');
        if importe <= 0 then raise exception using message = 'El gasto debe ser mayor a cero.', errcode='22023'; end if;
        perform app_private.sicar_texto(gasto->>'concept','Concepto del gasto');
        total_gastos := total_gastos + importe;
      end loop;
      calculo := app_private.sicar_resumen(grupo.id);
      insert into public.arqueos (id_grupo,efectivo,deposito,total_gastos,importe_corte,resumen)
        values (grupo.id,app_private.sicar_importe(datos->>'cash'),app_private.sicar_importe(datos->>'deposit'),
          total_gastos,(calculo->>'total')::numeric,calculo) returning * into arqueo;
      insert into public.gastos_arqueo (id_arqueo,id_grupo,concepto,monto)
        select arqueo.id,grupo.id,btrim(value->>'concept'),app_private.sicar_importe(value->>'monto')
        from jsonb_array_elements(datos_calculo);
      update public.grupos g set abierto=false,cerrado_en=fecha_operacion where g.id=grupo.id;
      id := arqueo.id;
      antes := to_jsonb(grupo);
      despues := to_jsonb(arqueo);

    when 'profile.set' then
      nombre := app_private.sicar_texto(datos->>'name','Nombre',100);
      modalidad := datos->>'role';
      if modalidad is null or modalidad not in ('admin','usuario') or datos->>'active' not in ('true','false')
        or datos->>'active' is null then raise exception using message = 'Perfil inválido.', errcode='22023'; end if;
      select u.id into id_usuario from auth.users u where lower(u.email)=lower(btrim(datos->>'email'))
        and u.email_confirmed_at is not null;
      if not found then raise exception using message = 'La cuenta debe estar registrada y confirmar su correo.', errcode='22023'; end if;
      if id_usuario=actor and (modalidad<>'admin' or not (datos->>'active')::boolean) then
        raise exception using message = 'Tu propia cuenta administradora debe quedar activa.', errcode='42501';
      end if;
      select to_jsonb(p) into antes from public.perfiles p where p.id=id_usuario;
      insert into public.perfiles as p (id,nombre,rol,activo) values (id_usuario,nombre,modalidad,(datos->>'active')::boolean)
        on conflict on constraint perfiles_pkey do update set nombre=excluded.nombre,rol=excluded.rol,activo=excluded.activo
        returning to_jsonb(p) into despues;

    when 'group.assign' then
      id_usuario := (datos->>'user')::uuid;
      if not exists(select 1 from public.perfiles p where p.id=id_usuario and p.activo and p.rol='usuario') then
        raise exception using message = 'Selecciona un usuario activo.', errcode='22023';
      end if;
      if datos->>'assigned' not in ('true','false') or datos->>'assigned' is null then
        raise exception using message = 'Indica si el grupo se asigna o se retira.', errcode='22023';
      end if;
      select to_jsonb(g) into antes from public.grupo_usuarios g where g.id_grupo=grupo.id and g.id_usuario=cmd.id_usuario;
      if (datos->>'assigned')::boolean then
        insert into public.grupo_usuarios as g (id_grupo,id_usuario) values (grupo.id,id_usuario)
          on conflict do nothing;
        despues := jsonb_build_object('id_grupo',grupo.id,'id_usuario',id_usuario);
      else
        delete from public.grupo_usuarios g where g.id_grupo=grupo.id and g.id_usuario=cmd.id_usuario;
      end if;

    else raise exception using message = 'Operación desconocida.', errcode='22023';
  end case;

  respuesta := coalesce(respuesta, jsonb_build_object('id',id,'grupo',id_grupo));
  insert into public.auditoria (id_usuario,id_grupo,accion,antes,despues,id_operacion)
    values (actor,id_grupo,accion,antes,despues,operacion);
  insert into public.operaciones_idempotentes (id,id_usuario,resultado)
    values (operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$$;

create function public.sicar_ejecutar(operacion uuid, accion text, datos jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select app_private.sicar_ejecutar(operacion,accion,datos);
$$;

create function app_private.sicar_usuarios()
returns table (id uuid, email text, nombre text, rol text, activo boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app_private.es_admin() then raise exception using message = 'Solo administradores.', errcode='42501'; end if;
  return query select u.id,u.email::text,p.nombre,p.rol,p.activo
    from auth.users u left join public.perfiles p on p.id=u.id
    where u.email_confirmed_at is not null order by u.email;
end;
$$;

create function public.sicar_usuarios()
returns table (id uuid, email text, nombre text, rol text, activo boolean)
language sql stable security invoker set search_path = '' as $$
 select * from app_private.sicar_usuarios();
$$;

revoke all on function app_private.sicar_texto(text,text,integer),app_private.sicar_importe(text,numeric),
  app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric),app_private.sicar_resumen(bigint),app_private.sicar_objetivos(bigint)
  from public,anon,authenticated;
revoke all on function app_private.sicar_ejecutar(uuid,text,jsonb),public.sicar_ejecutar(uuid,text,jsonb),
  app_private.sicar_usuarios(),public.sicar_usuarios() from public,anon,authenticated;
grant execute on function app_private.sicar_ejecutar(uuid,text,jsonb),public.sicar_ejecutar(uuid,text,jsonb),
  app_private.sicar_usuarios(),public.sicar_usuarios() to authenticated;

-- All tables in this read are still filtered by their existing RLS policies.
create function public.sicar_estado()
returns jsonb language sql stable security invoker set search_path = '' as $$
 select jsonb_build_object(
  'groups',coalesce((select jsonb_agg(g order by g.id) from public.grupos g),'[]'),
  'advisors',coalesce((select jsonb_agg(a order by a.nombre,a.id) from public.asesores a),'[]'),
  'sales',coalesce((select jsonb_agg(v order by v.fecha desc,v.id desc) from public.ventas v),'[]'),
  'collections',coalesce((select jsonb_agg(c order by c.id) from public.cobranzas c),'[]'),
  'payments',coalesce((select jsonb_agg(a order by a.fecha,a.id) from public.abonos a),'[]'),
  'commissions',coalesce((select jsonb_agg(c order by c.id) from public.comisiones_pago c),'[]'),
  'differences',coalesce((select jsonb_agg(d order by d.id) from public.diferencias d),'[]'),
  'recoveries',coalesce((select jsonb_agg(r order by r.id) from public.recuperaciones r),'[]'),
  'enrollments',coalesce((select jsonb_agg(i order by i.id) from public.inscripciones i),'[]'),
  'overdue',coalesce((select jsonb_agg(c order by c.id) from public.comisiones_atrasadas c),'[]'),
  'closings',coalesce((select jsonb_agg(a order by a.id) from public.arqueos a),'[]'),
  'expenses',coalesce((select jsonb_agg(g order by g.id) from public.gastos_arqueo g),'[]'),
  'audit',coalesce((select jsonb_agg(h order by h.id) from (
    select a.id,a.fecha,a.accion,a.id_grupo,a.id_usuario,a.antes,a.despues
    from public.auditoria a order by a.id desc limit 250
  ) h),'[]'),
  'bonusPlans',coalesce((select jsonb_object_agg(g.id,app_private.sicar_objetivos(g.id)) from public.grupos g),'{}'),
  'assignments',coalesce((select jsonb_agg(g) from public.grupo_usuarios g),'[]')
 )
 where exists (select 1 from public.perfiles p where p.id=auth.uid() and p.activo);
$$;
revoke all on function public.sicar_estado() from public,anon,authenticated;
grant execute on function public.sicar_estado() to authenticated;

grant execute on function app_private.sicar_objetivos(bigint) to authenticated;

-- Request envelopes can include whole imported batches. Only the private command
-- reads them, even if a former operator retains an active authentication token.
revoke select on public.operaciones_idempotentes from authenticated;
