-- Run in an isolated local database after the initial schema and all migrations.
begin;
insert into app_private.sicar_instalacion(codigo_sha256,vence) values (repeat('a',64),now()+interval '1 hour');

do $$
declare
  first_admin uuid := 'b0000000-0000-4000-8000-000000000001';
  worker uuid := 'b0000000-0000-4000-8000-000000000002';
  request jsonb;
begin
  if not public.sicar_codigo_activo(repeat('a',64)) then raise exception 'Código privado no disponible'; end if;
  begin
    insert into auth.users(id,email,raw_user_meta_data)
    values (first_admin,'ana@cuentas-sicar.invalid','{"sicar_administrada":"v1","sicar_rol":"admin"}');
    set constraints all immediate;
    raise exception 'La aplicación aceptó autorregistro';
  exception when insufficient_privilege then null; end;

  -- Supabase Auth inserts the row and then writes trusted app_metadata in the same transaction.
  insert into auth.users(id,email,email_confirmed_at) values (first_admin,'ana@cuentas-sicar.invalid',now());
  request := jsonb_build_object('sicar_administrada','v1','sicar_usuario','ana','sicar_nombre','Primera administradora',
    'sicar_rol','admin','sicar_codigo_sha256',repeat('a',64));
  update auth.users set raw_app_meta_data=request where id=first_admin;
  -- Auth confirms the identity after setting app_metadata, before the deferred trigger.
  update auth.users set raw_user_meta_data='{"email_verified":true}',email_confirmed_at=now()
    where id=first_admin;
  set constraints all immediate;
  if not exists(select 1 from public.perfiles where id=first_admin and usuario='ana' and rol='admin' and activo)
     or public.sicar_codigo_activo(repeat('a',64))
     or exists(select 1 from auth.users where id=first_admin and raw_app_meta_data ? 'sicar_codigo_sha256')
     or not exists(select 1 from public.auditoria where id_usuario=first_admin and accion='profile.bootstrap') then
    raise exception 'Fallo en bootstrap, consumo del código o auditoría';
  end if;
  set constraints all deferred;

  begin
    insert into auth.users(id,email,raw_app_meta_data) values (worker,'otra@cuentas-sicar.invalid',
      request||'{"sicar_usuario":"otra"}'::jsonb);
    set constraints all immediate;
    raise exception 'Una segunda persona pudo usar el código de arranque';
  exception when insufficient_privilege then null; end;
  set constraints all deferred;

  request := jsonb_build_object('sicar_administrada','v1','sicar_usuario','operadora','sicar_nombre','Operadora',
    'sicar_rol','usuario','sicar_actor',first_admin);
  insert into auth.users(id,email,email_confirmed_at) values (worker,'operadora@cuentas-sicar.invalid',now());
  update auth.users set raw_app_meta_data=request where id=worker;
  update auth.users set raw_user_meta_data='{"email_verified":true}',email_confirmed_at=now()
    where id=worker;
  set constraints all immediate;
  if not exists(select 1 from public.perfiles where id=worker and usuario='operadora' and rol='usuario')
     or not exists(select 1 from public.auditoria where id_usuario=first_admin and accion='profile.create') then
    raise exception 'El alta administrativa no creó el perfil o la auditoría';
  end if;

  begin
    update auth.users set email_change='no-se-permite@example.invalid' where id=worker;
    raise exception 'Una cuenta interna pudo cambiar de correo';
  exception when insufficient_privilege then null; end;
  begin
    update auth.users set raw_user_meta_data='{"nombre":"Cambio no autorizado"}' where id=worker;
    raise exception 'Una cuenta activa pudo cambiar sus metadatos';
  exception when insufficient_privilege then null; end;
  update auth.users set encrypted_password='test-opaque-hash' where id=worker;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
do $$
begin
  begin
    perform public.sicar_editar_perfil(gen_random_uuid(),'b0000000-0000-4000-8000-000000000002','Operadora','admin',true);
    raise exception 'Una operadora pudo promoverse';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sicar_codigo_activo(repeat('a',64));
    raise exception 'Una operadora pudo consultar un código';
  exception when insufficient_privilege then null; end;
end;
$$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
select public.sicar_editar_perfil(gen_random_uuid(),'b0000000-0000-4000-8000-000000000002','Operadora editada','usuario',false);
do $$
begin
  if not exists(select 1 from public.perfiles where usuario='operadora' and nombre='Operadora editada' and not activo) then
    raise exception 'El administrador no pudo cambiar el perfil';
  end if;
end;
$$;
rollback;
