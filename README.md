# AMOR · SICAR Cobranza Web

Versión web de SICARCobranza 1.0.26.0. Incluye datos compartidos en Supabase y una demostración local independiente.

- `web/` contiene la interfaz, el motor de vista previa y las pruebas.
- `database/schema.sql` contiene el esquema inicial de 16 tablas. Las migraciones posteriores están en `supabase/migrations/`.
- `docs/` contiene la publicación de GitHub Pages, generada a partir de los archivos públicos de `web/`.

## Operación

El primer administrador se activa con el código de un solo uso de `#activar`. Después puede dar de alta cuentas desde **Administración**, asignar privilegios, desactivar perfiles y asignar grupos a operadores. Cada persona entra con su usuario y contraseña inicial. Desde **Configuración** puede cambiar su contraseña. El administrador entrega las credenciales directamente; el sistema no requiere una dirección de correo ni envía invitaciones.

Crea un asesor, abre un grupo e ingresa ventas a mano o con **Importar ventas**. El importador reconoce la primera hoja del Excel `.xlsx` y PDFs SICAR con texto, muestra los renglones omitidos y evita duplicados por fecha y folio. El grupo abierto elegido identifica al asesor de la importación. El primer cobro fija el grupo al que pertenecen el cobro y sus abonos.

Supabase recalcula cobros, abonos, comisiones, bonos y cierres al guardar. Solo un administrador puede corregir cobros y el grupo original debe estar abierto. Un ajuste puede ser positivo o negativo y queda identificado en el historial. **Reportes** filtra y descarga CSV de movimientos; **Arqueos** descarga el corte con su conciliación, gastos y movimientos.

La web no incluye impresión de tickets. El ZIP de referencia, su C# y sus bases históricas permanecen fuera de los archivos publicados.

## Comprobaciones y publicación

```sh
node --test web/tests/*.test.cjs
python3 scripts/build_site.py
```

GitHub Pages publica la carpeta `/docs` de `main`. Para probar en otro entorno, aplica primero el esquema inicial y después las migraciones en orden sobre una base Supabase de prueba. Consulta [las notas de la base](database/README.md) y [la referencia de paridad](web/PARIDAD.md).

La demostración y el tema se guardan en el navegador. Los datos de operación se leen de Supabase y no se escriben al almacenamiento de demostración.
