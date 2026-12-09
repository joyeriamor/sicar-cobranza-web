-- Use the peso-rounded charge for the balance and round commissions when generated.
do $$
declare
  codigo text;
  anterior text;
  cambio record;
begin
  for cambio in select * from (values
    ('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)', $a$
  objetivo numeric;
$a$, $b$
  objetivo numeric;
  objetivo_exacto numeric;
  saldo_guardado numeric := case when neto_guardado is not null then (datos->>'saldo_guardado')::numeric end;
$b$),
    ('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)', $a$      comision := round(base * tasa_comision / 100);
      objetivo := round(neto - ganancia);$a$, $b$      objetivo_exacto := neto - ganancia;
      objetivo := round(objetivo_exacto);$b$),
    ('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)', $a$        objetivo := case when neto_guardado is not null and base>0
          then app_private.sicar_importe(datos->>'total_especial_guardado',round(base))
          else round(base) end;
        tasa_comision := 10;
        comision := round(base / 10);$a$, $b$        objetivo_exacto := base;
        objetivo := round(base);
        tasa_comision := 10;$b$),
    ('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)', $a$      objetivo := base;
      ajuste := neto - base;$a$, $b$      objetivo := round(base);
      ajuste := neto - base;$b$),
    ('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)', $a$      comision := round(base / 10);
$a$, ''),
    ('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)', $a$  anterior := greatest(objetivo - previo, 0);$a$, $b$  if saldo_guardado is not null and (
    (modalidad='Especial' and base>0) or modalidad='Especial/Consigna'
    or (modalidad='Consigna' and saldo_guardado=0)
  ) then
    objetivo := previo + saldo_guardado;
  end if;
  anterior := greatest(objetivo - previo, 0);
  if modalidad in ('Consigna','Especial') and objetivo_exacto>previo and objetivo>objetivo_exacto
    and ingresado>=objetivo_exacto-previo then
    ingresado := anterior;
  end if;$b$),
    ('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)', $a$  if modalidad = 'Consigna' then saldo := greatest(monto - nota - ganancia - pago,0); end if;
$a$, ''),
    ('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)', $a$  if modalidad = 'Especial 60%' then comision := round(pago / 10); end if;$a$,
    $b$  comision := round((case when modalidad='Especial 60%' then pago else base end) * tasa_comision / 100);$b$),
    ('app_private.sicar_ejecutar(uuid,text,jsonb)', $a$'total_especial_guardado',anterior.pago_cliente+anterior.saldo,$a$,
    $b$'saldo_guardado',anterior.saldo,$b$),
    ('app_private.sicar_ejecutar(uuid,text,jsonb)', $a$        if not (calculo->>'con_abonos')::boolean or (calculo->>'abono')::numeric <= 0 then$a$,
    $b$        if not (calculo->>'con_abonos')::boolean or ((calculo->>'abono')::numeric <= 0 and not (
          modalidad='Consigna' and anterior.saldo>0 and anterior.pago_cliente>0 and (calculo->>'saldo')::numeric=0
        )) then$b$)
  ) as cambios(funcion,antes,despues) loop
    codigo := pg_get_functiondef(cambio.funcion::regprocedure);
    anterior := cambio.antes;
    if strpos(codigo,anterior)=0 then
      raise exception 'No se encontró la regla esperada en %: %',cambio.funcion,anterior;
    end if;
    execute replace(codigo,anterior,cambio.despues);
  end loop;
end;
$$;
