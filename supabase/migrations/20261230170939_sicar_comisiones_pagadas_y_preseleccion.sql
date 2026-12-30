-- Dos reglas independientes: las atrasadas sólo afectan dinero al pagarse y
-- se descuentan de la base de consigna; liquidar una nota sólo preselecciona.
-- No se actualizan movimientos ni se reescriben arqueos cerrados.
do $migration$
declare codigo text; anterior text; nuevo text;
begin
  codigo:=pg_get_functiondef('app_private.sicar_resumen(bigint)'::regprocedure);
  anterior:='from public.comisiones_atrasadas c where c.id_grupo=grupo),0) as overdue';
  nuevo:='from public.comisiones_atrasadas c where c.id_grupo=grupo and c.fecha_pago is not null),0) as overdue';
  if strpos(codigo,anterior)=0 then raise exception 'No se encontró cálculo de atrasadas del arqueo'; end if;
  execute replace(codigo,anterior,nuevo);

  codigo:=pg_get_functiondef('app_private.sicar_calcular_comision_asesor(bigint)'::regprocedure);
  anterior:='select sum(a.monto) from public.comisiones_atrasadas a where a.id_grupo=grupo and not exists(select 1 from public.comisiones_pago cp where cp.id=a.id_comision_pago and cp.id_pendiente is not null)';
  nuevo:='select sum(a.monto) from public.comisiones_atrasadas a where a.id_grupo=grupo and a.fecha_pago is not null';
  if strpos(codigo,anterior)=0 then raise exception 'No se encontró cálculo de atrasadas del asesor'; end if;
  codigo:=replace(codigo,anterior,nuevo);
  anterior:='round(greatest(0,a.base15-x.gastos)*0.15,2) as consigna15,round(greatest(0,a.base5-greatest(0,x.gastos-greatest(0,a.base15)))*0.05,2) as consigna5';
  nuevo:='round(greatest(0,a.base15-x.gastos-x.atrasadas)*0.15,2) as consigna15,round(greatest(0,a.base5-greatest(0,x.gastos+x.atrasadas-greatest(0,a.base15)))*0.05,2) as consigna5';
  if strpos(codigo,anterior)=0 then raise exception 'No se encontró base de consigna'; end if;
  codigo:=replace(codigo,anterior,nuevo);
  if strpos(codigo,'consigna15+consigna5+promotora-atrasadas')=0 then raise exception 'No se encontró deducción anterior'; end if;
  codigo:=replace(codigo,'consigna15+consigna5+promotora-atrasadas','consigna15+consigna5+promotora');
  execute codigo;

  codigo:=pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  anterior:=$old$insert into public.comisiones_pago as c (id_grupo,id_cobranza,cliente_nombre,concepto,monto,porcentaje)
          values (grupo.id,cobro.id,venta.cliente_nombre,modalidad,cobro.comision_promotora,(calculo->>'tasa_comision')::int)
        on conflict (id_cobranza) where id_cobranza is not null
          do update set monto=excluded.monto,porcentaje=excluded.porcentaje where not c.pagada;$old$;
  nuevo:=$new$insert into public.comisiones_pago as c (id_grupo,id_cobranza,cliente_nombre,concepto,monto,porcentaje,preseleccionada)
          values (grupo.id,cobro.id,venta.cliente_nombre,modalidad,cobro.comision_promotora,(calculo->>'tasa_comision')::int,
            cobro.saldo=0 and cobro.pago_cliente>0)
        on conflict (id_cobranza) where id_cobranza is not null
          do update set monto=excluded.monto,porcentaje=excluded.porcentaje,
            preseleccionada=case when excluded.preseleccionada and (anterior.id is null or anterior.saldo>0)
              then true else c.preseleccionada end where not c.pagada;$new$;
  if strpos(codigo,anterior)=0 then raise exception 'No se encontró generación de comisión de nota'; end if;
  execute replace(codigo,anterior,nuevo);

  codigo:=pg_get_functiondef('app_private.sicar_pendientes_operar(uuid,text,jsonb)'::regprocedure);
  anterior:=$old$presel:=coalesce((datos->>'markCommission')::boolean,false);$old$;
  if strpos(codigo,anterior)=0 then raise exception 'No se encontró generación de comisión de pendiente'; end if;
  execute replace(codigo,anterior,'presel:=true;');
end $migration$;
