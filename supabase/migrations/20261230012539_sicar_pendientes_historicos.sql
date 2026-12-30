-- Imported historical debt is separate from current SICAR sales. Actual
-- receipts are existing recoveries, so they enter the cut and adviser 5% once.
create table public.pendientes (
 id bigint generated always as identity primary key,
 id_asesor bigint not null references public.asesores(id),
 folio text not null,
 origen jsonb not null check (jsonb_typeof(origen)='object'),
 saldo numeric(18,2) not null check(saldo>=0),
 comision_pactada numeric(18,2) not null default 0 check(comision_pactada>=0),
 modalidad text check(modalidad in ('Consigna','Promotora 50%')),
 nota_credito numeric(18,2),
 folio_nota_credito text,
 version bigint not null default 0,
 creado_en timestamptz not null default now(),
 actualizado_en timestamptz not null default now(),
 unique(id_asesor,folio)
);
create table public.pendientes_importaciones (
 id bigint generated always as identity primary key,
 id_pendiente bigint not null references public.pendientes(id),
 id_usuario uuid not null references public.perfiles(id),
 fecha timestamptz not null default now(),
 anterior jsonb,
 siguiente jsonb not null
);
create index pendientes_importaciones_cuenta on public.pendientes_importaciones(id_pendiente,id desc);
alter table public.pendientes enable row level security;
alter table public.pendientes_importaciones enable row level security;
create policy pendientes_lectura on public.pendientes for select to authenticated
 using(app_private.sicar_puede_elegir_asesor(id_asesor));
create policy pendientes_importaciones_lectura on public.pendientes_importaciones for select to authenticated
 using(exists(select 1 from public.pendientes p where p.id=id_pendiente));
revoke all on public.pendientes,public.pendientes_importaciones from public,anon,authenticated;
grant select on public.pendientes,public.pendientes_importaciones to authenticated;

alter table public.recuperaciones
 add column id_pendiente bigint references public.pendientes(id),
 add column id_usuario_pendiente uuid references public.perfiles(id),
 add column forma_pago_pendiente text check(forma_pago_pendiente in ('Efectivo','Transferencia','Tarjeta')),
 add column observaciones_pendiente text;
create index recuperaciones_pendiente_idx on public.recuperaciones(id_pendiente,id desc) where id_pendiente is not null;
alter table public.comisiones_pago
 add column id_pendiente bigint references public.pendientes(id),
 add column folio_pendiente text;
alter table public.comisiones_pago drop constraint comisiones_pago_check,
 add constraint comisiones_pago_origen_unico check(num_nonnulls(id_cobranza,id_diferencia,id_pendiente)=1);
create unique index comision_pendiente_unica on public.comisiones_pago(id_pendiente) where id_pendiente is not null;

-- One canonical representation for preview and import; do not coerce bad values to zero.
create function app_private.sicar_pendiente_normalizar(fila jsonb)
returns jsonb language plpgsql immutable security definer set search_path='' as $$
declare
 fecha date; folio text; nombre text; grupo text;
 consigna numeric; especial numeric; comision numeric; saldo numeric; reestructura numeric;
begin
 if jsonb_typeof(fila) is distinct from 'object' or coalesce(fila->>'date','') !~ '^\d{4}-\d{2}-\d{2}$' then
   raise exception using message='Fecha de pendiente inválida.',errcode='22023'; end if;
 fecha:=(fila->>'date')::date;
 folio:=upper(app_private.sicar_texto(fila->>'folio','Folio',100));
 nombre:=app_private.sicar_texto(fila->>'name','Cliente',200);
 grupo:=app_private.sicar_texto(fila->>'group','Grupo original',200);
 consigna:=app_private.sicar_importe(fila->>'consigna');
 especial:=app_private.sicar_importe(fila->>'especial');
 comision:=app_private.sicar_importe(fila->>'commission');
 if fila->>'balance' is null or btrim(fila->>'balance')='' then
   raise exception using message='Falta saldo del pendiente.',errcode='22023'; end if;
 saldo:=app_private.sicar_importe(fila->>'balance');
 reestructura:=app_private.sicar_importe(fila->>'restructure');
 if length(coalesce(fila->>'legacyPayments',''))>1000 then
   raise exception using message='Observaciones de abonos demasiado largas.',errcode='22023'; end if;
 return jsonb_build_object('date',fecha,'folio',folio,'name',nombre,'group',grupo,
 'consigna',consigna,'especial',especial,'commission',comision,'legacyPayments',btrim(coalesce(fila->>'legacyPayments','')),
 'balance',saldo,'restructure',reestructura,'effective',case when reestructura>0 then reestructura else saldo end);
end;
$$;
revoke all on function app_private.sicar_pendiente_normalizar(jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_pendiente_normalizar(jsonb) to authenticated;

-- If source debt has not changed, keep the actual outstanding balance even
-- when the operator reimports the same original spreadsheet after collecting.
create function app_private.sicar_pendiente_saldo_importado(anterior public.pendientes,nuevo jsonb)
returns numeric language sql immutable set search_path='' as $$
 select case when anterior.id is null or anterior.origen->'effective' is distinct from nuevo->'effective'
   or ((anterior.origen->>'restructure')::numeric>0) is distinct from ((nuevo->>'restructure')::numeric>0)
   then (nuevo->>'effective')::numeric else anterior.saldo end
$$;
revoke all on function app_private.sicar_pendiente_saldo_importado(public.pendientes,jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_pendiente_saldo_importado(public.pendientes,jsonb) to authenticated;

create function public.sicar_pendientes_lista(asesor bigint default null,busqueda text default '',estado text default 'pendientes',grupo text default '',pagina integer default 0)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare resultado jsonb;
begin
 if auth.uid() is null or (asesor is null and not app_private.es_admin())
   or (asesor is not null and not app_private.sicar_puede_elegir_asesor(asesor)) then
   raise exception using message='Selecciona un asesor autorizado.',errcode='42501'; end if;
 if estado not in ('pendientes','liquidados','todos') or pagina not between 0 and 100000 then
   raise exception using message='Filtro inválido.',errcode='22023'; end if;
 with filtradas as materialized (
   select p.*,a.nombre as asesor_nombre from public.pendientes p join public.asesores a on a.id=p.id_asesor
   where (asesor is null or p.id_asesor=asesor)
     and (estado='todos' or (estado='pendientes' and p.saldo>0) or (estado='liquidados' and p.saldo=0))
     and (grupo='' or p.origen->>'group'=grupo)
     and (busqueda='' or strpos(lower(p.folio),lower(busqueda))>0 or strpos(lower(p.origen->>'name'),lower(busqueda))>0)
 ), datos as (
   select * from filtradas order by origen->>'name',id limit 50 offset pagina::bigint*50
 )
 select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(d)) from datos d),'[]'),
 'count',(select count(*) from filtradas),'total',(select coalesce(sum(saldo),0) from filtradas),
 'groups',coalesce((select jsonb_agg(g order by g) from (select distinct p.origen->>'group' as g from public.pendientes p where asesor is null or p.id_asesor=asesor) x),'[]'))
 into resultado;
 return resultado;
end;
$$;
revoke all on function public.sicar_pendientes_lista(bigint,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.sicar_pendientes_lista(bigint,text,text,text,integer) to authenticated;

create function public.sicar_pendientes_previsualizar(asesor bigint,filas jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare f jsonb; n jsonb; anterior public.pendientes%rowtype; saldo_nuevo numeric;
 resultado jsonb:='[]'; vistos text[]:='{}'; pago boolean; generada boolean; conflicto text;
begin
 if auth.uid() is null or not app_private.sicar_puede_elegir_asesor(asesor) then
   raise exception using message='Selecciona un asesor autorizado.',errcode='42501'; end if;
 if jsonb_typeof(filas) is distinct from 'array' or jsonb_array_length(filas) not between 1 and 2000 or octet_length(filas::text)>1500000 then
   raise exception using message='Importa de 1 a 2,000 pendientes por archivo.',errcode='22023'; end if;
 for f in select value from jsonb_array_elements(filas) loop
   n:=app_private.sicar_pendiente_normalizar(f);
   if n->>'folio'=any(vistos) then raise exception using message='Folio repetido en el archivo: '||(n->>'folio'),errcode='22023'; end if;
   vistos:=array_append(vistos,n->>'folio');
   select p.* into anterior from public.pendientes p where p.id_asesor=asesor and p.folio=n->>'folio';
   saldo_nuevo:=app_private.sicar_pendiente_saldo_importado(anterior,n);
   -- A previously paid promoter commission is not silently reopened by an import.
   select exists(select 1 from public.comisiones_pago c where c.id_pendiente=anterior.id and c.pagada) into pago;
   select exists(select 1 from public.comisiones_pago c where c.id_pendiente=anterior.id) into generada;
   conflicto:=case when pago and (saldo_nuevo>0 or (n->>'restructure')::numeric>0 or n->'commission' is distinct from anterior.origen->'commission') then 'Existe una comisión pagada; no se puede reabrir este pendiente por importación.' when generada and saldo_nuevo=0 and n->'commission' is distinct from anterior.origen->'commission' then 'Ya existe una comisión generada; revisa este folio antes de modificar su importe.' end;
   resultado:=resultado||jsonb_build_object('row',n,'version',anterior.version,'before',anterior.origen,
       'balanceBefore',anterior.saldo,'balanceAfter',saldo_nuevo,'conflict',conflicto,
       'status',case when anterior.id is null then 'nuevo' when anterior.origen=n then 'sin_cambios' else 'actualizar' end);
 end loop;
 return resultado;
end;
$$;
revoke all on function public.sicar_pendientes_previsualizar(bigint,jsonb) from public,anon,authenticated;
grant execute on function public.sicar_pendientes_previsualizar(bigint,jsonb) to authenticated;

create function app_private.sicar_pendientes_operar(operacion uuid,accion text,datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid(); solicitud jsonb:=jsonb_build_object('accion',accion,'datos',datos);
 recibo public.operaciones_idempotentes%rowtype; p public.pendientes%rowtype;
 corte public.grupos%rowtype; asesor bigint; f jsonb; n jsonb; v bigint;
 saldo_nuevo numeric; deuda numeric; cobrado numeric; solicitado numeric; anterior_saldo numeric;
 comision numeric; comision_id bigint; recuperacion_id bigint;
 modo text; nota numeric; folio_nota text; calculo jsonb; metodo text; notas text;
 nuevas integer:=0; cambios integer:=0; iguales integer:=0;
 vistos text[]:='{}'; respuesta jsonb; presel boolean; previo jsonb; pagada boolean;
begin
 if actor is null or operacion is null or accion not in ('pending.import','pending.pay') or jsonb_typeof(datos) is distinct from 'object' then
   raise exception using message='Operación de pendientes inválida.',errcode='22023'; end if;
 perform pg_advisory_xact_lock(747691386210128122);
 perform 1 from public.perfiles where id=actor and activo for share;
 if not found then raise exception using message='Cuenta sin acceso.',errcode='42501'; end if;
 select * into recibo from public.operaciones_idempotentes where id=operacion;
 if found then
   if recibo.id_usuario<>actor or recibo.resultado->'solicitud' is distinct from solicitud then
     raise exception using message='Identificador de operación repetido.',errcode='22023'; end if;
   return recibo.resultado->'respuesta';
 end if;
 if accion='pending.import' then
   asesor:=(datos->>'advisor')::bigint;
   if not app_private.sicar_puede_elegir_asesor(asesor) then raise exception using message='Asesor no autorizado.',errcode='42501'; end if;
   if jsonb_typeof(datos->'rows') is distinct from 'array' or jsonb_array_length(datos->'rows') not between 1 and 2000 or octet_length(datos::text)>1600000 then
     raise exception using message='Importa de 1 a 2,000 pendientes por archivo.',errcode='22023'; end if;
   for f in select value from jsonb_array_elements(datos->'rows') loop
     n:=app_private.sicar_pendiente_normalizar(f->'row');
     if n->>'folio'=any(vistos) then raise exception using message='Folio repetido en el archivo.',errcode='22023'; end if;
     vistos:=array_append(vistos,n->>'folio');
     select * into p from public.pendientes where id_asesor=asesor and folio=n->>'folio' for update;
     v:=(f->>'version')::bigint;
     if p.version is distinct from v then raise exception using message='Los datos cambiaron. Vuelve a previsualizar el archivo.',errcode='40001'; end if;
     saldo_nuevo:=app_private.sicar_pendiente_saldo_importado(p,n);
     comision:=case when (n->>'restructure')::numeric>0 then 0
       when p.modalidad is not null then coalesce(nullif((n->>'commission')::numeric,0),p.comision_pactada)
       else (n->>'commission')::numeric end;
     previo:=case when p.id is null then null else to_jsonb(p) end;
     if p.id is null then
       insert into public.pendientes(id_asesor,folio,origen,saldo,comision_pactada)
       values(asesor,n->>'folio',n,saldo_nuevo,comision) returning * into p;
       nuevas:=nuevas+1;
     elsif p.origen=n then iguales:=iguales+1; continue;
     else
       select exists(select 1 from public.comisiones_pago c where c.id_pendiente=p.id and c.pagada) into pagada;
       if pagada and (saldo_nuevo>0 or (n->>'restructure')::numeric>0 or comision<>p.comision_pactada) then
         raise exception using message='El folio '||p.folio||' tiene una comisión pagada. No se puede reabrir ni cambiar su comisión por importación.',errcode='55000'; end if;
       if saldo_nuevo=0 and exists(select 1 from public.comisiones_pago c where c.id_pendiente=p.id and c.monto<>comision) then
         raise exception using message='El folio '||p.folio||' ya tiene una comisión generada. Revisa su importe antes de importar.',errcode='55000'; end if;
       -- An unpaid commission is revoked if the new Excel reopens the balance,
       -- changes its amount, or converts the debt to a restructure.
       delete from public.comisiones_pago c where c.id_pendiente=p.id and not c.pagada
        and (saldo_nuevo>0 or comision<>c.monto);
       update public.pendientes set origen=n,saldo=saldo_nuevo,comision_pactada=comision,
         version=version+1,actualizado_en=now() where id=p.id returning * into p;
       cambios:=cambios+1;
     end if;
     insert into public.pendientes_importaciones(id_pendiente,id_usuario,anterior,siguiente)
      values(p.id,actor,previo,to_jsonb(p));
   end loop;
   respuesta:=jsonb_build_object('insertadas',nuevas,'actualizadas',cambios,'sin_cambios',iguales,'asesor',asesor);
   insert into public.auditoria(id_usuario,accion,despues,id_operacion) values(actor,accion,respuesta,operacion);
 else
   select * into corte from public.grupos g where g.id=(datos->>'group')::bigint and app_private.puede_ver_grupo(g.id) for update;
   if corte.id is null or not corte.abierto then raise exception using message='Selecciona un corte activo y autorizado.',errcode='55000'; end if;
   select * into p from public.pendientes where id=(datos->>'id')::bigint for update;
   if p.id is null or p.id_asesor<>corte.id_asesor or not app_private.sicar_puede_elegir_asesor(p.id_asesor) then
     raise exception using message='El pendiente no pertenece al asesor del corte activo.',errcode='42501'; end if;
   if (datos->>'version')::bigint is distinct from p.version then raise exception using message='El pendiente cambió. Consulta su saldo actualizado.',errcode='40001'; end if;
   if p.saldo<=0 then raise exception using message='Este pendiente ya está liquidado.',errcode='55000'; end if;
   solicitado:=app_private.sicar_importe(datos->>'amount');
   deuda:=p.saldo; comision:=p.comision_pactada; modo:=p.modalidad;
   nota:=p.nota_credito; folio_nota:=p.folio_nota_credito;
   cobrado:=solicitado;
   if (p.origen->>'restructure')::numeric=0 and (p.origen->>'consigna')::numeric>=5000 and modo is null then
     modo:=datos->>'mode';
     if modo is null or modo not in ('Consigna','Promotora 50%') then
       raise exception using message='Selecciona nota de crédito o cobro al 50%.',errcode='22023'; end if;
     nota:=case when modo='Consigna' then app_private.sicar_importe(datos->>'credit') else 0 end;
     if nota>(p.origen->>'consigna')::numeric then raise exception using message='La nota de crédito supera la consigna.',errcode='22023'; end if;
     folio_nota:=case when modo='Consigna' and nota>0 then app_private.sicar_texto(datos->>'creditFolio','Folio de nota de crédito',100) end;
     -- Use exactly the existing collection calculator, including the peso rounding.
     calculo:=app_private.sicar_calcular((p.origen->>'consigna')::numeric,modo,
       jsonb_build_object('nota',nota,'pago',case when coalesce((datos->>'useSuggested')::boolean,false) then 0 else solicitado end));
     if (calculo->>'nota')::numeric is distinct from nota then cobrado:=(calculo->>'abono')::numeric; end if;
     nota:=(calculo->>'nota')::numeric;
     deuda:=greatest(0,(calculo->>'pago')::numeric+(calculo->>'saldo')::numeric
       +(p.origen->>'especial')::numeric-greatest(0,(p.origen->>'consigna')::numeric+(p.origen->>'especial')::numeric-p.saldo));
     if comision=0 then comision:=(calculo->>'comision')::numeric; end if;
     if cobrado<>solicitado then cobrado:=least(cobrado,deuda); end if;
   elsif nullif(datos->>'mode','') is not null then
     raise exception using message='Este pendiente ya tiene definido su saldo. No se puede volver a aplicar modalidad.',errcode='22023';
   end if;
   if cobrado>deuda or (cobrado=0 and deuda>0) then raise exception using message='El abono debe ser mayor a cero y no superar el saldo.',errcode='22023'; end if;
   if deuda=0 and (p.modalidad is not null or modo is null) then raise exception using message='No hay importe a cobrar.',errcode='22023'; end if;
   if (datos->>'expectedBalance')::numeric is distinct from deuda or (datos->>'expectedAmount')::numeric is distinct from cobrado then
     raise exception using message='El cálculo cambió. Revisa el importe antes de guardar.',errcode='40001'; end if;
   metodo:=datos->>'method';
   if metodo not in ('Efectivo','Transferencia','Tarjeta') or metodo is null then raise exception using message='Selecciona la forma de pago.',errcode='22023'; end if;
   notas:=left(coalesce(datos->>'notes',''),300);
   saldo_nuevo:=deuda-cobrado; anterior_saldo:=p.saldo;
   if cobrado>0 then
     insert into public.recuperaciones(id_grupo,folio,cliente_nombre,monto_abono,tipo,mes,grupo_origen,total_deuda,saldo_restante,
       id_pendiente,id_usuario_pendiente,forma_pago_pendiente,observaciones_pendiente)
     values(corte.id,p.folio,p.origen->>'name',cobrado,case when (p.origen->>'consigna')::numeric>0 then 'Consigna' else 'Especial' end,
       to_char((p.origen->>'date')::date,'YYYY-MM'),p.origen->>'group',deuda,saldo_nuevo,p.id,actor,metodo,notas)
     returning id into recuperacion_id;
   end if;
   if saldo_nuevo=0 and comision>0 and (p.origen->>'restructure')::numeric=0 and cobrado>0 then
     presel:=coalesce((datos->>'markCommission')::boolean,false);
     insert into public.comisiones_pago(id_grupo,id_pendiente,folio_pendiente,cliente_nombre,concepto,monto,porcentaje,preseleccionada)
     values(corte.id,p.id,p.folio,p.origen->>'name','Pendiente',comision,0,presel)
     on conflict(id_pendiente) where id_pendiente is not null do nothing returning id into comision_id;
   end if;
   update public.pendientes set saldo=saldo_nuevo,comision_pactada=comision,modalidad=modo,nota_credito=nota,
      folio_nota_credito=folio_nota,version=version+1,actualizado_en=now() where id=p.id;
   respuesta:=jsonb_build_object('id',p.id,'group',corte.id,'recovery',recuperacion_id,'amount',cobrado,'balance',saldo_nuevo,
     'advisorCommission',round(cobrado*0.05,2),'commission',case when comision_id is not null then comision else 0 end);
   insert into public.auditoria(id_usuario,id_grupo,accion,antes,despues,id_operacion)
   values(actor,corte.id,accion,jsonb_build_object('id',p.id,'folio',p.folio,'saldo',anterior_saldo),respuesta,operacion);
 end if;
 insert into public.operaciones_idempotentes(id,id_usuario,resultado)
 values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
 return respuesta;
end;
$$;
revoke all on function app_private.sicar_pendientes_operar(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_pendientes_operar(uuid,text,jsonb) to authenticated;
create function public.sicar_pendientes_operar(operacion uuid,accion text,datos jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select app_private.sicar_pendientes_operar(operacion,accion,datos)
$$;
revoke all on function public.sicar_pendientes_operar(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.sicar_pendientes_operar(uuid,text,jsonb) to authenticated;

-- An authorized advisor can see the complete repayment history, even when the
-- original group has since closed or was assigned to another operator.
create function app_private.sicar_pendiente_historial(cuenta bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.pendientes%rowtype; resultado jsonb;
begin
 select * into p from public.pendientes where id=cuenta;
 if p.id is null or auth.uid() is null or not app_private.sicar_puede_elegir_asesor(p.id_asesor) then
   raise exception using message='Pendiente no autorizado.',errcode='42501'; end if;
 select jsonb_build_object('account',to_jsonb(p),'payments',coalesce((select jsonb_agg(jsonb_build_object(
   'id',r.id,'date',r.fecha,'group',r.id_grupo,'groupName',g.nombre,'amount',r.monto_abono,'balance',r.saldo_restante,
   'method',r.forma_pago_pendiente,'notes',r.observaciones_pendiente,'user',u.nombre,'advisorCommission',round(r.monto_abono*0.05,2))
   order by r.fecha desc,r.id desc) from public.recuperaciones r join public.grupos g on g.id=r.id_grupo
   left join public.perfiles u on u.id=r.id_usuario_pendiente where r.id_pendiente=cuenta),'[]'),
 'imports',coalesce((select jsonb_agg(jsonb_build_object('date',i.fecha,'before',i.anterior->'saldo','after',i.siguiente->'saldo','user',u.nombre) order by i.id desc)
    from public.pendientes_importaciones i join public.perfiles u on u.id=i.id_usuario where i.id_pendiente=cuenta),'[]')) into resultado;
 return resultado;
end;
$$;
revoke all on function app_private.sicar_pendiente_historial(bigint) from public,anon,authenticated;
grant execute on function app_private.sicar_pendiente_historial(bigint) to authenticated;
create function public.sicar_pendiente_historial(cuenta bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
 select app_private.sicar_pendiente_historial(cuenta)
$$;
revoke all on function public.sicar_pendiente_historial(bigint) from public,anon,authenticated;
grant execute on function public.sicar_pendiente_historial(bigint) to authenticated;

-- Generic recovery editing/deletion must not desynchronize a pending balance.
-- Clearing all operations is still supported by the existing authorized reset.
create function app_private.sicar_proteger_recuperacion_pendiente()
returns trigger language plpgsql set search_path='' as $$
begin
 if old.id_pendiente is not null and not (coalesce(current_setting('sicar.reset_pendientes',true),'')='on' and app_private.es_admin()) then
   raise exception using message='Esta recuperación está vinculada a Pendientes y no puede editarse ni eliminarse desde el corte.',errcode='55000'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end;
$$;
revoke all on function app_private.sicar_proteger_recuperacion_pendiente() from public,anon,authenticated;
create trigger proteger_recuperacion_pendiente before update or delete on public.recuperaciones
for each row execute function app_private.sicar_proteger_recuperacion_pendiente();

-- Preserve the accounting identity of an imported promoter commission. Paying
-- or unmarking it remains the same operation as any other commission.
create function app_private.sicar_proteger_comision_pendiente()
returns trigger language plpgsql set search_path='' as $$
begin
 if old.id_pendiente is not null and (new.id_pendiente,new.monto,new.id_grupo,new.folio_pendiente,new.porcentaje,new.concepto)
   is distinct from (old.id_pendiente,old.monto,old.id_grupo,old.folio_pendiente,old.porcentaje,old.concepto) then
   raise exception using message='La comisión de un pendiente conserva su importe y origen.',errcode='55000'; end if;
 return new;
end;
$$;
revoke all on function app_private.sicar_proteger_comision_pendiente() from public,anon,authenticated;
create trigger proteger_comision_pendiente before update on public.comisiones_pago
for each row execute function app_private.sicar_proteger_comision_pendiente();

-- Extend the existing commission payment and reset logic without a second
-- accounting system. Late payment of a pending promoter commission is a cash
-- expense, not a reduction of the adviser's 5% of actual recoveries.
do $migration$
declare codigo text; viejo text; nuevo text;
begin
 codigo:=pg_get_functiondef('app_private.sicar_gestionar_comisiones(uuid,text,jsonb)'::regprocedure);
 viejo:='select d.folio into folio from public.diferencias d where d.id=comision.id_diferencia;';
 nuevo:='select coalesce(comision.folio_pendiente,(select d.folio from public.diferencias d where d.id=comision.id_diferencia)) into folio;';
 if strpos(codigo,viejo)=0 then raise exception 'No se encontró la regla de folio atrasado.'; end if;
 execute replace(codigo,viejo,nuevo);
 codigo:=pg_get_functiondef('app_private.sicar_reiniciar_operacion(uuid,jsonb)'::regprocedure);
 viejo:='delete from public.recuperaciones where id is not null;';
 nuevo:='perform set_config(''sicar.reset_pendientes'',''on'',true); delete from public.recuperaciones where id is not null; delete from public.pendientes_importaciones where id is not null; delete from public.pendientes where id is not null; perform set_config(''sicar.reset_pendientes'',''off'',true);';
 if strpos(codigo,viejo)=0 then raise exception 'No se encontró la regla de reinicio.'; end if;
 execute replace(codigo,viejo,nuevo);
 codigo:=pg_get_functiondef('app_private.sicar_calcular_comision_asesor(bigint)'::regprocedure);
 viejo:='select sum(a.monto) from public.comisiones_atrasadas a where a.id_grupo=grupo';
 nuevo:='select sum(a.monto) from public.comisiones_atrasadas a where a.id_grupo=grupo and not exists(select 1 from public.comisiones_pago cp where cp.id=a.id_comision_pago and cp.id_pendiente is not null)';
 if strpos(codigo,viejo)=0 then raise exception 'No se encontró la regla de comisión atrasada.'; end if;
 execute replace(codigo,viejo,nuevo);
end;
$migration$;
