-- In the desktop app, each cut is stored under a group ID. A new cut may
-- repeat the display name of a closed cut, without carrying its movements.
create unique index grupos_nombre_abierto_unico on public.grupos(lower(btrim(nombre))) where abierto;
drop index public.grupos_nombre_unico;

-- Preserve GrupoService.ActualizarNombreGrupoActivo: renaming cannot collide
-- with another group name, even if that other group is already closed.
create function app_private.sicar_validar_renombre_grupo()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.nombre is distinct from old.nombre and exists (
    select 1 from public.grupos g where g.id<>old.id and lower(btrim(g.nombre))=lower(btrim(new.nombre))
  ) then
    raise exception using message='Ya existe otro grupo con ese nombre.',errcode='23505';
  end if;
  return new;
end;
$$;
revoke all on function app_private.sicar_validar_renombre_grupo() from public,anon,authenticated;
create trigger sicar_validar_renombre_grupo before update of nombre on public.grupos
for each row execute function app_private.sicar_validar_renombre_grupo();

-- An active operator may select an unused catalog advisor or one they already work with.
-- Creating a group must not grant access to pending sales of an unrelated advisor.
create function app_private.sicar_puede_elegir_asesor(asesor bigint)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.perfiles p where p.id=auth.uid() and p.activo and (
      p.rol='admin'
      or exists (
        select 1 from public.grupos g join public.grupo_usuarios gu on gu.id_grupo=g.id
        where g.id_asesor=asesor and gu.id_usuario=p.id
      )
      or (
        not exists (select 1 from public.grupos g where g.id_asesor=asesor)
        and not exists (select 1 from public.ventas v where v.id_asesor=asesor)
      )
    )
  );
$$;
revoke all on function app_private.sicar_puede_elegir_asesor(bigint) from public,anon,authenticated;
grant execute on function app_private.sicar_puede_elegir_asesor(bigint) to authenticated;
alter policy asesores_lectura on public.asesores using (app_private.sicar_puede_elegir_asesor(id));

create function app_private.sicar_crear_o_usar_grupo(operacion uuid, datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  perfil public.perfiles%rowtype;
  grupo public.grupos%rowtype;
  guardado public.operaciones_idempotentes%rowtype;
  solicitud jsonb := jsonb_build_object('accion','group.create','datos',datos);
  respuesta jsonb;
  nombre_grupo text;
  asesor bigint;
  reutilizado boolean;
begin
  if actor is null then raise exception using message='Inicia sesión para guardar.',errcode='42501'; end if;
  if operacion is null or jsonb_typeof(datos) is distinct from 'object' or octet_length(datos::text)>350000 then
    raise exception using message='Operación o datos inválidos.',errcode='22023';
  end if;

  -- Share the lock used by close, rename, and assignment, so the lookup and insert are atomic.
  perform pg_advisory_xact_lock(747691386210128122);
  select p.* into perfil from public.perfiles p where p.id=actor and p.activo for share;
  if not found then raise exception using message='Tu cuenta no tiene acceso habilitado.',errcode='42501'; end if;

  select o.* into guardado from public.operaciones_idempotentes o where o.id=operacion;
  if found then
    if guardado.id_usuario<>actor or guardado.resultado->'solicitud' is distinct from solicitud then
      raise exception using message='El identificador ya corresponde a otra operación.',errcode='22023';
    end if;
    respuesta := guardado.resultado->'respuesta';
    if not coalesce(app_private.puede_ver_grupo((respuesta->>'id')::bigint),false) then
      raise exception using message='Solicita al administrador acceso a ese grupo.',errcode='42501';
    end if;
    return respuesta;
  end if;

  nombre_grupo := app_private.sicar_texto(datos->>'name','Nombre del grupo',100);
  select g.* into grupo from public.grupos g where g.abierto and lower(btrim(g.nombre))=lower(nombre_grupo) for update;
  reutilizado := found;
  if reutilizado then
    if not coalesce(app_private.puede_ver_grupo(grupo.id),false) then
      raise exception using message='Ya existe un grupo con ese nombre. Solicita acceso al administrador.',errcode='42501';
    end if;
  else
    asesor := nullif(datos->>'advisor','')::bigint;
    if asesor is null or not exists (select 1 from public.asesores a where a.id=asesor) then
      raise exception using message='Selecciona un asesor existente.',errcode='22023';
    end if;
    if not app_private.sicar_puede_elegir_asesor(asesor) then
      raise exception using message='Solicita al administrador acceso a ese asesor.',errcode='42501';
    end if;

    insert into public.grupos(nombre,id_asesor) values(nombre_grupo,asesor) returning * into grupo;
    if perfil.rol='usuario' then
      insert into public.grupo_usuarios(id_grupo,id_usuario) values(grupo.id,actor);
    end if;
    insert into public.auditoria(id_usuario,id_grupo,accion,despues,id_operacion)
      values(actor,grupo.id,'group.create',to_jsonb(grupo),operacion);
  end if;

  respuesta := jsonb_build_object('id',grupo.id,'grupo',grupo.id,'nombre',grupo.nombre,'reutilizado',reutilizado);
  insert into public.operaciones_idempotentes(id,id_usuario,resultado)
    values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
  return respuesta;
end;
$$;
revoke all on function app_private.sicar_crear_o_usar_grupo(uuid,jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_crear_o_usar_grupo(uuid,jsonb) to authenticated;

create or replace function public.sicar_ejecutar(operacion uuid, accion text, datos jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select case when accion='group.create' then app_private.sicar_crear_o_usar_grupo(operacion,datos)
    else app_private.sicar_ejecutar(operacion,accion,datos) end;
$$;
