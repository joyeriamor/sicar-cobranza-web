# AMOR · SICAR Cobranza Web

Interfaz web del sistema SICARCobranza, con lógica trasladada desde el código del programa de escritorio.

- `web/`: interfaz, reglas y pruebas.
- `database/`: estructura PostgreSQL y estado del backend.
- `docs/`: sitio estático para GitHub Pages, generado desde una lista explícita de archivos públicos.

## Revisar la aplicación

La entrada presenta login con Supabase y una vista de prueba sin datos reales. Los temas Claro · Vino, Oscuro y Arena se guardan como preferencia del navegador.

El acceso autenticado requiere una cuenta de Supabase Auth y un perfil activo asignado por el administrador. Registrarse no concede permisos ni crea un administrador. La clave incluida en config.js es publicable y no permite escribir directamente en las tablas.

Los movimientos de esta versión todavía se guardan en el navegador. La estructura de Supabase ya está creada; faltan las operaciones transaccionales del servidor y su conexión a los formularios. No se debe usar esta versión para cobros reales.

## Preparación y comprobaciones

```sh
node --test web/tests/*.test.cjs
python3 scripts/build_site.py
```

Publicación en GitHub Pages: rama `main`, carpeta `/docs`. La base SQLite y los datos del programa original están excluidos del repositorio y de la lista de archivos publicados.

El SDK de Supabase se carga desde jsDelivr con versión fija `2.120.0`; Google Fonts es opcional. Si no carga el SDK, el login muestra un error y la vista de prueba continúa disponible.
