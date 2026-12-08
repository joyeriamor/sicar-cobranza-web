# SICAR Cobranza · Interfaz web

Activa **Vista de prueba** para explorar ventas ficticias y movimientos locales. El primer administrador se activa con un código de un solo uso y da de alta usuarios internos con privilegios y grupos. Con un perfil activo, la web usa exclusivamente los registros autorizados en Supabase. Las preferencias de apariencia siguen siendo locales a cada navegador.

## Construcción

Desde la raíz del proyecto:

```sh
node --test web/tests/*.test.cjs
python3 scripts/build_site.py
```

El código editable está en `web/`. GitHub Pages se sirve desde `docs/`. El generador agrega la versión de cada archivo en función de su contenido. Para generar una vista de prueba de un solo archivo, ejecuta `python3 web/build_preview.py`.

Consulta el [README principal](../README.md) para el flujo de operación y [PARIDAD.md](PARIDAD.md) para el cotejo con C#.
