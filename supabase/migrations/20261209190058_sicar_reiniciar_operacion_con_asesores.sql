-- Only the form that discloses advisor deletion can start a new reset.
do $$
declare
  codigo text := pg_get_functiondef('app_private.sicar_reiniciar_operacion(uuid,jsonb)'::regprocedure);
  cambio record;
begin
  for cambio in select * from (values
    ($a$  if operacion is null or datos is distinct from '{"confirmation":"BORRAR DATOS"}'::jsonb then$a$,
     $b$  if operacion is null or (
    datos is distinct from '{"confirmation":"BORRAR DATOS"}'::jsonb
    and datos is distinct from '{"confirmation":"BORRAR DATOS","includeAdvisors":true}'::jsonb
  ) then$b$),
    ($a$  delete from public.abonos where id is not null;$a$,
     $b$  if datos->'includeAdvisors' is distinct from 'true'::jsonb then
    raise exception using message='Recarga Configuración y confirma el borrado de datos y asesores.',errcode='22023';
  end if;

  delete from public.abonos where id is not null;$b$),
    ($a$  delete from public.grupos where id is not null;$a$,
     $b$  delete from public.grupos where id is not null;
  delete from public.asesores where id is not null;$b$)
  ) as cambios(anterior,nuevo) loop
    if strpos(codigo,cambio.anterior)=0 then
      raise exception 'No se encontró la regla de reinicio esperada: %',cambio.anterior;
    end if;
    codigo := replace(codigo,cambio.anterior,cambio.nuevo);
  end loop;
  execute codigo;
end;
$$;
