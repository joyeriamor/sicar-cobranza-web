# AMOR · SICAR Cobranza Web

Versión web de SICARCobranza 1.0.26.0. La operación compartida en Supabase requiere una sesión autorizada.

- `web/` contiene la interfaz, el motor de vista previa y las pruebas.
- `database/schema.sql` contiene el esquema inicial de 16 tablas. Las migraciones posteriores están en `supabase/migrations/`.
- `docs/` contiene la publicación de GitHub Pages, generada a partir de los archivos públicos de `web/`.

## Operación

El primer administrador se activa con el código de un solo uso de `#activar`. Después puede dar de alta cuentas desde **Administración**, asignar privilegios, desactivar perfiles y asignar grupos a operadores. Cada persona entra con su usuario y contraseña inicial. Desde **Configuración** puede cambiar su contraseña. El administrador entrega las credenciales directamente; el sistema no requiere una dirección de correo ni envía invitaciones.

Crea un asesor y asigna su número de ruta. Importa los reportes SICAR desde **Importar ventas** por asesor, con o sin corte activo. El operador necesita acceso a un grupo del asesor; si es el primer grupo, debe crearlo primero. Los folios importados permanecen sin grupo hasta el primer cobro. Excel .xlsx permite identificar las parejas positiva/negativa con estado X; si falta la pareja, el sistema advierte al operador y no cancela automáticamente.

Supabase recalcula cobros, abonos, comisiones, bonos y cierres al guardar. El usuario puede corregir los cobros de su corte abierto, incluso dejarlos en cero. Los cambios administrativos se registran en el historial. El usuario elige asesor de trabajo y sus consultas se limitan a ese asesor dentro de los grupos autorizados. **Reportes** permite exportar CSV, Excel y PDF, con filtros por fecha, asesor, corte, modalidad y estado según la consulta.

**Arqueos** conserva el formato Excel/PDF de corte aprobado. **Administración → Comisión del asesor** es una consulta privada y separada, calculada en Supabase, con descarga independiente. La impresión opcional se configura en Administración.

El ZIP de referencia, su C# y sus bases históricas permanecen fuera de los archivos publicados.

## Comprobaciones y publicación

```sh
node --test web/tests/*.test.cjs
python3 scripts/build_site.py
```

GitHub Pages publica la carpeta `/docs` de `main`. Para probar en otro entorno, aplica primero el esquema inicial y después las migraciones en orden sobre una base Supabase de prueba. Consulta [las notas de la base](database/README.md) y [la referencia de paridad](web/PARIDAD.md).

Las preferencias del tema se guardan en el navegador. Los datos de operación se leen de Supabase.
