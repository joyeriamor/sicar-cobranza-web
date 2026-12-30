-- Isolated fixtures, always reverted; no customer data.
do $test$
declare
 sponsor uuid; admin uuid:=gen_random_uuid(); operador uuid:=gen_random_uuid();
 sufijo text:=substr(replace(gen_random_uuid()::text,'-',''),1,12);
 asesor bigint; otro bigint; ga bigint; gb bigint; cuenta bigint; com bigint;
 operacion uuid:=gen_random_uuid(); filas jsonb; previo jsonb; datos jsonb; r jsonb;
begin
 begin
 select id into sponsor from public.perfiles where rol='admin' and activo limit 1;
 if sponsor is null then raise exception 'Falta administrador de pruebas'; end if;
 insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values
 (admin,'testpa_'||sufijo||'@cuentas-sicar.invalid',now(),jsonb_build_object('sicar_administrada','v1','sicar_usuario','testpa_'||sufijo,'sicar_nombre','Prueba pendientes','sicar_rol','admin','sicar_actor',sponsor));
 set constraints all immediate;
 insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data) values
 (operador,'testpo_'||sufijo||'@cuentas-sicar.invalid',now(),jsonb_build_object('sicar_administrada','v1','sicar_usuario','testpo_'||sufijo,'sicar_nombre','Prueba pendientes operador','sicar_rol','usuario','sicar_actor',admin));
 perform set_config('request.jwt.claim.sub',admin::text,true);
 insert into public.asesores(nombre) values('Pendientes prueba '||sufijo) returning id into asesor;
 insert into public.asesores(nombre) values('Otro prueba '||sufijo) returning id into otro;
 insert into public.grupos(nombre,id_asesor) values('A prueba '||sufijo,asesor) returning id into ga;
 insert into public.grupos(nombre,id_asesor) values('B prueba '||sufijo,asesor) returning id into gb;
 insert into public.grupos(nombre,id_asesor) values('Ajeno prueba '||sufijo,otro);
 insert into public.grupo_usuarios(id_grupo,id_usuario) values(ga,operador),(gb,operador);
 set local role authenticated;
 perform set_config('request.jwt.claim.sub',operador::text,true);
 filas:='[{"date":"2025-01-01","folio":"12345","name":"PRUEBA NORMAL","group":"ORIGINAL","consigna":3000,"especial":1000,"commission":500,"balance":4000,"restructure":0},{"date":"2025-01-01","folio":"12346","name":"PRUEBA REESTRUCTURA","group":"ORIGINAL","consigna":3000,"especial":1000,"commission":500,"balance":4000,"restructure":1850},{"date":"2025-01-01","folio":"12347","name":"PRUEBA CONSIGNA","group":"ORIGINAL","consigna":5171,"especial":0,"commission":0,"balance":5171,"restructure":0},{"date":"2025-01-01","folio":"12348","name":"PRUEBA NOTA","group":"ORIGINAL","consigna":6000,"especial":0,"commission":0,"balance":6000,"restructure":0}]';
 previo:=public.sicar_pendientes_previsualizar(asesor,filas);
 r:=public.sicar_pendientes_operar(gen_random_uuid(),'pending.import',jsonb_build_object('advisor',asesor,'rows',previo));
 if (r->>'insertadas')::int<>4 then raise exception 'Importación: %',r; end if;
 select id into cuenta from public.pendientes where id_asesor=asesor and folio='12345';
 datos:=jsonb_build_object('id',cuenta,'group',ga,'version',0,'amount',1000,'expectedBalance',4000,'expectedAmount',1000,'method','Efectivo');
 r:=public.sicar_pendientes_operar(operacion,'pending.pay',datos);
 if (r->>'balance')::numeric<>3000 or (r->>'advisorCommission')::numeric<>50 or r is distinct from public.sicar_pendientes_operar(operacion,'pending.pay',datos) then raise exception 'Abono/idempotencia %',r; end if;
 previo:=public.sicar_pendientes_previsualizar(asesor,filas);
 if (previo->0->>'balanceAfter')::numeric<>3000 then raise exception 'Reimportación restaura deuda'; end if;
 perform public.sicar_pendientes_operar(gen_random_uuid(),'pending.import',jsonb_build_object('advisor',asesor,'rows',previo));
 filas:=jsonb_set(filas,'{0,balance}','3000');
 previo:=public.sicar_pendientes_previsualizar(asesor,filas);
 perform public.sicar_pendientes_operar(gen_random_uuid(),'pending.import',jsonb_build_object('advisor',asesor,'rows',previo));
 if (select saldo from public.pendientes where id=cuenta)<>3000 then raise exception 'Duplicó descuento'; end if;
 r:=public.sicar_pendientes_operar(gen_random_uuid(),'pending.pay',jsonb_build_object('id',cuenta,'group',gb,'version',2,'amount',3000,'expectedBalance',3000,'expectedAmount',3000,'method','Transferencia','markCommission',false));
 if (r->>'commission')::numeric<>500 or (r->>'balance')::numeric<>0 then raise exception 'Comisión pactada %',r; end if;
 if jsonb_array_length(public.sicar_pendiente_historial(cuenta)->'payments')<>2 then raise exception 'Historial o duplicación'; end if;
 select id into com from public.comisiones_pago where id_pendiente=cuenta and preseleccionada and not pagada;
 if com is null then raise exception 'Liquidación de pendiente sin preselección automática'; end if;
 perform public.sicar_ejecutar(gen_random_uuid(),'commission.batch_pay',jsonb_build_object('group',ga,'arrears',true,'rows',jsonb_build_array(jsonb_build_object('id',com,'amount',500,'adjust20',null))));
 select id into cuenta from public.pendientes where id_asesor=asesor and folio='12346';
 r:=public.sicar_pendientes_operar(gen_random_uuid(),'pending.pay',jsonb_build_object('id',cuenta,'group',ga,'version',0,'amount',500,'expectedBalance',1850,'expectedAmount',500,'method','Efectivo'));
 r:=public.sicar_pendientes_operar(gen_random_uuid(),'pending.pay',jsonb_build_object('id',cuenta,'group',gb,'version',1,'amount',1350,'expectedBalance',1350,'expectedAmount',1350,'method','Efectivo','markCommission',true));
 if (r->>'commission')::numeric<>0 or (r->>'advisorCommission')::numeric<>67.5 then raise exception 'Reestructura %',r; end if;
 select id into cuenta from public.pendientes where id_asesor=asesor and folio='12347';
 r:=public.sicar_pendientes_operar(gen_random_uuid(),'pending.pay',jsonb_build_object('id',cuenta,'group',gb,'version',0,'amount',2586,'expectedBalance',2586,'expectedAmount',2586,'method','Efectivo','mode','Promotora 50%','useSuggested',true));
 if (r->>'commission')::numeric<>517 then raise exception '50%% %',r; end if;
 select id into cuenta from public.pendientes where id_asesor=asesor and folio='12348';
 r:=public.sicar_pendientes_operar(gen_random_uuid(),'pending.pay',jsonb_build_object('id',cuenta,'group',gb,'version',0,'amount',1300,'expectedBalance',1300,'expectedAmount',1300,'method','Efectivo','mode','Consigna','credit',4000,'creditFolio','TEST','useSuggested',true));
 if (r->>'commission')::numeric<>300 then raise exception 'NC %',r; end if;
 begin
 perform public.sicar_pendientes_lista(otro);
 raise exception 'Acceso ajeno permitido';
 exception when insufficient_privilege then null; end;
 begin
 perform public.sicar_pendientes_lista(null);
 raise exception 'Acceso global permitido';
 exception when insufficient_privilege then null; end;
 reset role;
 if (select sum(monto_abono) from public.recuperaciones where id_grupo=ga)<>1500 or (select sum(monto_abono) from public.recuperaciones where id_grupo=gb)<>8236 then raise exception 'Recuperaciones incorrectas'; end if;
 if not exists(select 1 from public.comisiones_atrasadas where id_comision_pago=com and folio='12345') then raise exception 'Folio atrasado incorrecto'; end if;
 insert into public.arqueos(id_grupo,efectivo,deposito,total_gastos,importe_corte,resumen) values(ga,1000,0,0,1000,'{}'),(gb,8236,0,0,8236,'{}');
 update public.grupos set abierto=false,cerrado_en=now() where id in(ga,gb);
 set local role authenticated;
 if (public.sicar_comision_asesor_corte(ga)->>'total')::numeric<>75 or (public.sicar_comision_asesor_corte(gb)->>'total')::numeric<>411.80 then raise exception 'Comisión asesor incorrecta'; end if;
 reset role;
 raise exception using errcode='ZX001',message='Revertir pruebas';
 exception when sqlstate 'ZX001' then null; end;
end $test$;
select 'OK: importación, reimportación, abonos idempotentes, reestructura, 50%, NC, comisiones, cortes y permisos; pruebas revertidas' as resultado;
