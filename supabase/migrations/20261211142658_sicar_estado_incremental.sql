-- Compare blocks from the caller's RLS-filtered snapshot. The browser holds the
-- blocks only for its current session and sends back their hashes on refresh.
create function public.sicar_estado_incremental(conocidos jsonb default '{}'::jsonb)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with estado as materialized (
    select public.sicar_estado() as datos
  ), secciones as materialized (
    select s.key, s.value, s.key in (
      'sales','collections','payments','commissions','differences','recoveries',
      'enrollments','overdue','closings','expenses','audit'
    ) as dividir
    from estado e cross join lateral jsonb_each(e.datos) s
  ), bloques as (
    select key, value from secciones where not dividir
    union all
    select key || ':empty', value from secciones where dividir and value = '[]'::jsonb
    union all
    select s.key || ':' || case
      when s.key = 'payments' then left(f.valor->>'id', 2)
      else ((f.valor->>'id')::bigint / 32)::text
    end as key, jsonb_agg(f.valor order by f.posicion) as value
    from secciones s cross join lateral jsonb_array_elements(
      case when s.dividir then s.value else '[]'::jsonb end
    ) with ordinality as f(valor,posicion)
    group by 1
  ), firmas as materialized (
    select key, value, encode(sha256(convert_to(value::text,'UTF8')),'base64') as firma
    from bloques
  ), firmas_cliente as (
    select case when jsonb_typeof(conocidos) = 'object' then conocidos else '{}'::jsonb end as datos
  )
  select jsonb_build_object(
    'blocks', coalesce((
      select jsonb_object_agg(f.key, jsonb_build_array(f.firma,f.value))
      from firmas f where f.firma is distinct from (c.datos->>f.key)
    ),'{}'::jsonb),
    'removed', coalesce((
      select jsonb_agg(k.key)
      from jsonb_object_keys(c.datos) k(key)
      where not exists (select 1 from firmas f where f.key = k.key)
    ),'[]'::jsonb)
  )
  from estado e cross join firmas_cliente c where e.datos is not null;
$$;

revoke all on function public.sicar_estado_incremental(jsonb) from public,anon,authenticated;
grant execute on function public.sicar_estado_incremental(jsonb) to authenticated;
