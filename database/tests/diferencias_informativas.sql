-- Synthetic rollback-only test for all the concepts in Difference.
do $test$
declare sponsor uuid; admin uuid:=gen_random_uuid(); operador uuid:=gen_random_uuid(); sufijo text:=substr(replace(gen_random_uuid()::text,'-',''),1,12);
 asesor bigint; otro bigint; origen bigint; actual bigint; ajeno bigint; v bigint; contador integer:=0; tipo text; folio text; filas jsonb:='[]'; r jsonb;
begin
 begin
 select id into sponsor from public.perfiles where rol='admin' and activo limit 1;
 if sponsor is null then raise exception 'Falta administrador'; end if;
 insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values(admin,'testdi_'||sufijo||'@cuentas-sicar.invalid',now(),jsonb_build_object('sicar_administrada','v1','sicar_usuario','testdi_'||sufijo,'sicar_nombre','Prueba diferencias','sicar_rol','admin','sicar_actor',sponsor));
 set constraints all immediate;
 insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values(operador,'testdo_'||sufijo||'@cuentas-sicar.invalid',now(),jsonb_build_object('sicar_administrada','v1','sicar_usuario','testdo_'||sufijo,'sicar_nombre','Prueba operador','sicar_rol','usuario','sicar_actor',admin));
 perform set_config('request.jwt.claim.sub',admin::text,true);
 insert into public.asesores(nombre) values('DIF prueba '||sufijo) returning id into asesor;
 insert into public.asesores(nombre) values('OTR prueba '||sufijo) returning id into otro;
 insert into public.grupos(nombre,id_asesor) values('Origen '||sufijo,asesor) returning id into origen;
 insert into public.grupos(nombre,id_asesor) values('Actual '||sufijo,asesor) returning id into actual;
 insert into public.grupos(nombre,id_asesor) values('Ajeno '||sufijo,otro) returning id into ajeno;
 insert into public.grupo_usuarios(id_grupo,id_usuario) values(actual,operador);
 foreach tipo in array array['PXC','Garantía','Contado','Cartón','REGALO X VTA ESP','REGALO AUTORIZADO','CANCELACION N. CREDITO','DEVOLUCION N. CREDITO','Bono Invitada','Bono Primer Lugar','Bono Segundo Lugar','Bono Tercer Lugar','Bono de Casa','Bono en Efectivo'] loop
  contador:=contador+1;folio:=lpad(contador::text,6,'0');
  insert into public.diferencias(id_grupo,folio,cliente_nombre,tipo,monto_otorgado,pago) values(origen,case when contador%2=0 then 'DIF'||folio else folio end,'PRUEBA',tipo,100,100);
  filas:=filas||jsonb_build_object('date',current_date,'folio',folio,'name','PRUEBA','amount',100);
 end loop;
 insert into public.diferencias(id_grupo,folio,cliente_nombre,tipo,monto_otorgado,pago) values(ajeno,'999999','PRUEBA','Contado',100,100);
 filas:=filas||jsonb_build_object('date',current_date,'folio','999999','name','PRUEBA','amount',100);
 -- Same user can import despite not having permission on the historic cut.
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',operador::text,true);
 r:=public.sicar_ejecutar(gen_random_uuid(),'sale.import',jsonb_build_object('advisor',asesor,'rows',filas));
 if (r->>'informativas')::integer<>14 or (r->>'insertadas')::integer<>15 then raise exception 'Cruce incorrecto: %',r;end if;
 if (select count(*) from public.ventas where id_asesor=asesor and diferencias_informativas<>'[]' and id_grupo_informativo is null)<>14 then raise exception 'Asignación automática o datos no visibles';end if;
 select id into v from public.ventas t where t.id_asesor=asesor and t.folio='DIF000003';
 r:=public.sicar_ejecutar(gen_random_uuid(),'sale.informative',jsonb_build_object('sale',v,'group',actual));
 if (r->>'group')::bigint<>actual then raise exception 'Asignación incorrecta';end if;
 begin
  perform public.sicar_ejecutar(gen_random_uuid(),'sale.informative',jsonb_build_object('sale',v,'group',ajeno));
  raise exception 'Asignación ajena permitida';
 exception when insufficient_privilege then null;end;
 r:=public.sicar_ejecutar(gen_random_uuid(),'sale.import',jsonb_build_object('advisor',asesor,'rows',filas));
 if (r->>'informativas')::integer<>0 or (r->>'duplicadas')::integer<>15 then raise exception 'Reimportación duplicada: %',r;end if;
 reset role;
 if exists(select 1 from public.cobranzas where id_venta=v) or exists(select 1 from public.abonos where id_venta=v) or exists(select 1 from public.comisiones_pago where id_grupo=actual) then raise exception 'Movimiento financiero duplicado';end if;
 begin
  insert into public.cobranzas(id_venta,id_grupo,fecha,tipo,monto_neto,monto_base,pago_cliente,saldo) values(v,actual,current_date,'Especial',100,100,100,0);
  raise exception 'Cobranza informativa permitida';
 exception when sqlstate '55000' then null;end;
 if (select diferencias_informativas from public.ventas t where t.id_asesor=asesor and t.folio='DIF999999')<>'[]' then raise exception 'Cruce con otro asesor';end if;
 raise exception using errcode='ZX001',message='Revertir pruebas';
 exception when sqlstate 'ZX001' then null;end;
end $test$;
select 'OK: 14 conceptos, prefijos, asignación explícita, reimportación, aislamiento y cero movimientos nuevos' as resultado;
