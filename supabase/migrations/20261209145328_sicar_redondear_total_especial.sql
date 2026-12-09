-- Round the amount due for a new Especial, keeping the original base for commission.
do $$
declare
  codigo text := pg_get_functiondef('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)'::regprocedure);
  regla text := $antes$      objetivo := base;
      if modalidad = 'Especial' then tasa_comision := 10; comision := round(base / 10); end if;$antes$;
  dato_guardado text := $antes$'pase',anterior.pase_cambio,'consigna',anterior.monto_consigna_mixta,$antes$;
begin
  if strpos(codigo,regla)=0 then raise exception 'No se encontró la regla de Especial esperada.'; end if;
  execute replace(codigo,regla,$despues$      objetivo := base;
      if modalidad = 'Especial' then
        objetivo := case when neto_guardado is not null and base>0
          then app_private.sicar_importe(datos->>'total_especial_guardado',round(base))
          else round(base) end;
        tasa_comision := 10;
        comision := round(base / 10);
      end if;$despues$);

  codigo := pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  if strpos(codigo,dato_guardado)=0 then raise exception 'No se encontró la carga del cobro guardado.'; end if;
  execute replace(codigo,dato_guardado,$despues$'total_especial_guardado',anterior.pago_cliente+anterior.saldo,
           'pase',anterior.pase_cambio,'consigna',anterior.monto_consigna_mixta,$despues$);
end;
$$;
