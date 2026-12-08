create or replace function app_private.sicar_conservar_identificador()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  -- Auth confirms the identity before the deferred trigger creates the profile.
  -- Once the profile exists, its identifier and Auth metadata are protected.
  if (
    new.email is distinct from old.email or new.email_change is distinct from old.email_change
    or new.phone is distinct from old.phone or new.phone_change is distinct from old.phone_change
    or new.raw_user_meta_data is distinct from old.raw_user_meta_data
  ) and exists (
    select 1 from public.perfiles p where p.id=old.id and p.usuario is not null
  ) then
    raise exception using message='Las cuentas internas solo pueden cambiar su contraseña.',errcode='42501';
  end if;
  return new;
end;
$$;
revoke all on function app_private.sicar_conservar_identificador() from public,anon,authenticated;
