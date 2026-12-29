-- Test aislado: toda la prueba se deshace en una subtransacción, aun si se
-- ejecuta con el SQL editor de una base que ya tiene usuarios.
do $test$
declare
 sponsor uuid;
 admin uuid := gen_random_uuid();
 operador uuid := gen_random_uuid();
 sufijo text := substr(replace(gen_random_uuid()::text,'-',''),1,12);
 asesor bigint;
 corte bigint;
 otro bigint;
 venta bigint;
 cobranza bigint;
 comision bigint;
 abono uuid;
 arqueo bigint;
 cierre timestamptz;
 version_actual bigint;
 movimiento uuid := gen_random_uuid();
 solicitud jsonb;
begin
 begin
   select p.id into sponsor from public.perfiles p where p.rol='admin' and p.activo limit 1;
   if sponsor is null then
     insert into app_private.sicar_instalacion(codigo_sha256,vence) values(repeat('e',64),now()+interval '1 hour')
       on conflict(unica) do update set codigo_sha256=excluded.codigo_sha256,vence=excluded.vence,consumido_en=null;
   end if;
   insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
   values(admin,'testcut_'||sufijo||'@cuentas-sicar.invalid',now(),
     jsonb_build_object('sicar_administrada','v1','sicar_usuario','testcut_'||sufijo,'sicar_nombre','Prueba de corte',
       'sicar_rol','admin','sicar_actor',sponsor,'sicar_codigo_sha256',repeat('e',64)));
   set constraints all immediate;
   insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
   values(operador,'testop_'||sufijo||'@cuentas-sicar.invalid',now(),
     jsonb_build_object('sicar_administrada','v1','sicar_usuario','testop_'||sufijo,'sicar_nombre','Prueba operador','sicar_rol','usuario','sicar_actor',admin));
   perform set_config('request.jwt.claim.sub',admin::text,true);
   asesor:=(public.sicar_ejecutar(gen_random_uuid(),'advisor.create',jsonb_build_object('name','Prueba corte '||sufijo))->>'id')::bigint;
   corte:=(public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Prueba cierre '||sufijo,'advisor',asesor))->>'id')::bigint;
   otro:=(public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Prueba otro '||sufijo,'advisor',asesor))->>'id')::bigint;
   insert into public.ventas(fecha,folio,cliente_nombre,monto,id_asesor) values('2026-12-01','PRUEBA-'||sufijo,'Cliente prueba',600,asesor) returning id into venta;
   perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object('group',corte,'sale',venta,'version',null,'tipo','Especial','aplicado',600,'pago',600,'method','Efectivo'));
   select c.id into cobranza from public.cobranzas c where c.id_venta=venta;
   select c.id into comision from public.comisiones_pago c where c.id_cobranza=cobranza;
   select a.id into abono from public.abonos a where a.id_venta=venta;
   perform public.sicar_ejecutar(gen_random_uuid(),'commission.pay',jsonb_build_object('id',comision));
   perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',corte,'cash',540,'deposit',0,'expenses','[]'::jsonb));
   select g.cerrado_en into cierre from public.grupos g where g.id=corte;
   select a.id into arqueo from public.arqueos a where a.id_grupo=corte;
   if not exists(select 1 from public.arqueos a where a.id=arqueo and a.importe_corte=540) then raise exception 'Arqueo inicial incorrecto'; end if;
   solicitud:=jsonb_build_object('group',corte,'kind','commissions','id',comision,'name','Cliente prueba','amount',60,'expectedAmount',60,
     'expectedPaid',true,'percent',10,'concept','Especial','date','2026-12-29T12:00','paidAt','','reason','Pago capturado por error');
   perform set_config('request.jwt.claim.sub',operador::text,true);
   begin
     perform public.sicar_ejecutar(gen_random_uuid(),'admin.cut.edit',solicitud);
     raise exception 'Un usuario normal pudo editar un corte';
   exception when insufficient_privilege then null; end;
   perform set_config('request.jwt.claim.sub',admin::text,true);
   begin
     perform public.sicar_ejecutar(gen_random_uuid(),'admin.cut.edit',solicitud||jsonb_build_object('group',otro));
     raise exception 'Se permitió editar otro corte';
   exception when insufficient_privilege then null; end;
   perform public.sicar_ejecutar(movimiento,'admin.cut.edit',solicitud);
   perform public.sicar_ejecutar(movimiento,'admin.cut.edit',solicitud);
   if not exists(select 1 from public.comisiones_pago c where c.id=comision and not c.pagada) then raise exception 'No se devolvió comisión a pendiente'; end if;
   if (select count(*) from public.auditoria h where h.id_operacion=movimiento and h.accion='admin.cut.edit' and h.despues->>'motivo'='Pago capturado por error')<>1 then raise exception 'No se guardó una sola entrada con motivo'; end if;
   select c.version into version_actual from public.cobranzas c where c.id=cobranza;
   perform public.sicar_ejecutar(gen_random_uuid(),'admin.cut.edit',jsonb_build_object('group',corte,'kind','payment','id',abono,
     'expectedAmount',600,'amount',400,'version',version_actual,'date','2026-12-29T12:00','method','Transferencia','reason','Abono incorrecto'));
   if not exists(select 1 from public.abonos a where a.id=abono and a.monto=400 and a.forma_pago='Transferencia')
     or not exists(select 1 from public.cobranzas c where c.id=cobranza and c.pago_cliente=400 and c.saldo=200)
     or exists(select 1 from public.comisiones_pago c where c.id_cobranza=cobranza) then
     raise exception 'La corrección de abono no actualizó el saldo o comisión'; end if;
   perform public.sicar_ejecutar(gen_random_uuid(),'admin.cut.edit',jsonb_build_object('group',corte,'kind','closing','id',arqueo,
     'expectedCash',540,'expectedDeposit',0,'expectedExpenses',0,'cash',300,'deposit',75,'deposits',jsonb_build_array(jsonb_build_object('folio','DEP-75-'||sufijo,'monto',75)),
     'expenses',jsonb_build_array(jsonb_build_object('concept','Gasto de prueba','monto',25)),'reason','Corregir arqueo'));
   if not exists(select 1 from public.arqueos a where a.id=arqueo and a.importe_corte=400 and a.total_gastos=25 and a.diferencia=0)
     or not exists(select 1 from public.grupos g where g.id=corte and not g.abierto and g.cerrado_en=cierre) then
     raise exception 'No se recalculó el arqueo o se modificó el cierre'; end if;
   raise exception using errcode='ZX001',message='Deshacer todos los registros de prueba';
 exception when sqlstate 'ZX001' then null;
 end;
end
$test$;
select 'OK: permisos, comisión, abono, arqueo, auditoría, idempotencia; datos de prueba revertidos' as resultado;
