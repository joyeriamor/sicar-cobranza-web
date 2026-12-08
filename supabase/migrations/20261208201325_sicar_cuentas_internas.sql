alter table public.perfiles add column usuario text unique
  check (usuario is null or usuario ~ '^[a-z][a-z0-9._-]{2,31}$');

create table app_private.sicar_instalacion (
  unica boolean primary key default true check (unica),
  codigo_sha256 text not null check (codigo_sha256 ~ '^[a-f0-9]{64}$'),
  vence timestamptz not null,
  consumido_en timestamptz
);
alter table app_private.sicar_instalacion enable row level security;
revoke all on app_private.sicar_instalacion from public, anon, authenticated;

create function app_private.sicar_provisionar_cuenta()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  atributos jsonb;
  identificador text;
  nombre_usuario text;
  nombre_mostrado text;
  rol_propuesto text;
  actor uuid;
  perfil public.perfiles%rowtype;
begin
  -- Auth writes admin-supplied app_metadata after INSERT, before COMMIT.
  select u.raw_app_meta_data,u.email into atributos,identificador from auth.users u where u.id=new.id;
  nombre_usuario := atributos->>'sicar_usuario';
  nombre_mostrado := btrim(coalesce(atributos->>'sicar_nombre',''));
  rol_propuesto := atributos->>'sicar_rol';
  actor := (atributos->>'sicar_actor')::uuid;

  if atributos->>'sicar_administrada' is distinct from 'v1'
     or coalesce(nombre_usuario,'') !~ '^[a-z][a-z0-9._-]{2,31}$'
     or length(nombre_mostrado) not between 1 and 100
     or coalesce(rol_propuesto,'') not in ('admin','usuario')
     or identificador is distinct from (nombre_usuario || '@cuentas-sicar.invalid') then
    raise exception using message='Las cuentas las crea el administrador de SICAR Cobranza.',errcode='42501';
  end if;
  perform pg_advisory_xact_lock(747691386210128122);
  if actor is null then
    if rol_propuesto <> 'admin' or exists (select 1 from public.perfiles p where p.rol='admin') then
      raise exception using message='La instalación inicial ya no está disponible.',errcode='42501';
    end if;
    update app_private.sicar_instalacion i set consumido_en=clock_timestamp()
      where i.unica and i.consumido_en is null and i.vence>clock_timestamp()
        and i.codigo_sha256=atributos->>'sicar_codigo_sha256';
    if not found then
      raise exception using message='Código de instalación incorrecto o vencido.',errcode='42501';
    end if;
  elsif not exists(select 1 from public.perfiles p where p.id=actor and p.activo and p.rol='admin') then
    raise exception using message='Solo un administrador activo puede crear cuentas.',errcode='42501';
  end if;

  insert into public.perfiles (id,usuario,nombre,rol,activo)
  values (new.id,nombre_usuario,nombre_mostrado,rol_propuesto,true)
  returning * into perfil;
  insert into public.auditoria (id_usuario,accion,despues,id_operacion)
  values (coalesce(actor,new.id),case when actor is null then 'profile.bootstrap' else 'profile.create' end,
    to_jsonb(perfil),gen_random_uuid());
  update auth.users u set raw_app_meta_data=atributos
    - array['sicar_usuario','sicar_nombre','sicar_rol','sicar_actor','sicar_codigo_sha256']
    where u.id=new.id;
  return new;
end;
$$;

create constraint trigger sicar_provisionar_cuenta
after insert on auth.users deferrable initially deferred
for each row execute function app_private.sicar_provisionar_cuenta();

create function app_private.sicar_conservar_identificador()
returns trigger language plpgsql set search_path='' as $$
begin
  if old.raw_app_meta_data->>'sicar_administrada'='v1' and (
    new.email is distinct from old.email or new.email_change is distinct from old.email_change
    or new.phone is distinct from old.phone or new.phone_change is distinct from old.phone_change
    or new.raw_user_meta_data is distinct from old.raw_user_meta_data
  ) then
    raise exception using message='Las cuentas internas solo pueden cambiar su contraseña.',errcode='42501';
  end if;
  return new;
end;
$$;
create trigger sicar_conservar_identificador
before update on auth.users for each row execute function app_private.sicar_conservar_identificador();
revoke all on function app_private.sicar_provisionar_cuenta(),app_private.sicar_conservar_identificador()
  from public,anon,authenticated;

-- Only the Edge Function can precheck a code. The trigger claims it atomically.
create function public.sicar_codigo_activo(codigo text)
returns boolean language sql stable security definer set search_path='' as $$
 select not exists(select 1 from public.perfiles p where p.rol='admin')
   and exists(select 1 from app_private.sicar_instalacion i
     where i.unica and i.consumido_en is null and i.vence>statement_timestamp() and i.codigo_sha256=codigo);
$$;
revoke all on function public.sicar_codigo_activo(text) from public,anon,authenticated;
grant execute on function public.sicar_codigo_activo(text) to service_role;

create function app_private.sicar_editar_perfil(operacion uuid, usuario_id uuid, nombre text, rol text, activo boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  identificador text;
begin
  if not app_private.es_admin() then raise exception using message='Solo administradores.',errcode='42501'; end if;
  select u.email into identificador from auth.users u join public.perfiles p on p.id=u.id where u.id=usuario_id;
  if not found then raise exception using message='Cuenta no disponible.',errcode='22023'; end if;
  return app_private.sicar_ejecutar(operacion,'profile.set',jsonb_build_object(
    'email',identificador,'name',nombre,'role',rol,'active',activo));
end;
$$;

create function public.sicar_editar_perfil(operacion uuid, usuario_id uuid, nombre text, rol text, activo boolean)
returns jsonb language sql security invoker set search_path='' as $$
 select app_private.sicar_editar_perfil(operacion,usuario_id,nombre,rol,activo);
$$;
revoke all on function app_private.sicar_editar_perfil(uuid,uuid,text,text,boolean),
  public.sicar_editar_perfil(uuid,uuid,text,text,boolean),public.sicar_usuarios(),app_private.sicar_usuarios()
  from public,anon,authenticated;
grant execute on function app_private.sicar_editar_perfil(uuid,uuid,text,text,boolean),
  public.sicar_editar_perfil(uuid,uuid,text,text,boolean) to authenticated;
