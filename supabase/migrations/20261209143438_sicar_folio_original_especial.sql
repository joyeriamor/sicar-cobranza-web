-- Especial uses the sale's own folio. Only a settled Consigna needs a captured credit-note folio.
do $$
declare
  codigo text := pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  validacion text := $antes$if modalidad in ('Especial','Consigna') and (calculo->>'saldo')::numeric=0$antes$;
  asignacion text := $antes$case when modalidad in ('Especial','Consigna') and (calculo->>'saldo')::numeric=0 then$antes$;
begin
  if strpos(codigo,validacion)=0 or strpos(codigo,asignacion)=0 then
    raise exception 'No se encontró la regla de folio esperada.';
  end if;
  codigo := replace(codigo,validacion,$despues$if modalidad='Consigna' and (calculo->>'saldo')::numeric=0$despues$);
  codigo := replace(codigo,asignacion,$despues$case when modalidad='Especial' then venta.folio
             when modalidad='Consigna' and (calculo->>'saldo')::numeric=0 then$despues$);
  execute codigo;
end;
$$;
