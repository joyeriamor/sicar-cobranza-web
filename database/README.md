# Base SICAR COBRANZA

Proyecto independiente `qdfaspxnhqnccfxtardn`. `schema.sql` describe el esquema inicial y se usa una sola vez al preparar una base nueva. En la base existente debe aplicarse únicamente la migración siguiente que aún no figure en Supabase. El esquema y las migraciones excluyen contraseñas y datos históricos. Despliega la función `supabase/functions/sicar-cuentas/index.ts` junto con la migración de cuentas internas; contiene autenticación propia para permitir la activación inicial.

## Datos y permisos

Las tablas públicas tienen RLS y conservan las escrituras directas revocadas para `anon` y `authenticated`. `sicar_estado` consulta una instantánea de las filas visibles para un perfil activo. Un operador ve sus grupos asignados; también ve ventas pendientes de ese asesor cuando tiene un grupo abierto autorizado. Los administradores dan de alta asesores. Operadores activos pueden crear un grupo con un asesor sin grupos ni ventas o con un asesor de un grupo que ya tienen asignado. El nuevo grupo queda asignado a su creador. Para acceder a un grupo ajeno sigue siendo necesaria una asignación administrativa.

El corte se identifica por el ID del grupo, igual que en el esquema de escritorio. El nombre solo debe ser único entre los cortes abiertos. Una solicitud de alta selecciona el corte abierto del mismo nombre cuando es accesible. Al cerrar, se conserva su ID, sus movimientos, su arqueo y su fecha; un corte posterior con el mismo nombre recibe un ID nuevo.

`sicar_ejecutar` valida el rol, grupo, versión del cobro, estado del corte y datos de cada mutación. La función privada serializa las mutaciones y almacena el resultado por UUID para que un reintento no duplique la operación. El movimiento y su registro de auditoría se escriben en la misma transacción. Las correcciones se registran como ajustes firmados en el historial. El cierre conserva sus importes de conciliación.

El alta de cuentas internas se realiza mediante la función de Supabase `sicar-cuentas`. Verifica al administrador activo y usa un identificador reservado de Auth, sin enviar correos. El trigger diferido crea el perfil y su auditoría en la misma transacción que la cuenta y bloquea el autorregistro. Un usuario puede actualizar su propia contraseña. El nombre interno, rol, estado y asignaciones se administran aparte.

El arranque del primer administrador requiere un código aleatorio de un solo uso cuya huella SHA-256 y vencimiento se guardan en `app_private.sicar_instalacion`. Un operador autorizado entrega el código por un canal privado; el administrador elige su usuario y contraseña directamente en la web. La transacción consume el código y deja auditoría.

## Pruebas

En bases locales aisladas, ejecuta `operaciones.sql` tras la primera migración de transacciones y `cuentas.sql` tras las dos migraciones. Para comprobar la función de cuentas usa Node.js 24 o compatible:

```sh
psql --set=ON_ERROR_STOP=1 --file=database/tests/operaciones.sql "$DATABASE_URL"
```

La prueba cubre permisos, deduplicación, abonos, liquidación, comisión, correcciones, bono, cierre e intentos de editar un grupo ya cerrado. Los datos ficticios quedan dentro de una transacción revertida. No uses la base de producción para la fixture.

```sh
psql --set=ON_ERROR_STOP=1 --file=database/tests/cuentas.sql "$DATABASE_URL"
node --test database/tests/edge-cuentas.test.cjs
```
