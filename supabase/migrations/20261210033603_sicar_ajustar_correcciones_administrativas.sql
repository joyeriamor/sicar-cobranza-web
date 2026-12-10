create or replace function app_private.sicar_admin_fecha(dia text, anterior timestamptz)
returns timestamptz language plpgsql stable set search_path='' as $$
begin
  if coalesce(dia,'') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$' then
    return dia::timestamp at time zone 'America/Mexico_City';
  end if;
  if coalesce(dia,'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception using message='Captura una fecha válida.',errcode='22023';
  end if;
  return (dia::date + coalesce((anterior at time zone 'America/Mexico_City')::time,time '12:00'))
    at time zone 'America/Mexico_City';
end;
$$;

-- A linked overdue payment and its commission describe the same disbursement.
do $$
declare
  codigo text := pg_get_functiondef('app_private.sicar_admin_operar(uuid,text,jsonb)'::regprocedure);
  cambio record;
begin
  for cambio in select * from (values
    ($a$  elsif accion='admin.group.remove' then$a$,
     $b$  elsif accion='admin.advisor.remove' then
    registro:=(datos->>'advisor')::bigint;
    select to_jsonb(a) into antes from public.asesores a where a.id=registro for update;
    if not found then raise exception using message='El asesor ya no está disponible.',errcode='55000'; end if;
    if exists(select 1 from public.grupos where id_asesor=registro)
      or exists(select 1 from public.ventas where id_asesor=registro) then
      raise exception using message='El asesor tiene grupos o folios registrados.',errcode='55000';
    end if;
    delete from public.asesores where id=registro;
    despues:=jsonb_build_object('asesor_eliminado',registro);
  elsif accion='admin.group.reopen' then
    select g.* into origen from public.grupos g where g.id=(datos->>'group')::bigint for update;
    if not found or origen.abierto then
      raise exception using message='Selecciona un corte cerrado para reabrir.',errcode='55000';
    end if;
    if datos->>'closedAt' is null or (datos->>'closedAt')::timestamptz is distinct from origen.cerrado_en then
      raise exception using message='El corte cambió desde que lo abriste. Recarga antes de continuar.',errcode='40001';
    end if;
    if exists(select 1 from public.grupos g where g.abierto and lower(btrim(g.nombre))=lower(btrim(origen.nombre))) then
      raise exception using message='Ya hay un corte abierto con el mismo nombre. Ciérralo antes de reabrir este.',errcode='55000';
    end if;
    grupo:=origen.id;
    antes:=jsonb_build_object('grupo',to_jsonb(origen),
      'arqueo',(select to_jsonb(a) from public.arqueos a where a.id_grupo=grupo),
      'gastos',coalesce((select jsonb_agg(g order by g.id) from public.gastos_arqueo g where g.id_grupo=grupo),'[]'));
    delete from public.gastos_arqueo where id_grupo=grupo;
    delete from public.arqueos where id_grupo=grupo;
    update public.grupos g set abierto=true,cerrado_en=null,cerrado_por=null
      where g.id=grupo returning to_jsonb(g) into despues;
  elsif accion='admin.group.remove' then$b$),
    ($a$  grupo_pago bigint;$a$, $b$  grupo_pago bigint;
  comision_vinculada public.comisiones_pago%rowtype;$b$),
    ($a$    if antes is null or (tabla='comisiones_pago' and antes->>'pagada' is distinct from 'true')
      or (tabla='comisiones_atrasadas' and antes->>'id_comision_pago' is not null) then$a$,
     $b$    if antes is null or (tabla='comisiones_pago' and antes->>'pagada' is distinct from 'true') then$b$),
    ($a$    if accion='admin.record.delete' then$a$,
     $b$    if tabla='comisiones_atrasadas' and antes->>'id_comision_pago' is not null then
      select p.* into strict comision_vinculada from public.comisiones_pago p
        where p.id=(antes->>'id_comision_pago')::bigint for update;
      grupo_pago:=comision_vinculada.id_grupo;
      antes:=antes||jsonb_build_object('comision_vinculada',to_jsonb(comision_vinculada));
    end if;
    if accion='admin.record.delete' then$b$),
    ($a$              monto=importe,fecha=fecha_capturada,fecha_pago=fecha_pago_capturada where id=registro;$a$,
     $b$              monto=importe,fecha=fecha_capturada,fecha_pago=fecha_pago_capturada,
              mes=case when comision_vinculada.id is not null and fecha_pago_capturada is not null
                then to_char(fecha_pago_capturada at time zone 'America/Mexico_City','YYYY-MM') else mes end
            where id=registro;$b$),
    ($a$    if tabla='comisiones_pago' and antes->>'id_cobranza' is not null then$a$,
     $b$    if comision_vinculada.id is not null then
      if fecha_pago_capturada is null then
        if accion='admin.record.edit' then
          delete from public.comisiones_atrasadas where id=registro;
        end if;
        update public.comisiones_pago set pagada=false,fecha_pago=null,id_grupo_pago=null,preseleccionada=false,
          cliente_nombre=coalesce(cliente,comision_vinculada.cliente_nombre),monto=coalesce(importe,comision_vinculada.monto)
          where id=comision_vinculada.id returning * into comision_vinculada;
      else
        update public.comisiones_pago set cliente_nombre=cliente,monto=importe,fecha_pago=fecha_pago_capturada
          where id=comision_vinculada.id returning * into comision_vinculada;
      end if;
      update public.cobranzas set pago_promotora=comision_vinculada.pagada where id=comision_vinculada.id_cobranza;
      despues:=jsonb_build_object('pago_atrasado',case when fecha_pago_capturada is not null then despues end,
        'comision_vinculada',to_jsonb(comision_vinculada));
    end if;
    if tabla='comisiones_pago' and antes->>'id_cobranza' is not null then$b$)
  ) as cambios(anterior,nuevo) loop
    if strpos(codigo,cambio.anterior)=0 then
      raise exception 'No se encontró la regla de administración esperada: %',cambio.anterior;
    end if;
    codigo:=replace(codigo,cambio.anterior,cambio.nuevo);
  end loop;
  execute codigo;
  codigo:=pg_get_functiondef('public.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  if strpos(codigo,$a$'admin.tickets','admin.group.remove'$a$)=0 then
    raise exception 'No se encontró el despacho administrativo.';
  end if;
  execute replace(codigo,$a$'admin.tickets','admin.group.remove'$a$,
    $b$'admin.tickets','admin.advisor.remove','admin.group.reopen','admin.group.remove'$b$);
end;
$$;
