-- Run only against a fresh local PostgreSQL test database with the schema + migration.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('aaaaaaaa-0000-4000-8000-000000000001','admin@example.invalid',now()),
 ('aaaaaaaa-0000-4000-8000-000000000002','usuario@example.invalid',now()),
 ('aaaaaaaa-0000-4000-8000-000000000003','inactivo@example.invalid',now());
insert into public.perfiles(id,nombre,rol,activo) values
 ('aaaaaaaa-0000-4000-8000-000000000001','Prueba admin','admin',true),
 ('aaaaaaaa-0000-4000-8000-000000000003','Prueba inactiva','usuario',false);

set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000001',true);
do $$
declare
  asesor bigint;
  grupo bigint;
  otro_grupo bigint;
  venta bigint;
  comision bigint;
  estado jsonb;
  resultado jsonb;
  registro jsonb;
  filas jsonb;
  req uuid := gen_random_uuid();
  usuario text := 'aaaaaaaa-0000-4000-8000-000000000002';
  admin text := 'aaaaaaaa-0000-4000-8000-000000000001';
  datos jsonb;
begin
  resultado := public.sicar_ejecutar(req,'advisor.create','{"name":"Asesora A"}');
  asesor := (resultado->>'id')::bigint;
  if resultado <> public.sicar_ejecutar(req,'advisor.create','{"name":"Asesora A"}') then
    raise exception 'El reintento cambió de resultado';
  end if;
  begin
    perform public.sicar_ejecutar(req,'advisor.create','{"name":"Asesora B"}');
    raise exception 'El mismo ID aceptó una solicitud diferente';
  exception when invalid_parameter_value then null; end;

  perform public.sicar_ejecutar(gen_random_uuid(),'profile.set',
    '{"name":"Operadora","email":"usuario@example.invalid","role":"usuario","active":true}');
  if (select count(*) from public.sicar_usuarios())<>3 then raise exception 'Faltan cuentas confirmadas'; end if;
  grupo := (public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Corte A','advisor',asesor))->>'id')::bigint;
  otro_grupo := (public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Corte B','advisor',asesor))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'group.assign',jsonb_build_object('group',grupo,'user',usuario,'assigned',true));
  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',grupo,'name','Cliente de prueba','folio','1001','amount','2000','date','2026-12-07'))->>'id')::bigint;
  filas := jsonb_build_array(
    jsonb_build_object('name','Duplicada','folio','1001','amount',2000,'date','2026-12-07'),
    jsonb_build_object('name','Cliente de importación','folio','1002','amount',500,'date','2026-12-07'));
  resultado := public.sicar_ejecutar(gen_random_uuid(),'sale.import',jsonb_build_object('group',grupo,'rows',filas));
  if resultado <> '{"insertadas":1,"duplicadas":1}'::jsonb then raise exception 'Deduplicación incorrecta: %',resultado; end if;

  perform set_config('request.jwt.claim.sub',usuario,true);
  estado := public.sicar_estado();
  if jsonb_array_length(estado->'groups')<>1 or jsonb_array_length(estado->'sales')<>2 then
    raise exception 'La operadora debe ver su grupo y las ventas sin cobrar del asesor';
  end if;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'group.rename',jsonb_build_object('group',otro_grupo,'name','No autorizado'));
    raise exception 'La operadora modificó un grupo ajeno';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Sin permiso"}');
    raise exception 'La operadora pudo crear un asesor';
  exception when insufficient_privilege then null; end;
  begin
    perform * from public.sicar_usuarios();
    raise exception 'La operadora consultó cuentas';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.asesores(nombre) values ('Escritura directa');
    raise exception 'Se habilitó una escritura directa';
  exception when insufficient_privilege then null; end;

  datos := jsonb_build_object('group',grupo,'sale',venta,'version',null,'tipo','Especial','aplicado','1200','method','Efectivo','pago','500');
  req := gen_random_uuid();
  perform public.sicar_ejecutar(req,'cobro.guardar',datos);
  perform public.sicar_ejecutar(req,'cobro.guardar',datos);
  if (select count(*) from public.abonos)<>1 or exists(select 1 from public.comisiones_pago) then
    raise exception 'El abono parcial duplicó dinero o creó comisión antes de liquidar';
  end if;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',datos);
    raise exception 'Un formulario viejo sobrescribió el cobro';
  exception when serialization_failure then null; end;
  datos := datos||'{"version":0,"pago":"700"}'::jsonb;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',datos);
  select c.id into comision from public.comisiones_pago c where c.monto=120;
  if comision is null or (select sum(monto) from public.abonos)<>1200 then
    raise exception 'Liquidación o comisión incorrecta';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.select',jsonb_build_object('id',comision));
  if (select pagada from public.comisiones_pago where id=comision) then raise exception 'Seleccionar pagó comisión'; end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.pay',jsonb_build_object('id',comision));

  perform set_config('request.jwt.claim.sub',admin,true);
  datos := datos||'{"version":1,"pago":"1000","notes":"Prueba de ajuste"}'::jsonb;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',datos);
  if not exists(select 1 from public.abonos where monto=-200 and es_correccion)
     or (select sum(monto) from public.abonos)<>1000 or not exists(select 1 from public.comisiones_pago where pagada) then
    raise exception 'La corrección perdió el historial, el acumulado o la comisión pagada';
  end if;

  for n in 1..7 loop
    registro := jsonb_build_object('group',grupo,'name','Elegible '||n,'folio',1100+n,'amount',2000+n,'date','2026-12-07');
    resultado := public.sicar_ejecutar(gen_random_uuid(),'sale.create',registro);
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object('group',grupo,'sale',resultado->'id',
      'version',null,'tipo','Consigna','pago','0','method','Efectivo'));
  end loop;
  estado := public.sicar_estado();
  if estado->'bonusPlans'->(grupo::text)->>'bonoCasa'<>'800' then
    raise exception 'El bono no contó los documentos elegibles: %',estado->'bonusPlans';
  end if;
  datos := jsonb_build_object('group',grupo,'bonus','casa','expected',800,'name','Ganadora','folio','BONO-1','documentAmount',850);
  perform public.sicar_ejecutar(gen_random_uuid(),'bonus.register',datos);
  if not exists(select 1 from public.diferencias where clave_bono='casa' and diferencia=50) then
    raise exception 'El bono debe registrar solo el excedente en el corte';
  end if;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'bonus.register',datos);
    raise exception 'El bono se registró dos veces';
  exception when unique_violation then null; end;

  perform public.sicar_ejecutar(gen_random_uuid(),'enrollment.create',jsonb_build_object('group',grupo,'name','Cliente de prueba','amount',100));
  perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',grupo,'cash',900,'deposit',110,'deposits',jsonb_build_array(jsonb_build_object('folio','DEP-110-PRUEBA','monto',110)),
    'expenses',jsonb_build_array(jsonb_build_object('concept','Prueba','monto',20))));
  estado := public.sicar_estado();
  if (estado->'closings'->0->>'importe_corte')::numeric<>1030 or (estado->'closings'->0->>'diferencia')::numeric<>0 then
    raise exception 'El cierre no cuadró: %',estado->'closings';
  end if;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',
      jsonb_build_object('group',otro_grupo,'sale',venta,'version',2,'tipo','Especial','pago',0,'method','Efectivo'));
    raise exception 'Se corrigió un corte cerrado enviando otro grupo';
  exception when object_not_in_prerequisite_state then null; end;
  perform set_config('request.jwt.claim.sub','aaaaaaaa-0000-4000-8000-000000000003',true);
  if public.sicar_estado() is not null then raise exception 'Un perfil inactivo pudo consultar datos'; end if;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Inactivo"}');
    raise exception 'Un perfil inactivo pudo operar';
  exception when insufficient_privilege then null; end;
end;
$$;
set local role anon;
do $$
begin
  begin
    perform public.sicar_estado();
    raise exception 'El rol anónimo tiene acceso';
  exception when insufficient_privilege then null; end;
end;
$$;
rollback;
