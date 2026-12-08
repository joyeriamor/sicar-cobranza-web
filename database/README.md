# Base independiente SICAR COBRANZA

Proyecto verificado: `qdfaspxnhqnccfxtardn`. Este proyecto estaba vacío. Se aplicaron `estructura_inicial_cobranza_web` e `indices_relaciones_cobranza`. No se accedió a datos de los proyectos de otros negocios.

`schema.sql` es una instantánea reproducible para una base nueva, no un script para ejecutar otra vez sobre esta base ya creada. No contiene contraseñas ni datos históricos.

## Estado desplegado

16 tablas con RLS habilitada: perfiles, asesores, grupos, asignaciones de grupos, ventas, cobranzas, abonos, diferencias, comisiones, recuperaciones, inscripciones, comisiones atrasadas, arqueos, gastos, auditoría y operaciones idempotentes. Los importes usan NUMERIC(18,2). Folio y fecha únicos, comisión única por origen y un solo arqueo por grupo.

Lectura autenticada condicionada por perfil activo y grupo asignado, o administrador. Los dos helpers de autorización están en esquema privado con search_path fijo y sin ejecución anónima. No se toma autorización desde metadatos editables por el usuario.

Escrituras directas desde el navegador revocadas. Antes de conectar la UI se requieren RPC transaccionales o Edge Functions que validen entradas, calculen cobros en servidor, bloqueen cortes cerrados, apliquen roles y registren auditoría e idempotencia. No debe concederse INSERT/UPDATE general para eludir ese trabajo.

## Comprobaciones ejecutadas en el servidor

- 16 tablas, 16 con RLS; 0 tablas legibles por anon; 0 con permisos INSERT/UPDATE/DELETE para authenticated.
- Transacción de prueba revertida: diferencia 130 − 100 = 30, arqueo 550 − 50 − 400 − 100 = 0, cierre duplicado rechazado, usuario sin sesión ve cero grupos y no puede insertar asesores.
- Asesor de seguridad sin avisos. Se agregaron los 12 índices faltantes de relaciones detectados por el asesor de rendimiento. Solo quedan avisos informativos de índices aún no utilizados porque no hay tráfico ni datos de negocio.

La interfaz continúa trabajando localmente. No se crearon usuarios, no se conectó autenticación y no se enviaron los datos demo al servidor. El esquema normalizado no es una copia del registro JSON de localStorage.
