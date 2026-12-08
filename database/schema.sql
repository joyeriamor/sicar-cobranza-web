-- New independent SICAR COBRANZA project. No historical SQLite data.
-- Foundation only: clients can read authorized rows, financial writes stay
-- revoked until validated transactional RPCs / Edge Functions are implemented.
begin;
create schema if not exists app_private;
revoke all on schema app_private from public, anon;
grant usage on schema app_private to authenticated;
create table public.perfiles (
 id uuid primary key references auth.users(id) on delete cascade,
 nombre text not null check(length(trim(nombre))>0),
 rol text not null check(rol in ('admin','usuario')),
 activo boolean not null default true,
 creado_en timestamptz not null default now()
);
create table public.asesores (
 id bigint generated always as identity primary key,nombre text not null check(length(trim(nombre))>0),creado_en timestamptz not null default now()
);
create table public.grupos (
 id bigint generated always as identity primary key,nombre text not null check(length(trim(nombre))>0),id_asesor bigint not null references public.asesores(id),
 abierto boolean not null default true,comision_especial boolean not null default false,
 creado_en timestamptz not null default now(),cerrado_en timestamptz,
 check((abierto and cerrado_en is null) or (not abierto and cerrado_en is not null))
);
create unique index grupos_nombre_unico on public.grupos(lower(trim(nombre)));
create table public.grupo_usuarios (
 id_grupo bigint not null references public.grupos(id),id_usuario uuid not null references public.perfiles(id),primary key(id_grupo,id_usuario)
);
create or replace function app_private.es_admin() returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.perfiles p where p.id=auth.uid() and p.activo and p.rol='admin');
$$;
create or replace function app_private.puede_ver_grupo(grupo bigint) returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.perfiles p where p.id=auth.uid() and p.activo and (p.rol='admin' or exists(select 1 from public.grupo_usuarios gu where gu.id_usuario=p.id and gu.id_grupo=grupo)));
$$;
revoke all on function app_private.es_admin() from public,anon;
revoke all on function app_private.puede_ver_grupo(bigint) from public,anon;
grant execute on function app_private.es_admin(),app_private.puede_ver_grupo(bigint) to authenticated;
create table public.ventas (
 id bigint generated always as identity primary key,fecha date not null,folio text not null check(length(trim(folio))>0),cliente_nombre text not null,
 monto numeric(18,2) not null check(monto>0),id_asesor bigint not null references public.asesores(id),
 creado_en timestamptz not null default now(),unique(fecha,folio)
);
create table public.cobranzas (
 id bigint generated always as identity primary key,id_venta bigint not null unique references public.ventas(id),id_grupo bigint not null references public.grupos(id),
 fecha date not null,tipo text not null check(tipo in ('Consigna','Especial','Especial/Consigna','Contado','Garantía','PXC','Bono','Regalo','Especial 60%','Promotora 50%','Consigna/PXC')),
 nota_credito numeric(18,2) not null default 0 check(nota_credito>=0),monto_neto numeric(18,2) not null check(monto_neto>=0),monto_base numeric(18,2) not null check(monto_base>=0),
 monto_consigna_mixta numeric(18,2) not null default 0 check(monto_consigna_mixta>=0),monto_especial_mixta numeric(18,2) not null default 0 check(monto_especial_mixta>=0),
 ganancia_vendedora numeric(18,2) not null default 0 check(ganancia_vendedora>=0),porcentaje_ganancia integer not null default 0,
 comision_promotora numeric(18,2) not null default 0 check(comision_promotora>=0),pago_cliente numeric(18,2) not null default 0 check(pago_cliente>=0),
 ajuste numeric(18,2) not null default 0 check(ajuste>=0),pase_cambio numeric(18,2) not null default 0 check(pase_cambio>=0),
 es_dev_todo boolean not null default false,pago_promotora boolean not null default false,comision20_manual boolean not null default false,
 observaciones text not null default '',version bigint not null default 0,creado_en timestamptz not null default now()
);
create table public.abonos (
 id uuid primary key default gen_random_uuid(),id_venta bigint not null references public.ventas(id),id_grupo bigint not null references public.grupos(id),
 monto numeric(18,2) not null check(monto>0),fecha timestamptz not null default now(),forma_pago text not null check(forma_pago in ('Efectivo','Transferencia','Tarjeta')),
 observaciones text not null default '',id_operacion uuid not null unique
);
create table public.diferencias (
 id bigint generated always as identity primary key,id_grupo bigint not null references public.grupos(id),folio text not null,cliente_nombre text not null,tipo text not null,
 monto_otorgado numeric(18,2) not null check(monto_otorgado>=0),pago numeric(18,2) not null check(pago>=0),
 diferencia numeric(18,2) generated always as (pago-monto_otorgado) stored,observaciones text not null default '',fecha timestamptz not null default now(),check(monto_otorgado>0 or pago>0)
);
create table public.comisiones_pago (
 id bigint generated always as identity primary key,id_grupo bigint not null references public.grupos(id),id_cobranza bigint references public.cobranzas(id),id_diferencia bigint references public.diferencias(id),
 cliente_nombre text not null,concepto text not null,monto numeric(18,2) not null check(monto>0),porcentaje integer not null,
 pagada boolean not null default false,preseleccionada boolean not null default false,fecha_generacion timestamptz not null default now(),fecha_pago timestamptz,
 check(num_nonnulls(id_cobranza,id_diferencia)=1),check(pagada=(fecha_pago is not null))
);
create unique index comision_cobranza_unica on public.comisiones_pago(id_cobranza) where id_cobranza is not null;
create unique index comision_diferencia_unica on public.comisiones_pago(id_diferencia) where id_diferencia is not null;
create table public.recuperaciones (
 id bigint generated always as identity primary key,id_grupo bigint not null references public.grupos(id),folio text not null,cliente_nombre text not null,
 monto_abono numeric(18,2) not null check(monto_abono>0),tipo text not null check(tipo in ('Consigna','Especial')),mes text not null,grupo_origen text not null,fecha timestamptz not null default now()
);
create table public.inscripciones (
 id bigint generated always as identity primary key,id_grupo bigint not null references public.grupos(id),cliente_nombre text not null,costo numeric(18,2) not null check(costo>0),fecha timestamptz not null default now()
);
create table public.comisiones_atrasadas (
 id bigint generated always as identity primary key,id_grupo bigint not null references public.grupos(id),folio text not null,cliente_nombre text not null,
 monto numeric(18,2) not null check(monto>0),mes text not null,fecha timestamptz not null default now(),fecha_pago timestamptz
);
create table public.arqueos (
 id bigint generated always as identity primary key,id_grupo bigint not null unique references public.grupos(id),
 efectivo numeric(18,2) not null check(efectivo>=0),deposito numeric(18,2) not null check(deposito>=0),total_gastos numeric(18,2) not null check(total_gastos>=0),
 importe_corte numeric(18,2) not null,total_entregado numeric(18,2) generated always as (efectivo+deposito) stored,
 diferencia numeric(18,2) generated always as (importe_corte-total_gastos-efectivo-deposito) stored,
 resumen jsonb not null,fecha timestamptz not null default now()
);
create table public.gastos_arqueo (
 id bigint generated always as identity primary key,id_arqueo bigint not null references public.arqueos(id),id_grupo bigint not null references public.grupos(id),
 concepto text not null check(length(trim(concepto))>0),monto numeric(18,2) not null check(monto>0)
);
create table public.auditoria (
 id bigint generated always as identity primary key,id_usuario uuid not null references public.perfiles(id),id_grupo bigint references public.grupos(id),
 accion text not null,antes jsonb,despues jsonb,id_operacion uuid not null,fecha timestamptz not null default now()
);
create table public.operaciones_idempotentes (
 id uuid primary key,id_usuario uuid not null references public.perfiles(id),resultado jsonb not null,fecha timestamptz not null default now()
);
alter table public.perfiles enable row level security;
create policy perfiles_lectura on public.perfiles for select to authenticated using(id=(select auth.uid()) or app_private.es_admin());
alter table public.asesores enable row level security;
create policy asesores_lectura on public.asesores for select to authenticated using(app_private.es_admin() or exists(select 1 from public.grupos g where g.id_asesor=asesores.id and app_private.puede_ver_grupo(g.id)));
alter table public.grupos enable row level security;
create policy grupos_lectura on public.grupos for select to authenticated using(app_private.puede_ver_grupo(id));
alter table public.grupo_usuarios enable row level security;
create policy grupo_usuarios_lectura on public.grupo_usuarios for select to authenticated using(id_usuario=(select auth.uid()) or app_private.es_admin());
alter table public.ventas enable row level security;
create policy ventas_lectura on public.ventas for select to authenticated using(app_private.es_admin() or exists(select 1 from public.cobranzas c where c.id_venta=ventas.id and app_private.puede_ver_grupo(c.id_grupo)));
alter table public.operaciones_idempotentes enable row level security;
create policy operaciones_propias on public.operaciones_idempotentes for select to authenticated using(id_usuario=(select auth.uid()));
do $$ declare t text; begin
 foreach t in array array['cobranzas','abonos','diferencias','comisiones_pago','recuperaciones','inscripciones','comisiones_atrasadas','arqueos','gastos_arqueo','auditoria'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('create policy lectura_grupo on public.%I for select to authenticated using(app_private.puede_ver_grupo(id_grupo))',t);
 end loop;
end $$;
revoke all on all tables in schema public from anon,authenticated;
grant select on public.perfiles,public.asesores,public.grupos,public.grupo_usuarios,public.ventas,public.cobranzas,public.abonos,public.diferencias,public.comisiones_pago,public.recuperaciones,public.inscripciones,public.comisiones_atrasadas,public.arqueos,public.gastos_arqueo,public.auditoria,public.operaciones_idempotentes to authenticated;
revoke all on all sequences in schema public from anon,authenticated;
create index cobranzas_grupo on public.cobranzas(id_grupo);
create index abonos_venta_grupo on public.abonos(id_venta,id_grupo);
create index comisiones_grupo on public.comisiones_pago(id_grupo,pagada);
create index auditoria_grupo_fecha on public.auditoria(id_grupo,fecha);
create index abonos_id_grupo_idx on public.abonos(id_grupo);
create index auditoria_id_usuario_idx on public.auditoria(id_usuario);
create index comisiones_atrasadas_id_grupo_idx on public.comisiones_atrasadas(id_grupo);
create index diferencias_id_grupo_idx on public.diferencias(id_grupo);
create index gastos_arqueo_id_arqueo_idx on public.gastos_arqueo(id_arqueo);
create index gastos_arqueo_id_grupo_idx on public.gastos_arqueo(id_grupo);
create index grupo_usuarios_id_usuario_idx on public.grupo_usuarios(id_usuario);
create index grupos_id_asesor_idx on public.grupos(id_asesor);
create index inscripciones_id_grupo_idx on public.inscripciones(id_grupo);
create index operaciones_idempotentes_id_usuario_idx on public.operaciones_idempotentes(id_usuario);
create index recuperaciones_id_grupo_idx on public.recuperaciones(id_grupo);
create index ventas_id_asesor_idx on public.ventas(id_asesor);
commit;
