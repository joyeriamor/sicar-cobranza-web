-- Isolated integration test: operator, open-group reuse and two cuts with one display name.
begin;
insert into app_private.sicar_instalacion(codigo_sha256,vence)
values (repeat('f',64),now()+interval '1 hour');
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
values ('c0000000-0000-4000-8000-000000000001','admin_grupos@cuentas-sicar.invalid',now(),
  jsonb_build_object('sicar_administrada','v1','sicar_usuario','admin_grupos','sicar_nombre','Administración',
    'sicar_rol','admin','sicar_codigo_sha256',repeat('f',64)));
set constraints all immediate;
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data)
values ('c0000000-0000-4000-8000-000000000002','operador_grupos@cuentas-sicar.invalid',now(),
  jsonb_build_object('sicar_administrada','v1','sicar_usuario','operador_grupos','sicar_nombre','Operador',
    'sicar_rol','usuario','sicar_actor','c0000000-0000-4000-8000-000000000001'));
insert into public.operaciones_idempotentes(id,id_usuario,resultado)
values ('c0000000-0000-4000-8000-000000000003','c0000000-0000-4000-8000-000000000001',
  '{"solicitud":{"accion":"operation.reset","datos":{"confirmation":"BORRAR DATOS"}},"respuesta":{"reiniciada":true}}');
set local role authenticated;
do $$
declare
  admin text := 'c0000000-0000-4000-8000-000000000001';
  operador text := 'c0000000-0000-4000-8000-000000000002';
  asesor bigint;
  asesor_ajeno bigint;
  ajeno bigint;
  venta_ajena bigint;
  pagador bigint;
  comision bigint;
  diciembre bigint;
  enero bigint;
  venta bigint;
  sin_cobro bigint;
  operacion uuid := gen_random_uuid();
  reinicio uuid := gen_random_uuid();
  reinicio_datos constant jsonb := '{"confirmation":"BORRAR DATOS","includeAdvisors":true}';
  ajuste uuid := gen_random_uuid();
  datos jsonb;
  importacion jsonb;
  resultado jsonb;
  correccion jsonb;
begin
  perform set_config('request.jwt.claim.sub',admin,true);
  asesor := (public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Asesor de prueba"}')->>'id')::bigint;
  asesor_ajeno := (public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Otro asesor","routeNumber":"04"}')->>'id')::bigint;
  if (select numero_ruta from public.asesores where id=asesor_ajeno) is distinct from '04' then
    raise exception 'El alta no guardó el número de ruta.';
  end if;
  datos := jsonb_build_object('advisor',asesor,'routeNumber','007');
  resultado := public.sicar_ejecutar(operacion,'advisor.route',datos);
  if resultado is distinct from public.sicar_ejecutar(operacion,'advisor.route',datos)
    or (select numero_ruta from public.asesores where id=asesor) is distinct from '007' then
    raise exception 'El número de ruta no quedó ligado al asesor.';
  end if;
  operacion := gen_random_uuid();
  ajeno := (public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Grupo ajeno','advisor',asesor_ajeno))->>'id')::bigint;
  venta_ajena := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',ajeno,'name','Venta ajena','folio','AJENO','date','2026-12-08','amount',300))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',
    jsonb_build_object('group',ajeno,'sale',venta_ajena,'tipo','Especial','aplicado',300,'pago',50,'method','Efectivo'));

  perform set_config('request.jwt.claim.sub',operador,true);
  if not exists(select 1 from public.asesores where id=asesor)
    or exists(select 1 from public.asesores where id=asesor_ajeno) then
    raise exception 'El catálogo de asesores no respeta las asignaciones.';
  end if;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'advisor.route',jsonb_build_object('advisor',asesor,'routeNumber','80'));
    raise exception 'El operador pudo cambiar la ruta.';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Grupo ajeno','advisor',asesor));
    raise exception 'El operador adquirió acceso a un grupo ajeno.';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'group.create',jsonb_build_object('name','Otro nombre','advisor',asesor_ajeno));
    raise exception 'El operador adquirió acceso a las ventas de un asesor ajeno.';
  exception when insufficient_privilege then null; end;

  datos := jsonb_build_object('name','Hugo Nanchital','advisor',asesor);
  resultado := public.sicar_ejecutar(operacion,'group.create',datos);
  diciembre := (resultado->>'id')::bigint;
  if (resultado->>'reutilizado')::boolean
    or not exists(select 1 from public.grupo_usuarios u where u.id_grupo=diciembre and u.id_usuario=operador::uuid) then
    raise exception 'El operador no quedó asignado al grupo que creó.';
  end if;
  if resultado is distinct from public.sicar_ejecutar(operacion,'group.create',datos) then
    raise exception 'Un reintento creó otro grupo.';
  end if;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'group.rename',jsonb_build_object('group',diciembre,'name','Cambio del operador'));
    raise exception 'El operador pudo renombrar su grupo.';
  exception when insufficient_privilege then null; end;

  perform set_config('request.jwt.claim.sub',admin,true);
  perform public.sicar_ejecutar(gen_random_uuid(),'group.rename',jsonb_build_object('group',diciembre,'name','Cambio del administrador'));
  if (select nombre from public.grupos where id=diciembre) is distinct from 'Cambio del administrador' then
    raise exception 'El administrador no pudo renombrar el grupo abierto.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'group.rename',jsonb_build_object('group',diciembre,'name','Hugo Nanchital'));
  perform set_config('request.jwt.claim.sub',operador,true);
  importacion := jsonb_build_object(
    'group',diciembre,'rows',jsonb_build_array(
      jsonb_build_object('folio','0031646','date','2026-12-08','name','Cliente de importación','amount',747.50)));
  resultado := public.sicar_ejecutar(gen_random_uuid(),'sale.import',importacion);
  if (resultado->>'insertadas')::int<>1 or not exists (
    select 1 from public.ventas where folio='ASE0031646' and id_asesor=asesor and id_grupo_importacion is null
  ) then
    raise exception 'La importación directa no agregó el prefijo o perdió los ceros del folio.';
  end if;
  select id into strict sin_cobro from public.ventas where folio='ASE0031646';
  perform public.sicar_ejecutar(gen_random_uuid(),'sale.attendance',
    jsonb_build_object('group',diciembre,'sale',sin_cobro,'absent',true));
  if not exists(select 1 from public.inasistencias_corte where id_grupo=diciembre and id_venta=sin_cobro)
    then raise exception 'No guardó la ausencia.'; end if;
  resultado := public.sicar_ejecutar(gen_random_uuid(),'sale.import',importacion);
  if (resultado->>'duplicadas')::int<>1 then
    raise exception 'Reimportar produjo un duplicado.';
  end if;
  resultado := public.sicar_ejecutar(gen_random_uuid(),'group.create',
    jsonb_build_object('name','  hUGO NANCHITAL  ','advisor',asesor_ajeno));
  if (resultado->>'id')::bigint<>diciembre or not (resultado->>'reutilizado')::boolean
    or (select id_asesor from public.grupos where id=diciembre)<>asesor then
    raise exception 'El corte abierto no se reutilizó tal cual.';
  end if;

  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',diciembre,'name','Cliente de diciembre','folio','123','date','2026-12-08','amount',100))->>'id')::bigint;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
      'group',diciembre,'sale',venta,'version',null,'tipo','Consigna','aplicado','100','method','Efectivo','pago','100'));
    raise exception 'La liquidación de Consigna permitió guardar sin folio de nota de crédito.';
  exception when invalid_parameter_value then
    if sqlerrm not like 'Folio de la nota de crédito%' then raise; end if;
  end;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',diciembre,'sale',venta,'version',null,'tipo','Especial','aplicado','100','method','Efectivo','pago','100'));
  perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',diciembre,'cash',100,'deposit',0));
  if (select folio_nota_credito from public.cobranzas where id_venta=venta) is distinct from '123'
    or (select cerrado_por from public.grupos where id=diciembre) is distinct from 'Operador' then
    raise exception 'No guardó el folio o el responsable del corte.';
  end if;

  resultado := public.sicar_ejecutar(gen_random_uuid(),'group.create',datos);
  enero := (resultado->>'id')::bigint;
  if enero=diciembre or (resultado->>'reutilizado')::boolean then
    raise exception 'El nuevo corte reutilizó el ID cerrado.';
  end if;
  if not exists(select 1 from public.grupos where id=diciembre and not abierto and cerrado_en is not null)
    or not exists(select 1 from public.arqueos where id_grupo=diciembre and importe_corte=100) then
    raise exception 'El corte anterior perdió su cierre o su importe.';
  end if;
  if exists(select 1 from public.ventas where folio='AJENO') then
    raise exception 'El operador pudo leer ventas ajenas.';
  end if;

  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',enero,'name','Cliente de enero','folio','123','date','2027-01-08','amount',200))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',enero,'sale',venta,'version',null,'tipo','Especial','aplicado','200','method','Efectivo','creditNoteFolio','NC-PRUEBA','pago','200'));
  perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',enero,'cash',200,'deposit',0));
  if (select count(*) from public.arqueos where id_grupo in(diciembre,enero))<>2
    or (select pago_cliente from public.cobranzas where id_grupo=diciembre)<>100
    or (select pago_cliente from public.cobranzas where id_grupo=enero)<>200
    or (select importe_corte from public.arqueos where id_grupo=enero)<>200 then
    raise exception 'Se mezclaron cobros o arqueos de los dos cortes.';
  end if;
  enero := (public.sicar_ejecutar(gen_random_uuid(),'group.create',datos)->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',enero,'sale',sin_cobro,'version',null,'tipo','Especial','aplicado','747.50','method','Efectivo','pago','50'));
  if not exists(select 1 from public.abonos where id_venta=sin_cobro and id_grupo=enero)
    or (select folio_nota_credito from public.cobranzas where id_venta=sin_cobro) is distinct from 'ASE0031646'
    or not exists(select 1 from public.inasistencias_corte where id_grupo=diciembre and id_venta=sin_cobro) then
    raise exception 'El primer abono no asignó el corte correcto o se perdió la ausencia histórica.';
  end if;
  if not exists(select 1 from public.cobranzas where id_venta=sin_cobro and monto_base=747.50 and saldo=698) then
    raise exception 'Especial no redondeó el importe a 748.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',enero,'sale',sin_cobro,'version',(select version from public.cobranzas where id_venta=sin_cobro),
    'tipo','Especial','method','Efectivo','pago','698'));
  if not exists(select 1 from public.cobranzas where id_venta=sin_cobro and pago_cliente=748 and saldo=0) then
    raise exception 'La liquidación no conservó el total redondeado del primer abono.';
  end if;
  correccion := jsonb_build_object('group',enero,'sale',sin_cobro,
    'version',(select version from public.cobranzas where id_venta=sin_cobro),
    'tipo','Especial','aplicado',747.50,'pago',700,'method','Efectivo','notes','Pago corregido');
  resultado := public.sicar_ejecutar(ajuste,'cobro.corregir',correccion);
  if resultado is distinct from public.sicar_ejecutar(ajuste,'cobro.corregir',correccion)
    or not exists(select 1 from public.cobranzas where id_venta=sin_cobro and id_grupo=enero and pago_cliente=700 and saldo=48)
    or not exists(select 1 from public.abonos where id_venta=sin_cobro and monto=-48 and es_correccion)
    or (select sum(monto) from public.abonos where id_venta=sin_cobro)<>700 then
    raise exception 'La corrección del operador no conservó el grupo, el historial o el total.';
  end if;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',correccion);
    raise exception 'La corrección aceptó una versión anterior del cobro.';
  exception when serialization_failure then null; end;
  correccion := correccion||jsonb_build_object('version',(select version from public.cobranzas where id_venta=sin_cobro));
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',
      correccion||jsonb_build_object('sale',venta_ajena,'version',0));
    raise exception 'El operador modificó un cobro de un grupo sin asignación.';
  exception when insufficient_privilege then null; end;
  pagador := (public.sicar_ejecutar(gen_random_uuid(),'group.create',
    jsonb_build_object('name','Otro corte del operador','advisor',asesor))->>'id')::bigint;
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',correccion||jsonb_build_object('group',pagador));
    raise exception 'El operador corrigió un cobro desde un grupo de trabajo distinto.';
  exception when insufficient_privilege then null; end;

  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',correccion||'{"pago":748}'::jsonb);
  select p.id into strict comision from public.comisiones_pago p join public.cobranzas c on c.id=p.id_cobranza
    where c.id_venta=sin_cobro;
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.batch_select',
    jsonb_build_object('group',pagador,'arrears',true,'selected',true,'ids',jsonb_build_array(comision)));
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.batch_pay',
    jsonb_build_object('group',pagador,'arrears',true,'rows',jsonb_build_array(jsonb_build_object('id',comision,'amount',75))));
  perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',pagador,'cash',0,'deposit',0));
  correccion := correccion||jsonb_build_object('version',(select version from public.cobranzas where id_venta=sin_cobro),'pago',0);
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',correccion);
  if not exists(select 1 from public.comisiones_atrasadas where id_grupo=pagador and id_comision_pago=comision and monto=75 and fecha_pago is not null)
    or not exists(select 1 from public.cobranzas where id_venta=sin_cobro and pago_cliente=0) then
    raise exception 'Corregir el cobro afectó una comisión pagada en otro corte.';
  end if;
  venta := (public.sicar_ejecutar(gen_random_uuid(),'sale.create',
    jsonb_build_object('group',enero,'name','Consigna pendiente','folio','CONSIGNA-PENDIENTE','date','2026-12-08','amount',6962))->>'id')::bigint;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',enero,'sale',venta,'tipo','Consigna','nota',5917,'pago',679,'creditNoteFolio','NC-PRUEBA','method','Efectivo'));
  select p.id into strict comision from public.comisiones_pago p join public.cobranzas c on c.id=p.id_cobranza
    where c.id_venta=venta;
  perform public.sicar_ejecutar(gen_random_uuid(),'commission.select',jsonb_build_object('id',comision));
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',jsonb_build_object(
    'group',enero,'sale',venta,'version',(select version from public.cobranzas where id_venta=venta),
    'tipo','Consigna','nota',5917,'pago',300,'method','Efectivo'));
  if not exists(select 1 from public.cobranzas where id_venta=venta and saldo=379 and comision_espera_liquidacion)
    or exists(select 1 from public.comisiones_pago where id=comision) then
    raise exception 'La corrección parcial debe retirar la comisión marcada para pago.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',enero,'sale',venta,'version',(select version from public.cobranzas where id_venta=venta),
    'tipo','Consigna','pago',100,'method','Efectivo'));
  if exists(select 1 from public.comisiones_pago p join public.cobranzas c on c.id=p.id_cobranza where c.id_venta=venta) then
    raise exception 'Un nuevo abono parcial volvió a crear la comisión suspendida.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.guardar',jsonb_build_object(
    'group',enero,'sale',venta,'version',(select version from public.cobranzas where id_venta=venta),
    'tipo','Consigna','pago',279,'creditNoteFolio','NC-PRUEBA','method','Efectivo'));
  if not exists(select 1 from public.comisiones_pago p join public.cobranzas c on c.id=p.id_cobranza
    where c.id_venta=venta and c.saldo=0 and not c.comision_espera_liquidacion and p.monto=157
      and not p.pagada and not p.preseleccionada) then
    raise exception 'La liquidación debe generar de nuevo la comisión pendiente.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',jsonb_build_object(
    'group',enero,'sale',venta,'version',(select version from public.cobranzas where id_venta=venta),
    'tipo','Consigna','nota',5917,'pago',0,'method','Efectivo'));
  if not exists(select 1 from public.cobranzas where id_venta=venta and pago_cliente=0 and saldo=679 and folio_nota_credito is null)
    or not exists(select 1 from public.abonos where id_venta=venta and monto=-679 and es_correccion)
    or exists(select 1 from public.comisiones_pago p join public.cobranzas c on c.id=p.id_cobranza where c.id_venta=venta) then
    raise exception 'La Consigna en cero debe quedar pendiente, con historial y sin comisión generada.';
  end if;
  perform public.sicar_ejecutar(gen_random_uuid(),'group.close',jsonb_build_object('group',enero,'cash',0,'deposit',0));
  correccion := correccion||jsonb_build_object('version',(select version from public.cobranzas where id_venta=sin_cobro));
  begin
    perform public.sicar_ejecutar(gen_random_uuid(),'cobro.corregir',correccion);
    raise exception 'El operador corrigió un cobro después de cerrar el corte.';
  exception when object_not_in_prerequisite_state then null; end;
  begin
    perform public.sicar_ejecutar(reinicio,'operation.reset',reinicio_datos);
    raise exception 'El usuario pudo reiniciar los datos.';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',admin,true);
  begin
    perform public.sicar_ejecutar(reinicio,'operation.reset','{}');
    raise exception 'Reinició los datos sin confirmación.';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.sicar_ejecutar(reinicio,'operation.reset','{"confirmation":"BORRAR DATOS"}');
    raise exception 'La pantalla anterior pudo borrar los asesores.';
  exception when invalid_parameter_value then null; end;
  resultado := public.sicar_ejecutar('c0000000-0000-4000-8000-000000000003','operation.reset','{"confirmation":"BORRAR DATOS"}');
  if resultado is distinct from '{"reiniciada":true}'::jsonb or not exists(select 1 from public.asesores where id=asesor) then
    raise exception 'El reintento de la versión anterior no conservó su recibo o borró nuevos datos.';
  end if;
  if pg_get_functiondef('app_private.sicar_reiniciar_operacion(uuid,jsonb)'::regprocedure)
    ~* 'delete from public\.[a-z_]+[[:space:]]*;' then
    raise exception 'El reinicio contiene un DELETE sin condición.';
  end if;
  perform public.sicar_ejecutar(reinicio,'operation.reset',reinicio_datos);
  if exists(select 1 from public.grupos union all select 1 from public.ventas union all select 1 from public.inasistencias_corte union all select 1 from public.asesores)
    or (select count(*) from public.perfiles where id in (admin::uuid,operador::uuid) and activo)<>2 then
    raise exception 'El reinicio no borró la operación y los asesores, o afectó las cuentas.';
  end if;
  asesor := (public.sicar_ejecutar(gen_random_uuid(),'advisor.create','{"name":"Asesor de prueba","routeNumber":"008"}')->>'id')::bigint;
  enero := (public.sicar_ejecutar(gen_random_uuid(),'group.create',datos||jsonb_build_object('advisor',asesor))->>'id')::bigint;
  perform public.sicar_ejecutar(reinicio,'operation.reset',reinicio_datos);
  if not exists(select 1 from public.grupos where id=enero)
    or not exists(select 1 from public.asesores where id=asesor and numero_ruta='008') then
    raise exception 'El reintento borró los nuevos datos.';
  end if;
end;
$$;
rollback;
