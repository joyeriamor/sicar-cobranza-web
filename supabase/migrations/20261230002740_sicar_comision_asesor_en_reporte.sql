-- Single source of truth for the existing .exe calculation and both cut exports.
-- The private helper needs a complete view of historical payments, even when
-- the authorized cut belongs to a different group than the original sale.
-- Authorize the specific cut before reading; disclose only its aggregates.
create function app_private.sicar_calcular_comision_asesor(grupo bigint)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare resultado jsonb;
begin
  if auth.uid() is null or not app_private.puede_ver_grupo(grupo) then
    raise exception using message='No tienes acceso a este corte.',errcode='42501';
  end if;
  if not exists(select 1 from public.arqueos a join public.grupos g on g.id=a.id_grupo where a.id_grupo=grupo and not g.abierto) then
    raise exception using message='Selecciona un corte cerrado.',errcode='22023';
  end if;
  with movimientos as (
    select c.id,c.tipo,c.saldo,
      case when exists(select 1 from public.abonos a where a.id_venta=c.id_venta)
        then coalesce((select sum(a.monto) from public.abonos a where a.id_venta=c.id_venta and a.id_grupo=grupo),0)
        when c.id_grupo=grupo then c.pago_cliente else 0 end as pago,
      coalesce(cp.porcentaje,0) as porcentaje,
      case when cp.pagada and coalesce(cp.id_grupo_pago,cp.id_grupo)=grupo then cp.monto else 0 end as comision
    from public.cobranzas c
    left join public.comisiones_pago cp on cp.id_cobranza=c.id and cp.id_grupo=grupo
    where c.tipo in ('Consigna','Consigna/PXC','Especial','Especial 60%','Promotora 50%')
      and (c.id_grupo=grupo or exists(select 1 from public.abonos a where a.id_venta=c.id_venta and a.id_grupo=grupo))
  ), bases as (
    select tipo,porcentaje,pago-case when saldo<=0 or tipo in ('Especial 60%','Promotora 50%') then comision else 0 end as neto
    from movimientos where pago<>0
  ), acumulados as (
    select coalesce(sum(neto) filter (where tipo in ('Consigna','Consigna/PXC') and porcentaje<>20),0) as base15,
      coalesce(sum(neto) filter (where tipo in ('Consigna','Consigna/PXC') and porcentaje=20),0) as base5,
      coalesce(sum(round(neto*0.05,2)) filter (where tipo='Promotora 50%'),0) as promotora,
      coalesce(sum(round(neto*0.05,2)) filter (where tipo in ('Especial','Especial 60%')),0) as especial
    from bases
  ), auxiliares as (
    select (select a.total_gastos from public.arqueos a where a.id_grupo=grupo) as gastos,
      coalesce((select sum(a.monto) from public.comisiones_atrasadas a where a.id_grupo=grupo),0) as atrasadas,
      coalesce((select sum(round((d.pago-case when cp.pagada and coalesce(cp.id_grupo_pago,cp.id_grupo)=grupo then cp.monto else 0 end)*0.05,2))
        from public.diferencias d left join public.comisiones_pago cp on cp.id_diferencia=d.id and cp.id_grupo=grupo
        where d.id_grupo=grupo and d.tipo='Contado'),0) as contado,
      coalesce((select sum(round(r.monto_abono*0.05,2)) from public.recuperaciones r where r.id_grupo=grupo),0) as recuperaciones
  ), calculo as (
    -- Expenses reduce the 15% consigna base first, then any remainder
    -- reduces the 5% consigna base. Never deduct expenses from special.
    select a.*,x.*,round(greatest(0,a.base15-x.gastos)*0.15,2) as consigna15,round(greatest(0,a.base5-greatest(0,x.gastos-greatest(0,a.base15)))*0.05,2) as consigna5
    from acumulados a cross join auxiliares x
  )
  select to_jsonb(c)||jsonb_build_object(
    'generada',consigna15+consigna5+promotora,
    'consigna_neta',consigna15+consigna5+promotora-atrasadas,
    'especial_contado',especial+contado,
    'total',consigna15+consigna5+promotora-atrasadas+especial+contado+recuperaciones)
  into resultado from calculo c;
  -- Only the three amounts printed in the cut can be disclosed to an operator.
  if not app_private.es_admin() then
    return jsonb_build_object('consigna',resultado->'consigna_neta',
      'especial', (resultado->>'especial_contado')::numeric+(resultado->>'recuperaciones')::numeric,
      'total',resultado->'total');
  end if;
  return resultado;
end;
$$;
revoke all on function app_private.sicar_calcular_comision_asesor(bigint) from public,anon,authenticated;
grant execute on function app_private.sicar_calcular_comision_asesor(bigint) to authenticated;

create or replace function public.sicar_comision_asesor(grupo bigint)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if not app_private.es_admin() then
    raise exception using message='La comisión del asesor es una consulta administrativa.',errcode='42501';
  end if;
  return app_private.sicar_calcular_comision_asesor(grupo);
end;
$$;
revoke all on function public.sicar_comision_asesor(bigint) from public,anon,authenticated;
grant execute on function public.sicar_comision_asesor(bigint) to authenticated;

create function public.sicar_comision_asesor_corte(grupo bigint)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r jsonb;
begin
  r := app_private.sicar_calcular_comision_asesor(grupo);
  if app_private.es_admin() then
    return jsonb_build_object('consigna',r->'consigna_neta',
      'especial',(r->>'especial_contado')::numeric+(r->>'recuperaciones')::numeric,
      'total',r->'total');
  end if;
  return r;
end;
$$;
revoke all on function public.sicar_comision_asesor_corte(bigint) from public,anon,authenticated;
grant execute on function public.sicar_comision_asesor_corte(bigint) to authenticated;
