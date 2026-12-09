-- Corrections use the same open-group and assignment checks as collection writes.
do $$
declare
  definicion text := pg_get_functiondef('app_private.sicar_ejecutar(uuid,text,jsonb)'::regprocedure);
  cambio record;
begin
  for cambio in select * from (values
    ($antes$if accion in ('advisor.create','group.create','profile.set','group.rename','group.assign','cobro.corregir')$antes$,
     $despues$if accion in ('advisor.create','group.create','profile.set','group.rename','group.assign')$despues$),
    ($antes$        raise exception using message = 'Primero registra el cobro.', errcode='22023';
      end if;$antes$,
     $despues$        raise exception using message = 'Primero registra el cobro.', errcode='22023';
      end if;
      if accion = 'cobro.corregir' and perfil.rol <> 'admin'
        and nullif(datos->>'group','')::bigint is distinct from grupo.id then
        raise exception using message = 'El cobro pertenece a otro corte.', errcode='42501';
      end if;$despues$),
    ($antes$        delete from public.comisiones_pago c where c.id_cobranza=cobro.id;$antes$,
     $despues$        delete from public.comisiones_pago c where c.id_cobranza=cobro.id
          and (perfil.rol='admin' or not c.pagada or coalesce(c.id_grupo_pago,c.id_grupo)=grupo.id);$despues$)
  ) as cambios(anterior,nuevo) loop
    if strpos(definicion,cambio.anterior)=0 then
      raise exception 'No se encontró la regla esperada de correcciones: %',cambio.anterior;
    end if;
    definicion := replace(definicion,cambio.anterior,cambio.nuevo);
  end loop;
  execute definicion;
end;
$$;
