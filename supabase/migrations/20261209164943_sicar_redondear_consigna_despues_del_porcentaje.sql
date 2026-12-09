-- Calculate the amount due from the unrounded percentage of the net sale.
do $$
declare
  codigo text := pg_get_functiondef('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)'::regprocedure);
  calculo_anterior text := 'objetivo_exacto := neto - ganancia;';
  liquidacion_anterior text := 'ingresado>=objetivo_exacto-previo';
begin
  if strpos(codigo,calculo_anterior)=0 or strpos(codigo,liquidacion_anterior)=0 then
    raise exception 'No se encontró la regla de redondeo de Consigna esperada.';
  end if;
  codigo := replace(codigo,calculo_anterior,'objetivo_exacto := neto * (100 - tasa) / 100;');
  execute replace(codigo,liquidacion_anterior,'ingresado>=round(objetivo_exacto,2)-previo');
end;
$$;
