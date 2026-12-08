# Base SICAR COBRANZA

Proyecto independiente `qdfaspxnhqnccfxtardn`. `schema.sql` describe el esquema inicial y se usa una sola vez al preparar una base nueva. En la base existente debe aplicarse únicamente la migración siguiente que aún no figure en Supabase. El esquema y las migraciones excluyen contraseñas y datos históricos.

## Datos y permisos

Las tablas públicas tienen RLS y conservan las escrituras directas revocadas para `anon` y `authenticated`. `sicar_estado` consulta una instantánea de las filas visibles para un perfil activo. Un operador ve sus grupos asignados; también ve ventas pendientes de ese asesor cuando tiene un grupo abierto autorizado. Los asesores y grupos nuevos se dan de alta desde una cuenta administradora.

`sicar_ejecutar` valida el rol, grupo, versión del cobro, estado del corte y datos de cada mutación. La función privada serializa las mutaciones y almacena el resultado por UUID para que un reintento no duplique la operación. El movimiento y su registro de auditoría se escriben en la misma transacción. Las correcciones se registran como ajustes firmados en el historial. El cierre conserva sus importes de conciliación.

`sicar_usuarios` devuelve las cuentas confirmadas únicamente a perfiles administradores activos. Un registro por sí mismo carece de acceso de negocio. Para habilitar el primer administrador se verifica el correo confirmado en Auth y se crea su perfil por UUID mediante un operador autorizado de la base. La aplicación pública nunca autoconcede ese rol.

## Pruebas

En una base local aislada con los esquemas de Supabase, tras cargar `schema.sql` y la migración, ejecuta:

```sh
psql --set=ON_ERROR_STOP=1 --file=database/tests/operaciones.sql "$DATABASE_URL"
```

La prueba cubre permisos, deduplicación, abonos, liquidación, comisión, correcciones, bono, cierre e intentos de editar un grupo ya cerrado. Los datos ficticios quedan dentro de una transacción revertida. No uses la base de producción para la fixture.
