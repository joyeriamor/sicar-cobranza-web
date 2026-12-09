-- Extend the existing role check in the transaction that writes group names.
do $$
declare
  definicion text := pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  permiso_anterior text := $regla$if accion in ('advisor.create','group.create','profile.set','group.assign','cobro.corregir')$regla$;
  permiso_admin text := $regla$if accion in ('advisor.create','group.create','profile.set','group.rename','group.assign','cobro.corregir')$regla$;
begin
  if strpos(definicion,permiso_admin)>0 then return; end if;
  if strpos(definicion,permiso_anterior)=0 then
    raise exception 'No se encontró la validación de roles de sicar_ejecutar.';
  end if;
  execute replace(definicion,permiso_anterior,permiso_admin);
end;
$$;
