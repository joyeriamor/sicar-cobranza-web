-- Regression: both examples from the user's image, the 5% consigna rule,
-- the existing administrative result, and group-scoped export permission.
-- All fixtures are rolled back in a subtransaction.
do $test$
declare
 sponsor uuid;
 admin uuid := gen_random_uuid();
 operador uuid := gen_random_uuid();
 sufijo text := substr(replace(gen_random_uuid()::text,'-',''),1,12);
 asesor bigint;
 grupo bigint;
 ajeno bigint;
 abierto bigint;
 venta bigint;
 cobro bigint;
 consigna_id bigint;
 r jsonb;
 a jsonb;
begin
 begin
   select p.id into sponsor from public.perfiles p where p.rol='admin' and p.activo limit 1;
   if sponsor is null then
     insert into app_private.sicar_instalacion(codigo_sha256,vence) values(repeat('e',64),now()+interval '1 hour')
       on conflict(unica) do update set codigo_sha256=excluded.codigo_sha256,vence=excluded.vence,consumido_en=null;
   end if;
   insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
   values(admin,'testca_'||sufijo||'@cuentas-sicar.invalid',now(),
     jsonb_build_object('sicar_administrada','v1','sicar_usuario','testca_'||sufijo,'sicar_nombre','Prueba comisión asesor',
       'sicar_rol','admin','sicar_actor',sponsor,'sicar_codigo_sha256',repeat('e',64)));
   set constraints all immediate;
   insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
   values(operador,'testco_'||sufijo||'@cuentas-sicar.invalid',now(),
     jsonb_build_object('sicar_administrada','v1','sicar_usuario','testco_'||sufijo,'sicar_nombre','Prueba operador',
       'sicar_rol','usuario','sicar_actor',admin));
   perform set_config('request.jwt.claim.sub',admin::text,true);
   insert into public.asesores(nombre) values('Prueba comisión asesor '||sufijo) returning id into asesor;
   insert into public.grupos(nombre,id_asesor) values('Prueba comisión '||sufijo,asesor) returning id into grupo;
   insert into public.grupos(nombre,id_asesor) values('Prueba ajeno '||sufijo,asesor) returning id into ajeno;
   insert into public.grupos(nombre,id_asesor) values('Prueba abierto '||sufijo,asesor) returning id into abierto;
   insert into public.grupo_usuarios(id_grupo,id_usuario) values(grupo,operador),(abierto,operador);

   insert into public.ventas(fecha,folio,cliente_nombre,monto,id_asesor)
   values(current_date,'CA-C-'||sufijo,'Consigna',5981,asesor) returning id into venta;
   insert into public.cobranzas(id_venta,id_grupo,fecha,tipo,monto_neto,monto_base,pago_cliente,folio_nota_credito,saldo)
   values(venta,grupo,current_date,'Consigna',5981,5981,5981,'NC-'||sufijo,0) returning id into cobro;
   insert into public.comisiones_pago(id_grupo,id_cobranza,cliente_nombre,concepto,monto,porcentaje,pagada,fecha_pago,id_grupo_pago)
   values(grupo,cobro,'Consigna','Consigna',1000,23,true,now(),grupo) returning id into consigna_id;
   insert into public.ventas(fecha,folio,cliente_nombre,monto,id_asesor)
   values(current_date,'CA-E-'||sufijo,'Especial',2354,asesor) returning id into venta;
   insert into public.cobranzas(id_venta,id_grupo,fecha,tipo,monto_neto,monto_base,pago_cliente,folio_nota_credito,saldo)
   values(venta,grupo,current_date,'Especial',2354,2354,2354,'CA-E-'||sufijo,0) returning id into cobro;
   insert into public.comisiones_pago(id_grupo,id_cobranza,cliente_nombre,concepto,monto,porcentaje,pagada,fecha_pago,id_grupo_pago)
   values(grupo,cobro,'Especial','Especial',235,10,true,now(),grupo);

   -- Net consigna 4,981 and net special 2,119, as in the user's image.
   insert into public.arqueos(id_grupo,efectivo,deposito,total_gastos,importe_corte,resumen)
   values(grupo,7100,0,0,7100,'{}'),(ajeno,0,0,0,0,'{}');
   update public.grupos set abierto=false,cerrado_en=now() where id in (grupo,ajeno);
   set local role authenticated;
   r:=public.sicar_comision_asesor_corte(grupo);
   a:=public.sicar_comision_asesor(grupo);
   if r is distinct from '{"consigna":747.15,"especial":105.95,"total":853.10}'::jsonb
      or r->'total' is distinct from a->'total' then raise exception 'Incorrecto sin gastos: %',r; end if;
   reset role;
   update public.arqueos set total_gastos=1000 where id_grupo=grupo;
   set local role authenticated;
   r:=public.sicar_comision_asesor_corte(grupo);
   a:=public.sicar_comision_asesor(grupo);
   if r is distinct from '{"consigna":597.15,"especial":105.95,"total":703.10}'::jsonb
      or r->'total' is distinct from a->'total' then raise exception 'Incorrecto con gastos: %',r; end if;
   perform set_config('request.jwt.claim.sub',operador::text,true);
   if public.sicar_comision_asesor_corte(grupo) is distinct from r then
     raise exception 'El operador no recibe el mismo importe';
   end if;
   begin
     perform public.sicar_comision_asesor_corte(ajeno);
     raise exception 'Se permitió un corte no asignado';
   exception when insufficient_privilege then null; end;
   begin
     perform public.sicar_comision_asesor_corte(abierto);
     raise exception 'Se permitió un corte abierto';
   exception when invalid_parameter_value then null; end;
   begin
     perform public.sicar_comision_asesor(grupo);
     raise exception 'Se permitió la consulta administrativa al operador';
   exception when insufficient_privilege then null; end;
   reset role;
   update public.comisiones_pago set porcentaje=20 where id=consigna_id;
   set local role authenticated;
   perform set_config('request.jwt.claim.sub',admin::text,true);
   if public.sicar_comision_asesor_corte(grupo) is distinct from '{"consigna":199.05,"especial":105.95,"total":305.00}'::jsonb then
      raise exception 'No se aplicaron gastos a la base del 5%%';
   end if;
   reset role;
   -- Mixed percentages: 500 of expenses absorbed by the 15% base,
   -- remaining 500 reduces the 5% base; special remains unchanged.
   insert into public.ventas(fecha,folio,cliente_nombre,monto,id_asesor)
   values(current_date,'CA-M-'||sufijo,'Consigna 15%',500,asesor) returning id into venta;
   insert into public.cobranzas(id_venta,id_grupo,fecha,tipo,monto_neto,monto_base,pago_cliente,folio_nota_credito,saldo)
   values(venta,grupo,current_date,'Consigna',500,500,500,'NC-M-'||sufijo,0);
   set local role authenticated;
   if public.sicar_comision_asesor_corte(grupo) is distinct from '{"consigna":224.05,"especial":105.95,"total":330.00}'::jsonb then
      raise exception 'Se descontaron incorrectamente los gastos en porcentajes mixtos';
   end if;
   reset role;
   raise exception using errcode='ZX001',message='Deshacer registros de prueba';
 exception when sqlstate 'ZX001' then null;
 end;
end $test$;
select 'OK: sin gastos 853.10, con gastos 703.10, 5% 305.00, porcentajes mixtos 330.00, igualdad admin/operador y permisos; datos revertidos' as resultado;
