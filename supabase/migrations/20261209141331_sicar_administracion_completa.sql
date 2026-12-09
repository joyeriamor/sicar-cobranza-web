alter table public.recuperaciones
  add column total_deuda numeric(18,2) check (total_deuda>=0),
  add column saldo_restante numeric(18,2) check (saldo_restante>=0);
alter table public.comisiones_atrasadas
  add column id_comision_pago bigint unique references public.comisiones_pago(id) on delete cascade;
alter table public.abonos add column tipo_cobro text;
update public.abonos a set tipo_cobro=c.tipo from public.cobranzas c where c.id_venta=a.id_venta;

create function app_private.sicar_modalidad_abono()
returns trigger language plpgsql set search_path='' as $$
begin
  select c.tipo into new.tipo_cobro from public.cobranzas c where c.id_venta=new.id_venta;
  return new;
end;
$$;
revoke all on function app_private.sicar_modalidad_abono() from public,anon,authenticated;
create trigger sicar_modalidad_abono before insert on public.abonos
for each row execute function app_private.sicar_modalidad_abono();

-- Match only unambiguous historical copies of a commission paid in another cut.
with coincidencias as (
  select a.id as atraso,c.id as comision,count(*) over(partition by a.id) as pares_atraso,
    count(*) over(partition by c.id) as pares_comision
  from public.comisiones_atrasadas a join public.comisiones_pago c
    on c.pagada and c.id_grupo_pago=a.id_grupo and c.id_grupo<>a.id_grupo and c.fecha_pago=a.fecha_pago
    and a.fecha=a.fecha_pago and c.monto=a.monto and c.cliente_nombre=a.cliente_nombre
  left join public.cobranzas o on o.id=c.id_cobranza
  left join public.ventas v on v.id=o.id_venta
  left join public.diferencias d on d.id=c.id_diferencia
  where coalesce(v.folio,d.folio,'')=a.folio
)
update public.comisiones_atrasadas a set id_comision_pago=x.comision from coincidencias x
where x.atraso=a.id and x.pares_atraso=1 and x.pares_comision=1;

create index if not exists auditoria_operacion_idx on public.auditoria(id_operacion);

create table public.opciones_sicar (
  unica boolean primary key check (unica),
  imprimir_tickets boolean not null
);
insert into public.opciones_sicar values(true,false);
alter table public.opciones_sicar enable row level security;
create policy opciones_sicar_lectura on public.opciones_sicar for select to authenticated
  using (exists(select 1 from public.perfiles p where p.id=auth.uid() and p.activo));
revoke all on public.opciones_sicar from public,anon,authenticated;
grant select on public.opciones_sicar to authenticated;

create or replace function app_private.sicar_puede_ver_venta(venta bigint, asesor bigint)
returns boolean language sql stable security definer set search_path='' as $$
  select auth.uid() is not null and (
    app_private.es_admin()
    or exists(select 1 from public.cobranzas c where c.id_venta=venta and app_private.puede_ver_grupo(c.id_grupo))
    or exists(select 1 from public.abonos a where a.id_venta=venta and app_private.puede_ver_grupo(a.id_grupo))
    or exists(select 1 from public.inasistencias_corte a where a.id_venta=venta and app_private.puede_ver_grupo(a.id_grupo))
    or (not exists(select 1 from public.cobranzas c where c.id_venta=venta) and exists(
      select 1 from public.grupos g where g.id_asesor=asesor and g.abierto and app_private.puede_ver_grupo(g.id)
    ))
  );
$$;

do $$
declare codigo text;
begin
  codigo := pg_get_functiondef('app_private.sicar_resumen(bigint)'::regprocedure);
  if strpos(codigo,$a$    select coalesce((select sum(c.pago_cliente) from public.cobranzas c
      where c.id_grupo=grupo and c.tipo not in ('Contado','Garantía','PXC','Bono','Regalo')),0) as cobros,$a$)=0 then
    raise exception 'No se encontró el total de cobros esperado.';
  end if;
  execute replace(codigo,$a$    select coalesce((select sum(c.pago_cliente) from public.cobranzas c
      where c.id_grupo=grupo and c.tipo not in ('Contado','Garantía','PXC','Bono','Regalo')),0) as cobros,$a$,
    $b$    select
      coalesce((select sum(a.monto) from public.abonos a join public.cobranzas c on c.id_venta=a.id_venta
        where a.id_grupo=grupo and c.tipo not in ('Contado','Garantía','PXC','Bono','Regalo')),0)
      +coalesce((select sum(c.pago_cliente) from public.cobranzas c
        where c.id_grupo=grupo and c.tipo not in ('Contado','Garantía','PXC','Bono','Regalo')
          and not exists(select 1 from public.abonos a where a.id_venta=c.id_venta)),0) as cobros,$b$);

  codigo := pg_get_functiondef('app_private.sicar_gestionar_comisiones(uuid,text,jsonb)'::regprocedure);
  if strpos(codigo,$a$folio,cliente_nombre,monto,mes,fecha,fecha_pago)
          values(corte.id,coalesce(folio,''),comision.cliente_nombre,importe,mes_pago,momento_pago,momento_pago);$a$)=0 then
    raise exception 'No se encontró el registro de la comisión atrasada.';
  end if;
  execute replace(codigo,$a$folio,cliente_nombre,monto,mes,fecha,fecha_pago)
          values(corte.id,coalesce(folio,''),comision.cliente_nombre,importe,mes_pago,momento_pago,momento_pago);$a$,
    $b$folio,cliente_nombre,monto,mes,fecha,fecha_pago,id_comision_pago)
          values(corte.id,coalesce(folio,''),comision.cliente_nombre,importe,mes_pago,momento_pago,momento_pago,comision.id);$b$);
end;
$$;

create function app_private.sicar_admin_fecha(dia text, anterior timestamptz)
returns timestamptz language plpgsql stable set search_path='' as $$
begin
  if coalesce(dia,'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception using message='Captura una fecha válida.',errcode='22023';
  end if;
  return (dia::date + coalesce((anterior at time zone 'America/Mexico_City')::time,time '12:00'))
    at time zone 'America/Mexico_City';
end;
$$;

create function app_private.sicar_actualizar_arqueo(grupo bigint)
returns void language sql set search_path='' as $$
  update public.arqueos set resumen=r.datos,importe_corte=(r.datos->>'total')::numeric
  from (select app_private.sicar_resumen(grupo) as datos) r where id_grupo=grupo;
$$;
revoke all on function app_private.sicar_admin_fecha(text,timestamptz),app_private.sicar_actualizar_arqueo(bigint)
  from public,anon,authenticated;

create function app_private.sicar_admin_operar(operacion uuid, accion text, datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  solicitud jsonb := jsonb_build_object('accion',accion,'datos',datos);
  recibo public.operaciones_idempotentes%rowtype;
  registro bigint;
  tabla text;
  antes jsonb;
  despues jsonb;
  respuesta jsonb;
  grupo bigint;
  grupo_pago bigint;
  afectado bigint;
  destino public.grupos%rowtype;
  origen public.grupos%rowtype;
  cobro public.cobranzas%rowtype;
  abono public.abonos%rowtype;
  migrar_cobro boolean;
  cliente text;
  importe numeric;
  fecha_capturada timestamptz;
  fecha_pago_capturada timestamptz;
  tasa_capturada integer;
  concepto_capturado text;
  modalidad text;
begin
  if actor is null then raise exception using message='Inicia sesión para continuar.',errcode='42501'; end if;
  if operacion is null or jsonb_typeof(datos) is distinct from 'object' or octet_length(datos::text)>4000 then
    raise exception using message='Datos de administración inválidos.',errcode='22023';
  end if;
  perform pg_advisory_xact_lock(747691386210128122);
  perform 1 from public.perfiles p where p.id=actor and p.activo and p.rol='admin' for share;
  if not found then raise exception using message='Esta acción requiere acceso de administrador.',errcode='42501'; end if;
  select * into recibo from public.operaciones_idempotentes where id=operacion;
  if found then
    if recibo.id_usuario<>actor or recibo.resultado->'solicitud' is distinct from solicitud then
      raise exception using message='El identificador ya corresponde a otra operación.',errcode='22023';
    end if;
    return recibo.resultado->'respuesta';
  end if;

  if accion='admin.tickets' then
    if jsonb_typeof(datos->'enabled') is distinct from 'boolean' then
      raise exception using message='Elige si los tickets están activos.',errcode='22023';
    end if;
    select to_jsonb(o) into antes from public.opciones_sicar o where unica;
    update public.opciones_sicar as o set imprimir_tickets=(datos->>'enabled')::boolean where unica returning to_jsonb(o) into despues;
  elsif accion='admin.group.remove' then
    select g.* into origen from public.grupos g where g.id=(datos->>'group')::bigint for update;
    if not found or not origen.abierto then raise exception using message='Selecciona un grupo abierto.',errcode='55000'; end if;
    if datos->>'confirmation' is distinct from origen.nombre then
      raise exception using message='Escribe el nombre exacto del grupo para confirmar.',errcode='22023';
    end if;
    grupo:=origen.id;
    if exists(select 1 from public.abonos a join public.cobranzas c on c.id_venta=a.id_venta
              where a.id_grupo<>c.id_grupo and grupo in (a.id_grupo,c.id_grupo))
      or exists(select 1 from public.comisiones_pago c where c.pagada
             and c.id_grupo<>coalesce(c.id_grupo_pago,c.id_grupo) and grupo in (c.id_grupo,c.id_grupo_pago)) then
      raise exception using message='Hay abonos o comisiones vinculados a otro corte. Corrige esos movimientos antes de eliminar el grupo.',errcode='55000';
    end if;
    antes:=to_jsonb(origen);
    delete from public.abonos where id_grupo=grupo;
    delete from public.comisiones_pago where id_grupo=grupo or id_grupo_pago=grupo;
    delete from public.comisiones_atrasadas where id_grupo=grupo;
    delete from public.inasistencias_corte where id_grupo=grupo;
    delete from public.gastos_arqueo where id_grupo=grupo;
    delete from public.arqueos where id_grupo=grupo;
    delete from public.recuperaciones where id_grupo=grupo;
    delete from public.inscripciones where id_grupo=grupo;
    delete from public.diferencias where id_grupo=grupo;
    delete from public.cobranzas where id_grupo=grupo;
    delete from public.grupo_usuarios where id_grupo=grupo;
    update public.auditoria set id_grupo=null where id_grupo=grupo;
    delete from public.grupos where id=grupo;
    despues:=jsonb_build_object('grupo_eliminado',grupo);
    grupo:=null;
  elsif accion='admin.group.move' then
    select g.* into origen from public.grupos g where g.id=(datos->>'group')::bigint for update;
    select g.* into destino from public.grupos g where g.id=(datos->>'target')::bigint for update;
    if origen.id is null or destino.id is null or not destino.abierto or origen.id=destino.id then
      raise exception using message='Elige un grupo de destino abierto y distinto al grupo de origen.',errcode='22023';
    end if;
    grupo:=origen.id;
    if datos->>'kind'='payment' then
      select a.* into abono from public.abonos a where a.id=(datos->>'id')::uuid and a.id_grupo=grupo for update;
      if not found then raise exception using message='El abono ya no está en el grupo indicado.',errcode='55000'; end if;
      if not origen.abierto then raise exception using message='El corte de origen está cerrado.',errcode='55000'; end if;
      select c.* into cobro from public.cobranzas c where c.id_venta=abono.id_venta for update;
      migrar_cobro:=cobro.id_grupo=grupo and abono.id=(
        select a.id from public.abonos a left join public.auditoria h on h.id_operacion=a.id_operacion
        where a.id_venta=abono.id_venta order by a.fecha desc,h.id desc nulls last,a.id desc limit 1
      );
      antes:=jsonb_build_object('abono',to_jsonb(abono),'cobro',to_jsonb(cobro));
      update public.abonos set id_grupo=destino.id where id=abono.id;
    elsif datos->>'kind'='collection' then
      select c.* into cobro from public.cobranzas c where c.id=(datos->>'id')::bigint and c.id_grupo=grupo for update;
      if not found then raise exception using message='El cobro ya no está en el grupo indicado.',errcode='55000'; end if;
      if exists(select 1 from public.abonos a where a.id_venta=cobro.id_venta) then
        raise exception using message='Selecciona el abono exacto de ese folio.',errcode='55000';
      end if;
      if not origen.abierto and cobro.pago_cliente<>0 then raise exception using message='El corte de origen está cerrado.',errcode='55000'; end if;
      migrar_cobro:=true;
      antes:=jsonb_build_object('cobro',to_jsonb(cobro));
    else raise exception using message='Elige un movimiento válido.',errcode='22023';
    end if;
    if migrar_cobro then
      insert into public.comisiones_atrasadas(id_grupo,folio,cliente_nombre,monto,mes,fecha,fecha_pago,id_comision_pago)
      select grupo,v.folio,c.cliente_nombre,c.monto,to_char(c.fecha_pago at time zone 'America/Mexico_City','YYYY-MM'),
        c.fecha_pago,c.fecha_pago,c.id
      from public.comisiones_pago c join public.ventas v on v.id=cobro.id_venta
      where c.id_cobranza=cobro.id and c.id_grupo=grupo and c.pagada and coalesce(c.id_grupo_pago,grupo)=grupo
      on conflict (id_comision_pago) do nothing;
      update public.cobranzas as c set id_grupo=destino.id,version=c.version+1 where id=cobro.id;
      update public.ventas set id_asesor=destino.id_asesor where id=cobro.id_venta;
      update public.comisiones_pago as c set id_grupo=destino.id,
        id_grupo_pago=case when c.pagada then coalesce(c.id_grupo_pago,grupo) end where id_cobranza=cobro.id and c.id_grupo=grupo;
    end if;
    despues:=jsonb_build_object('destino',destino.id,'cobro_movido',coalesce(migrar_cobro,false));
  elsif accion in ('admin.record.edit','admin.record.delete') then
    tabla:=case datos->>'kind' when 'enrollments' then 'inscripciones' when 'commissions' then 'comisiones_pago'
      when 'overdue' then 'comisiones_atrasadas' when 'differences' then 'diferencias' when 'recoveries' then 'recuperaciones' end;
    if tabla is null then raise exception using message='Selecciona un tipo de registro válido.',errcode='22023'; end if;
    registro:=(datos->>'id')::bigint;
    execute format('select to_jsonb(t),id_grupo from public.%I t where id=$1 for update',tabla) into antes,grupo using registro;
    if antes is null or (tabla='comisiones_pago' and antes->>'pagada' is distinct from 'true')
      or (tabla='comisiones_atrasadas' and antes->>'id_comision_pago' is not null) then
      raise exception using message='El registro ya no está disponible en este listado.',errcode='55000';
    end if;
    if tabla='comisiones_pago' then grupo_pago:=coalesce((antes->>'id_grupo_pago')::bigint,grupo);
    elsif tabla='diferencias' then
      select coalesce(c.id_grupo_pago,c.id_grupo) into grupo_pago from public.comisiones_pago c where c.id_diferencia=registro and c.pagada;
    end if;
    if accion='admin.record.delete' then
      if datos->>'confirmation' is distinct from 'ELIMINAR' then
        raise exception using message='Confirma ELIMINAR para borrar el registro.',errcode='22023';
      end if;
      if tabla='diferencias' then delete from public.comisiones_pago where id_diferencia=registro; end if;
      execute format('delete from public.%I where id=$1',tabla) using registro;
    else
      cliente:=app_private.sicar_texto(datos->>'name','Cliente');
      importe:=app_private.sicar_importe(datos->>'amount');
      fecha_capturada:=app_private.sicar_admin_fecha(datos->>'date',coalesce(antes->>'fecha',antes->>'fecha_generacion')::timestamptz);
      fecha_pago_capturada:=case when nullif(datos->>'paidAt','') is not null then
        app_private.sicar_admin_fecha(datos->>'paidAt',(antes->>'fecha_pago')::timestamptz) end;
      case tabla
        when 'inscripciones' then
          update public.inscripciones set cliente_nombre=cliente,costo=importe,fecha=fecha_capturada
            where id=registro;
        when 'comisiones_pago' then
          tasa_capturada:=(datos->>'percent')::integer;
          if tasa_capturada is null or tasa_capturada not between 0 and 100 then
            raise exception using message='El porcentaje debe estar entre 0 y 100.',errcode='22023';
          end if;
          concepto_capturado:=app_private.sicar_texto(datos->>'concept','Concepto');
          update public.comisiones_pago set cliente_nombre=cliente,monto=importe,concepto=concepto_capturado,porcentaje=tasa_capturada,
              fecha_generacion=fecha_capturada,fecha_pago=fecha_pago_capturada,pagada=fecha_pago_capturada is not null,preseleccionada=false,
              id_grupo_pago=case when fecha_pago_capturada is not null then (antes->>'id_grupo_pago')::bigint end
            where id=registro;
          if fecha_pago_capturada is null then delete from public.comisiones_atrasadas where id_comision_pago=registro;
          else update public.comisiones_atrasadas set monto=importe,cliente_nombre=cliente,fecha_pago=fecha_pago_capturada where id_comision_pago=registro;
          end if;
        when 'comisiones_atrasadas' then
          update public.comisiones_atrasadas set cliente_nombre=cliente,folio=app_private.sicar_texto(datos->>'folio','Folio',100),
              monto=importe,fecha=fecha_capturada,fecha_pago=fecha_pago_capturada where id=registro;
        when 'diferencias' then
          modalidad:=app_private.sicar_texto(datos->>'concept','Concepto',100);
          update public.diferencias set cliente_nombre=cliente,folio=app_private.sicar_texto(datos->>'folio','Folio',80),
              monto_otorgado=importe,pago=app_private.sicar_importe(datos->>'payment'),tipo=modalidad,fecha=fecha_capturada where id=registro;
        when 'recuperaciones' then
          update public.recuperaciones set cliente_nombre=cliente,folio=app_private.sicar_texto(datos->>'folio','Folio',80),
              monto_abono=importe,tipo=datos->>'concept',fecha=fecha_capturada,
              total_deuda=case when nullif(datos->>'debt','') is not null then app_private.sicar_importe(datos->>'debt') end,
              saldo_restante=case when nullif(datos->>'balance','') is not null then app_private.sicar_importe(datos->>'balance') end
            where id=registro;
      end case;
      execute format('select to_jsonb(t) from public.%I t where id=$1',tabla) into despues using registro;
    end if;
    if tabla='comisiones_pago' and antes->>'id_cobranza' is not null then
      update public.cobranzas set pago_promotora=coalesce((despues->>'pagada')::boolean,false) where id=(antes->>'id_cobranza')::bigint;
    end if;
  else raise exception using message='Acción de administración inválida.',errcode='22023';
  end if;

  foreach afectado in array array[grupo,grupo_pago,destino.id] loop
    if afectado is not null then perform app_private.sicar_actualizar_arqueo(afectado); end if;
  end loop;
  respuesta:=jsonb_build_object('guardado',true);
  insert into public.auditoria(id_usuario,id_grupo,accion,antes,despues,id_operacion) values(actor,grupo,accion,antes,despues,operacion);
  insert into public.operaciones_idempotentes(id,id_usuario,resultado)
    values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$$;
revoke all on function app_private.sicar_admin_operar(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_admin_operar(uuid,text,jsonb) to authenticated;

do $$
declare codigo text;
begin
  codigo:=pg_get_functiondef('public.sicar_estado()'::regprocedure);
  if strpos(codigo,$a$  'absences',coalesce$a$)=0 then raise exception 'No se encontró el estado esperado de SICAR.'; end if;
  execute replace(codigo,$a$  'absences',coalesce$a$,$b$  'ticketsEnabled',coalesce((select o.imprimir_tickets from public.opciones_sicar o where o.unica),false),
  'absences',coalesce$b$);

  codigo:=pg_get_functiondef('public.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  if strpos(codigo,$a$    when accion='operation.reset'$a$)=0 then raise exception 'No se encontró el despacho esperado de SICAR.'; end if;
  execute replace(codigo,$a$    when accion='operation.reset'$a$,$b$    when accion in ('admin.tickets','admin.group.remove','admin.group.move','admin.record.edit','admin.record.delete') then
      app_private.sicar_admin_operar(operacion,accion,datos)
    when accion='operation.reset'$b$);
end;
$$;
