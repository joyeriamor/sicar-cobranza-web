alter table public.cobranzas
  add column comision_espera_liquidacion boolean not null default false;

-- Carry forward corrections already recorded in the audit history.
update public.cobranzas c
set comision_espera_liquidacion=true
where c.saldo>0 and exists (
  select 1 from public.auditoria a
  where a.accion='cobro.corregir' and a.despues->'cobranza'->>'id'=c.id::text
);

-- A corrected collection with an outstanding balance waits for settlement.
do $$
declare
  codigo text := pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  cambio record;
begin
  for cambio in select * from (values
    ($a$observaciones,saldo,folio_nota_credito)$a$,
     $b$observaciones,saldo,comision_espera_liquidacion,folio_nota_credito)$b$),
    ($a$        (calculo->>'dev_todo')::boolean,notas,(calculo->>'saldo')::numeric,
$a$,
     $b$        (calculo->>'dev_todo')::boolean,notas,(calculo->>'saldo')::numeric,
        (calculo->>'saldo')::numeric>0 and (accion='cobro.corregir' or coalesce(anterior.comision_espera_liquidacion,false)),
$b$),
    ($a$        saldo=excluded.saldo,folio_nota_credito=excluded.folio_nota_credito,version=c.version+1,$a$,
     $b$        saldo=excluded.saldo,folio_nota_credito=excluded.folio_nota_credito,version=c.version+1,
        comision_espera_liquidacion=excluded.comision_espera_liquidacion,$b$),
    ($a$      if (calculo->>'elegible')::boolean then$a$,
     $b$      if (calculo->>'elegible')::boolean and not cobro.comision_espera_liquidacion then$b$),
    ($a$      elsif accion='cobro.corregir' then
        delete from public.comisiones_pago$a$,
     $b$      elsif accion='cobro.corregir' or cobro.comision_espera_liquidacion then
        delete from public.comisiones_pago$b$)
  ) as cambios(anterior,nuevo) loop
    if strpos(codigo,cambio.anterior)=0 then
      raise exception 'No se encontró la regla de generación de comisiones esperada: %',cambio.anterior;
    end if;
    codigo := replace(codigo,cambio.anterior,cambio.nuevo);
  end loop;
  execute codigo;
end;
$$;
