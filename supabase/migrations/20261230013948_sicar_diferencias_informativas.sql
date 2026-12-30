-- Link imported tickets to previously registered Diferencias without either
-- generating a second financial movement or automatically assigning a cut.
alter table public.ventas
 add column diferencias_informativas jsonb not null default '[]'::jsonb check(jsonb_typeof(diferencias_informativas)='array'),
 add column id_grupo_informativo bigint references public.grupos(id) on delete set null,
 add column informativo_asignado_en timestamptz,
 add constraint venta_grupo_informativo check(id_grupo_informativo is null or diferencias_informativas<>'[]'::jsonb);
create index ventas_informativo_grupo_idx on public.ventas(id_grupo_informativo) where id_grupo_informativo is not null;
create index ventas_diferencias_informativas_idx on public.ventas using gin(diferencias_informativas jsonb_path_ops) where diferencias_informativas<>'[]'::jsonb;
create index diferencias_folio_normalizado_idx on public.diferencias(upper(btrim(folio)));
create index ventas_asesor_folio_normalizado_idx on public.ventas(id_asesor,upper(btrim(folio)));

-- No matching by name or amount: identical advisor + folio, raw or its
-- conventional advisor prefix. If a folio identifies several tickets, require
-- manual review rather than wrongly removing another account's balance.
create function app_private.sicar_cruzar_diferencias_importadas(asesor bigint,prefijo text,filas jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare v public.ventas%rowtype; raw text; refs jsonb; n integer:=0; revisar integer:=0; cuenta integer;
begin
 for v in
  select distinct t.* from public.ventas t
  join jsonb_array_elements(filas) f on t.fecha=(f->>'date')::date and
    (upper(btrim(t.folio))=upper(btrim(f->>'folio')) or (f->>'folio' ~ '^[0-9]+$' and upper(btrim(t.folio))=prefijo||btrim(f->>'folio')))
  where t.id_asesor=asesor and t.cancelada_el is null
 loop
  if v.diferencias_informativas<>'[]'::jsonb then continue; end if;
  raw:=upper(btrim(v.folio));
  if left(raw,3)=prefijo and substring(raw from 4) ~ '^[0-9]+$' then raw:=substring(raw from 4); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',d.id,'tipo',d.tipo) order by d.id),'[]'::jsonb)
    into refs from public.diferencias d join public.grupos g on g.id=d.id_grupo
    where g.id_asesor=asesor and
       upper(btrim(d.folio)) in (upper(btrim(v.folio)),raw,case when raw ~ '^[0-9]+$' then prefijo||raw else raw end);
  if refs='[]'::jsonb then continue; end if;
  select count(*) into cuenta from public.ventas t where t.id_asesor=asesor
   and upper(btrim(t.folio)) in (upper(btrim(v.folio)),raw,case when raw ~ '^[0-9]+$' then prefijo||raw else raw end);
  if cuenta<>1 or exists(select 1 from public.cobranzas c where c.id_venta=v.id)
    or exists(select 1 from public.abonos a where a.id_venta=v.id)
    or exists(select 1 from public.inasistencias_corte a where a.id_venta=v.id)
    or exists(select 1 from public.ventas t cross join lateral jsonb_array_elements(refs) r
         where t.id<>v.id and t.diferencias_informativas<>'[]'::jsonb
           and t.diferencias_informativas @> jsonb_build_array(jsonb_build_object('id',r->'id'))) then
   revisar:=revisar+1;continue;
  end if;
  update public.ventas set diferencias_informativas=refs where id=v.id;
  n:=n+1;
 end loop;
 return jsonb_build_object('informativas',n,'informativas_por_revisar',revisar);
end;
$$;
revoke all on function app_private.sicar_cruzar_diferencias_importadas(bigint,text,jsonb) from public,anon,authenticated;

-- Imported informational rows are not collections, and cannot be charged by
-- a stale client or a direct call to the existing collection/attendance RPC.
create function app_private.sicar_proteger_venta_informativa()
returns trigger language plpgsql set search_path='' as $$
begin
 if exists(select 1 from public.ventas v where v.id=new.id_venta and v.diferencias_informativas<>'[]'::jsonb) then
   raise exception using message='Este folio ya fue registrado en Diferencias. Solo puede asignarse como informativo.',errcode='55000';
 end if;
 return new;
end;
$$;
revoke all on function app_private.sicar_proteger_venta_informativa() from public,anon,authenticated;
create trigger proteger_cobranza_informativa before insert or update on public.cobranzas
 for each row execute function app_private.sicar_proteger_venta_informativa();
create trigger proteger_abono_informativo before insert or update on public.abonos
 for each row execute function app_private.sicar_proteger_venta_informativa();
create trigger proteger_asistencia_informativa before insert or update on public.inasistencias_corte
 for each row execute function app_private.sicar_proteger_venta_informativa();

-- If a difference is edited monetarily, its audit/history stays intact. Its
-- identifying fields may not change or be deleted while a ticket relies on it.
create function app_private.sicar_proteger_origen_informativo()
returns trigger language plpgsql set search_path='' as $$
begin
 if (tg_op='DELETE' or (new.folio,new.id_grupo,new.tipo) is distinct from (old.folio,old.id_grupo,old.tipo))
    and exists(select 1 from public.ventas v where v.diferencias_informativas<>'[]'::jsonb and v.diferencias_informativas @> jsonb_build_array(jsonb_build_object('id',old.id))) then
   raise exception using message='La diferencia ya identifica un folio informativo. Conserva el folio, el grupo y el concepto original.',errcode='55000';
 end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end;
$$;
revoke all on function app_private.sicar_proteger_origen_informativo() from public,anon,authenticated;
create trigger proteger_origen_informativo before update or delete on public.diferencias
 for each row execute function app_private.sicar_proteger_origen_informativo();

-- Explicit cut assignment, only to an open authorized cut of the same advisor.
create function app_private.sicar_asignar_venta_informativa(operacion uuid,datos jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); solicitud jsonb:=jsonb_build_object('accion','sale.informative','datos',datos);
 recibo public.operaciones_idempotentes%rowtype; v public.ventas%rowtype; g public.grupos%rowtype; respuesta jsonb;
begin
 if actor is null or operacion is null or jsonb_typeof(datos) is distinct from 'object' then raise exception using message='Datos inválidos.',errcode='22023';end if;
 perform pg_advisory_xact_lock(747691386210128122);
 perform 1 from public.perfiles where id=actor and activo for share;
 if not found then raise exception using message='Cuenta sin acceso.',errcode='42501';end if;
 select * into recibo from public.operaciones_idempotentes where id=operacion;
 if found then
   if recibo.id_usuario<>actor or recibo.resultado->'solicitud' is distinct from solicitud then raise exception using message='Identificador repetido.',errcode='22023';end if;
   return recibo.resultado->'respuesta';
 end if;
 select * into g from public.grupos where id=(datos->>'group')::bigint and abierto and app_private.puede_ver_grupo(id) for update;
 if g.id is null then raise exception using message='Selecciona un corte abierto y autorizado.',errcode='42501';end if;
 select * into v from public.ventas where id=(datos->>'sale')::bigint and id_asesor=g.id_asesor for update;
 if v.id is null or v.cancelada_el is not null or v.diferencias_informativas='[]'::jsonb then raise exception using message='Folio informativo no disponible para este asesor.',errcode='42501';end if;
 if v.id_grupo_informativo is not null and v.id_grupo_informativo<>g.id then raise exception using message='Este folio ya pertenece a otro corte.',errcode='55000';end if;
 if v.id_grupo_informativo is null then
   update public.ventas set id_grupo_informativo=g.id,informativo_asignado_en=now() where id=v.id;
   insert into public.auditoria(id_usuario,id_grupo,accion,despues,id_operacion)
   values(actor,g.id,'sale.informative',jsonb_build_object('folio',v.folio,'venta',v.id,'conceptos',v.diferencias_informativas,'importe',0),operacion);
 end if;
 respuesta:=jsonb_build_object('sale',v.id,'group',g.id,'informativo',true);
 insert into public.operaciones_idempotentes(id,id_usuario,resultado) values(operacion,actor,jsonb_build_object('solicitud',solicitud,'respuesta',respuesta));
 return respuesta;
end;
$$;
revoke all on function app_private.sicar_asignar_venta_informativa(uuid,jsonb) from public,anon,authenticated;
grant execute on function app_private.sicar_asignar_venta_informativa(uuid,jsonb) to authenticated;

-- Preserve prior access to unassigned sales; an assigned informative ticket
-- must be visible only in authorized cuts (or to the administrator).
create or replace function app_private.sicar_puede_ver_venta(venta bigint, asesor bigint)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and (
  app_private.es_admin()
  or exists(select 1 from public.cobranzas c where c.id_venta=venta and app_private.puede_ver_grupo(c.id_grupo))
  or exists(select 1 from public.abonos a where a.id_venta=venta and app_private.puede_ver_grupo(a.id_grupo))
  or exists(select 1 from public.inasistencias_corte a where a.id_venta=venta and app_private.puede_ver_grupo(a.id_grupo))
  or exists(select 1 from public.ventas v where v.id=venta and v.id_grupo_informativo is not null and app_private.puede_ver_grupo(v.id_grupo_informativo))
  or (not exists(select 1 from public.cobranzas c where c.id_venta=venta)
      and not exists(select 1 from public.ventas v where v.id=venta and v.id_grupo_informativo is not null)
      and exists(select 1 from public.grupos g where g.id_asesor=asesor and app_private.puede_ver_grupo(g.id)))
 );
$$;

do $patch$
declare def text; antes text; despues text;
begin
 def:=pg_get_functiondef('app_private.sicar_importar_con_cancelaciones(uuid,jsonb)'::regprocedure);
 antes:='respuesta := jsonb_build_object(''insertadas'',nuevas,''duplicadas'',repetidas,''canceladas'',canceladas);';
 despues:='respuesta := jsonb_build_object(''insertadas'',nuevas,''duplicadas'',repetidas,''canceladas'',canceladas)||app_private.sicar_cruzar_diferencias_importadas(asesor_id,prefijo_asesor,datos->''rows'');';
 if strpos(def,antes)=0 then raise exception 'Importación cambió';end if;
 execute replace(def,antes,despues);
 def:=pg_get_functiondef('public.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
 antes:='when accion=''sale.import'' then';
 despues:='when accion=''sale.informative'' then app_private.sicar_asignar_venta_informativa(operacion,datos)
    when accion=''sale.import'' then';
 if strpos(def,antes)=0 then raise exception 'Despacho cambió';end if;
 execute replace(def,antes,despues);
 def:=pg_get_functiondef('app_private.sicar_reiniciar_operacion(uuid,jsonb)'::regprocedure);
 antes:='delete from public.diferencias where id is not null;';
 despues:='update public.ventas set diferencias_informativas=''[]''::jsonb,id_grupo_informativo=null,informativo_asignado_en=null where diferencias_informativas<>''[]''::jsonb; delete from public.diferencias where id is not null;';
 if strpos(def,antes)=0 then raise exception 'Reinicio cambió';end if;
 execute replace(def,antes,despues);
end;
$patch$;
