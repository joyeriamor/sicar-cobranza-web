-- Verifica el cierre y las correcciones en una subtransacción revertida.
do $test$
declare
 sponsor uuid;
 admin uuid := gen_random_uuid();
 operador uuid := gen_random_uuid();
 sufijo text := substr(replace(gen_random_uuid()::text,'-',''),1,12);
 asesor bigint;
 a bigint;
 b bigint;
 anterior bigint;
 cierre_id bigint;
 fecha_cierre timestamptz;
 referencia text := '005678-'||sufijo;
 d jsonb;
 aviso jsonb;
begin
 begin
   select p.id into sponsor from public.perfiles p where p.rol='admin' and p.activo limit 1;
   if sponsor is null then
     insert into app_private.sicar_instalacion(codigo_sha256,vence) values(repeat('e',64),now()+interval '1 hour')
       on conflict(unica) do update set codigo_sha256=excluded.codigo_sha256,vence=excluded.vence,consumido_en=null;
   end if;
   insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
   values(admin,'testdep_'||sufijo||'@cuentas-sicar.invalid',now(),
     jsonb_build_object('sicar_administrada','v1','sicar_usuario','testdep_'||sufijo,'sicar_nombre','Prueba depósitos',
       'sicar_rol','admin','sicar_actor',sponsor,'sicar_codigo_sha256',repeat('e',64)));
   set constraints all immediate;
   insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
   values(operador,'testop_'||sufijo||'@cuentas-sicar.invalid',now(),
     jsonb_build_object('sicar_administrada','v1','sicar_usuario','testop_'||sufijo,'sicar_nombre','Prueba operador',
       'sicar_rol','usuario','sicar_actor',admin));
   perform set_config('request.jwt.claim.sub',admin::text,true);
   asesor:=(public.sicar_ejecutar(gen_random_uuid(),'advisor.create',jsonb_build_object('name','Prueba depósitos '||sufijo))->>'id')::bigint;
   a:=(public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Depósito grupo A '||sufijo,'advisor',asesor))->>'id')::bigint;
   b:=(public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Depósito grupo B '||sufijo,'advisor',asesor))->>'id')::bigint;
   anterior:=(public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Depósito anterior '||sufijo,'advisor',asesor))->>'id')::bigint;
   insert into public.grupo_usuarios(id_grupo,id_usuario) values(b,operador);
   d:=jsonb_build_array(jsonb_build_object('folio',referencia,'monto',125.50),
      jsonb_build_object('folio','F-'||sufijo,'monto',74.50));
   perform public.sicar_ejecutar(gen_random_uuid(),'group.close',
      jsonb_build_object('group',a,'cash',25,'deposit',999,'deposits',d,'expenses','[]'::jsonb));
   if not exists(select 1 from public.arqueos x where x.id_grupo=a and x.deposito=200 and x.total_entregado=225
      and x.depositos->0->>'folio'=upper(referencia)) then raise exception 'No se guardaron los folios o el total derivado'; end if;
   perform set_config('request.jwt.claim.sub',operador::text,true);
   begin
     perform public.sicar_consultar_depositos(a,jsonb_build_array(referencia));
     raise exception 'Se permitió consultar desde un corte no asignado';
   exception when insufficient_privilege then null; end;
   aviso:=public.sicar_consultar_depositos(b,jsonb_build_array(' '||lower(referencia)||' '));
   if jsonb_array_length(aviso)<>1 or aviso->0->>'group'<>a::text
     or aviso->0->>'folio'<>upper(referencia) or (aviso->0 ? 'monto') then
      raise exception 'El aviso no identifica el otro corte o expuso más datos de los necesarios'; end if;
   d:=jsonb_build_array(jsonb_build_object('folio',referencia,'monto',50));
   begin
     perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',b,'cash',5,'deposits',d));
     raise exception 'Se pudo cerrar con referencia repetida sin confirmar';
   exception when object_not_in_prerequisite_state then null; end;
   begin
     perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',b,'cash',5,'deposits',d||d));
     raise exception 'Se aceptó un folio duplicado en el mismo corte';
   exception when invalid_parameter_value then null; end;
   perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',b,'cash',5,'deposits',d,
     'depositConflicts',jsonb_build_array(jsonb_build_object('group',a,'folio',upper(referencia)))));
   select x.id,x.fecha into cierre_id,fecha_cierre from public.arqueos x where x.id_grupo=b;
   if not exists(select 1 from public.arqueos x where x.id=cierre_id and x.deposito=50 and x.total_entregado=55) then raise exception 'Falló el cierre confirmado'; end if;
   perform set_config('request.jwt.claim.sub',admin::text,true);
   d:=jsonb_build_array(jsonb_build_object('folio','CORREGIDO-'||sufijo,'monto',52.75));
   perform public.sicar_ejecutar(gen_random_uuid(),'admin.cut.edit',jsonb_build_object(
     'group',b,'kind','closing','id',cierre_id,'reason','Corregir depósito de prueba','expectedCash',5,
     'expectedDeposit',50,'expectedExpenses',0,'expectedDeposits',(select x.depositos from public.arqueos x where x.id=cierre_id),
     'cash',10,'deposits',d,'expenses','[]'::jsonb));
   if not exists(select 1 from public.arqueos x where x.id=cierre_id and x.fecha=fecha_cierre and x.deposito=52.75
     and x.total_entregado=62.75 and x.depositos->0->>'folio'=upper('CORREGIDO-'||sufijo)) then raise exception 'No se actualizó el detalle conservando el cierre'; end if;

   -- Simula un arqueo anterior a esta migración dentro de la transacción.
   perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',anterior,'cash',10,'deposit',0));
   update public.arqueos x set deposito=90,depositos=null where x.id_grupo=anterior returning x.id into cierre_id;
   perform public.sicar_ejecutar(gen_random_uuid(),'admin.cut.edit',jsonb_build_object(
     'group',anterior,'kind','closing','id',cierre_id,'reason','Corregir efectivo histórico','expectedCash',10,
     'expectedDeposit',90,'expectedExpenses',0,'expectedDeposits',null,'cash',20,'deposit',90,'expenses','[]'::jsonb));
   if not exists(select 1 from public.arqueos x where x.id=cierre_id and x.deposito=90 and x.depositos is null and x.efectivo=20) then
     raise exception 'No se preservó el depósito anterior sin folio'; end if;
   raise exception using errcode='ZX001',message='Deshacer registros de prueba';
 exception when sqlstate 'ZX001' then null;
 end;
end $test$;
select 'OK: folios, importes, permisos, alerta de duplicado, confirmación, edición y legado; datos revertidos' as resultado;
