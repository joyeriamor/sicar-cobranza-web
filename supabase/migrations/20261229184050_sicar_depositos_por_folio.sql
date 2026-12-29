-- Detalle de depósitos en el mismo arqueo, sin alterar los cortes históricos.
-- NULL identifica un arqueo antiguo que solo guardaba el total.
alter table public.arqueos add column depositos jsonb
  check (depositos is null or jsonb_typeof(depositos)='array');
create index arqueos_depositos_folio_idx on public.arqueos using gin (depositos jsonb_path_ops);

-- Las búsquedas solo devuelven los datos necesarios para verificar la referencia.
create function app_private.sicar_conflictos_depositos(corte bigint, folios jsonb)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('folio',f.folio,'group',g.id,'name',g.nombre,'date',a.fecha)
    order by f.folio,a.fecha desc,g.id),'[]'::jsonb)
  from (select distinct upper(btrim(value)) as folio from jsonb_array_elements_text(folios)) f
  join public.arqueos a on a.id_grupo<>corte and
    a.depositos @> jsonb_build_array(jsonb_build_object('folio',f.folio))
  join public.grupos g on g.id=a.id_grupo
$$;
revoke all on function app_private.sicar_conflictos_depositos(bigint,jsonb) from public,anon,authenticated;

create function app_private.sicar_consultar_depositos(corte bigint, folios jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(app_private.puede_ver_grupo(corte),false)
     or not exists(select 1 from public.grupos g where g.id=corte) then
    raise exception using message='No tienes acceso al corte seleccionado.',errcode='42501';
  end if;
  if jsonb_typeof(folios) is distinct from 'array' or jsonb_array_length(folios)>100
    or exists(select 1 from jsonb_array_elements(folios) f where jsonb_typeof(f.value)<>'string'
      or length(btrim(f.value #>> '{}')) not between 1 and 80) then
    raise exception using message='Captura hasta 100 folios válidos de depósito.',errcode='22023';
  end if;
  return app_private.sicar_conflictos_depositos(corte,folios);
end;
$$;
revoke all on function app_private.sicar_consultar_depositos(bigint,jsonb) from public,anon;
grant execute on function app_private.sicar_consultar_depositos(bigint,jsonb) to authenticated;

create function public.sicar_consultar_depositos(corte bigint, folios jsonb)
returns jsonb language sql stable set search_path='' as $$
  select app_private.sicar_consultar_depositos(corte,folios)
$$;
revoke all on function public.sicar_consultar_depositos(bigint,jsonb) from public,anon;
grant execute on function public.sicar_consultar_depositos(bigint,jsonb) to authenticated;

-- Invocada únicamente dentro de los comandos transaccionales existentes,
-- que ya poseen el bloqueo financiero compartido entre cierre y corrección.
create function app_private.sicar_validar_depositos(corte bigint, lista jsonb, confirmados jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  elemento jsonb;
  folio text;
  importe numeric;
  detalle jsonb := '[]';
  folios jsonb := '[]';
  conflicto jsonb;
begin
  if jsonb_typeof(lista) is distinct from 'array' or jsonb_array_length(lista)>100 then
    raise exception using message='Captura hasta 100 depósitos por corte.',errcode='22023';
  end if;
  if confirmados is not null and jsonb_typeof(confirmados) is distinct from 'array' then
    raise exception using message='Confirmación de folios inválida.',errcode='22023';
  end if;
  for elemento in select value from jsonb_array_elements(lista) loop
    if jsonb_typeof(elemento) is distinct from 'object' or jsonb_typeof(elemento->'folio') is distinct from 'string' then
      raise exception using message='Captura el folio de cada depósito.',errcode='22023';
    end if;
    folio:=upper(btrim(elemento->>'folio'));
    if length(folio) not between 1 and 80 then raise exception using message='El folio del depósito debe tener entre 1 y 80 caracteres.',errcode='22023'; end if;
    if folios @> jsonb_build_array(folio) then raise exception using message='El folio '||folio||' está repetido en este corte.',errcode='22023'; end if;
    importe:=app_private.sicar_importe(elemento->>'monto');
    if importe<=0 then raise exception using message='Cada depósito debe ser mayor a cero.',errcode='22023'; end if;
    folios:=folios||jsonb_build_array(folio);
    detalle:=detalle||jsonb_build_array(jsonb_build_object('folio',folio,'monto',importe));
  end loop;
  for conflicto in select value from jsonb_array_elements(app_private.sicar_conflictos_depositos(corte,folios)) loop
    if not (coalesce(confirmados,'[]') @> jsonb_build_array(jsonb_build_object('folio',conflicto->>'folio','group',(conflicto->>'group')::bigint))) then
      raise exception using message='Verifica el depósito con folio '||(conflicto->>'folio')||': ya se registró en el grupo '||
        (conflicto->>'name')||' (corte #'||(conflicto->>'group')||'). Revisa y vuelve a guardar.',errcode='55000';
    end if;
  end loop;
  return detalle;
end;
$$;
revoke all on function app_private.sicar_validar_depositos(bigint,jsonb,jsonb) from public,anon,authenticated;

create function app_private.sicar_total_depositos(detalle jsonb)
returns numeric language sql immutable set search_path='' as $$
  select coalesce(sum((d.value->>'monto')::numeric),0) from jsonb_array_elements(detalle) d
$$;
revoke all on function app_private.sicar_total_depositos(jsonb) from public,anon,authenticated;

-- Conservamos la lógica del cierre y del editor de corte, incluyendo su
-- idempotencia, bitácora, comprobación de permisos y recálculo financiero.
do $patch$
declare f text;
begin
 f:=pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
 if position('      insert into public.arqueos (id_grupo,efectivo,deposito,total_gastos,importe_corte,resumen)' in f)=0
    or position('    when ''group.close'' then' in f)=0 then raise exception 'Revisar función de cierre antes de migrar'; end if;
 f:=replace(f,'  admin_cut_editor boolean', '  detalle_depositos jsonb;
  admin_cut_editor boolean');
 f:=replace(f,'    when ''group.close'' then', $body$    when 'group.close' then
      if not (datos ? 'deposits') and app_private.sicar_importe(datos->>'deposit')<>0 then
        raise exception using message='Actualiza la página y registra cada depósito con su folio.',errcode='22023';
      end if;
      detalle_depositos:=app_private.sicar_validar_depositos(grupo.id,coalesce(datos->'deposits','[]'),datos->'depositConflicts');$body$);
 f:=replace(f,'insert into public.arqueos (id_grupo,efectivo,deposito,total_gastos,importe_corte,resumen)
        values (grupo.id,app_private.sicar_importe(datos->>''cash''),app_private.sicar_importe(datos->>''deposit''),
          total_gastos,(calculo->>''total'')::numeric,calculo) returning * into arqueo;',
 $body$insert into public.arqueos (id_grupo,efectivo,deposito,total_gastos,importe_corte,resumen,depositos)
        values (grupo.id,app_private.sicar_importe(datos->>'cash'),app_private.sicar_total_depositos(detalle_depositos),
          total_gastos,(calculo->>'total')::numeric,calculo,detalle_depositos) returning * into arqueo;$body$);
 if position('calculo,detalle_depositos) returning' in f)=0 then raise exception 'No se integró el detalle al cierre'; end if;
 execute f;

 f:=pg_get_functiondef('app_private.sicar_editar_corte(uuid,text,jsonb)'::regprocedure);
 if position('   update public.arqueos a set efectivo=app_private.sicar_importe(datos->>''cash''),' in f)=0
    or position(' elsif clase=''closing'' and not borrar then' in f)=0 then raise exception 'Revisar editor de corte antes de migrar'; end if;
 f:=replace(f,' cierre public.arqueos%rowtype;', ' cierre public.arqueos%rowtype;
 detalle_depositos jsonb;
 total_depositos numeric;');
 f:=replace(f,'   if jsonb_typeof(datos->''expenses'') is distinct from ''array''', $body$   if datos ? 'expectedDeposits' and coalesce(cierre.depositos,'null'::jsonb) is distinct from datos->'expectedDeposits' then
     raise exception using message='Los folios de depósito cambiaron. Recarga antes de editar.',errcode='40001';
   end if;
   if datos ? 'deposits' then
     detalle_depositos:=app_private.sicar_validar_depositos(corte,datos->'deposits',datos->'depositConflicts');
     total_depositos:=app_private.sicar_total_depositos(detalle_depositos);
   else
     -- Un corte antiguo sin folios conserva su importe anterior. No se admite
     -- registrar ni alterar depósitos sin detalle desde clientes desactualizados.
     if cierre.deposito is distinct from app_private.sicar_importe(datos->>'deposit') then
       raise exception using message='Actualiza la página y registra los depósitos con sus folios.',errcode='22023';
     end if;
     detalle_depositos:=cierre.depositos;
     total_depositos:=cierre.deposito;
   end if;
   if jsonb_typeof(datos->'expenses') is distinct from 'array'$body$);
 f:=replace(f,'deposito=app_private.sicar_importe(datos->>''deposit''),total_gastos=cmd.total_gastos where a.id=cierre.id;',
  'deposito=total_depositos,depositos=detalle_depositos,total_gastos=cmd.total_gastos where a.id=cierre.id;');
 if position('deposito=total_depositos,depositos=detalle_depositos' in f)=0 then raise exception 'No se integró el detalle al editor'; end if;
 execute f;
end $patch$;
