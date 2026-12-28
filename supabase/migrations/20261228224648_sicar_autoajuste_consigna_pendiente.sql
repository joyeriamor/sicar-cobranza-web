-- Mirror the desktop's manual-multiple auto-adjust for an open, pending collection.
-- Change only the private calculation; keep permissions and existing transaction logic.
do $migration$
declare
  codigo text := pg_get_functiondef('app_private.sicar_calcular(numeric,text,jsonb,numeric,numeric)'::regprocedure);
  guardia text := $old$if neto_guardado is null and modalidad in ('Consigna','Promotora 50%')$old$;
  punto text := 'anterior := greatest(objetivo - previo, 0);';
begin
  if strpos(codigo,guardia)=0 or strpos(codigo,punto)=0 then
    raise exception 'No se encontró la regla de autoajuste esperada.';
  end if;
  codigo := replace(codigo,guardia,$new$if (neto_guardado is null or saldo_guardado is distinct from 0) and modalidad in ('Consigna','Promotora 50%')$new$);
  execute replace(codigo,punto,$new$if auto and previo > objetivo then
    raise exception using message = 'El pago acumulado supera el total del autoajuste. Usa Modificar cobro para revisar el importe.', errcode = '22023';
  end if;
  anterior := greatest(objetivo - previo, 0);$new$);
end;
$migration$;

-- Pure calculation regression checks; no sales, collections or payments are created.
do $checks$
declare
  r jsonb;
begin
  r := app_private.sicar_calcular(5000,'Consigna','{"nota":"4100","pago":"1000"}');
  if not (r @> '{"nota":4000,"neto":1000,"base":1000,"ganancia":350,"comision":150,"pago":650,"abono":650,"saldo":0,"elegible":true}') then
    raise exception 'Autoajuste inicial incorrecto: %',r;
  end if;
  r := app_private.sicar_calcular(5000,'Consigna','{"nota":"4100","pago":"1000","saldo_guardado":900}',0,900);
  if not (r @> '{"nota":4000,"neto":1000,"comision":150,"pago":650,"abono":650,"saldo":0}') then
    raise exception 'Autoajuste pendiente incorrecto: %',r;
  end if;
  r := app_private.sicar_calcular(5000,'Consigna','{"nota":"4100","pago":"1000","saldo_guardado":800}',100,900);
  if not (r @> '{"nota":4000,"neto":1000,"comision":150,"pago":650,"abono":550,"saldo":0}') then
    raise exception 'Autoajuste con abonos incorrecto: %',r;
  end if;
  r := app_private.sicar_calcular(5000,'Consigna','{"nota":"4100","pago":"1000","saldo_guardado":0}',900,900);
  if not (r @> '{"nota":4100,"neto":900,"pago":900,"abono":0,"saldo":0}') then
    raise exception 'No se debe autoajustar una venta liquidada: %',r;
  end if;
  r := app_private.sicar_calcular(5000,'Promotora 50%','{"nota":"4100","pago":"1000"}');
  if not (r @> '{"nota":4000,"neto":1000,"pago":500,"abono":500,"saldo":0,"comision":100}') then
    raise exception 'Autoajuste Promotora 50%% incorrecto: %',r;
  end if;
end;
$checks$;
