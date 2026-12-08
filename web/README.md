# AMOR · Control de rutas

Versión web local que traslada progresivamente las reglas de SICARCobranza 1.0.26.0. El objetivo es conservar el funcionamiento del .exe con una interfaz mejor organizada; no migrar los datos históricos.

Abrir `index.html` o `vista-previa.html`. Para un origen local estable, desde esta carpeta ejecutar en un entorno que permita abrir puertos:

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

Después abrir http://127.0.0.1:4173. El almacenamiento directo desde archivo puede variar entre navegadores.

## Acceso y temas

Pantalla de login con Supabase Auth, registro sin privilegios automáticos y verificación de perfil activo. Se requiere crear la primera cuenta y habilitar su perfil de administrador. La vista de prueba permite revisar el sistema sin usar datos reales. Panel de personalización adaptado de K@nd@: ocho paletas, color personalizado y modos claro/oscuro; vista previa global y guardar/cancelar.

## Disponible

- Resumen, diez rutas ficticias, ventas y búsqueda/filtros de cobranza.
- Captura de once modalidades, nota de crédito, monto aplicado, pase por cambio y desglose mixto según corresponda.
- Vista previa del neto, ganancia vendedora, ajuste, pago acumulado, abono de hoy, saldo y comisión.
- Historial local para las cinco modalidades que admiten abonos; evita duplicados y sobrescrituras desde otra pestaña.
- Comisiones pendientes, selección y registro de pago, respetando la espera de liquidación donde corresponde.
- Bonos por ruta: casa, efectivo y mejores vendedoras según documentos elegibles.
- Alta de asesores, grupos y ventas; nombres únicos de grupos y folio/fecha únicos de ventas.
- Diferencias, recuperaciones, inscripciones y comisiones atrasadas.
- Arqueo calculado desde el grupo, gastos detallados y cierre con bloqueo de modificaciones.
- Consulta de cortes cerrados, exportación del resumen financiero e historial local de acciones.
- CSV de ventas con modalidad y desglose, abonos y resumen simplificado por ruta.

## Estado

Sigue siendo una demostración local: usa ventas ficticias, no conecta a Supabase y no reemplaza todavía el .exe. Los datos se guardan únicamente en este navegador. La clave anterior `amor-cobranza-preview-v1` se conserva intacta, pero sus abonos simplificados no se incorporan al nuevo registro `amor-operaciones-v2` porque no tenían modalidad ni base de cálculo.

Consultar `PARIDAD.md` para fuentes exactas, diferencias encontradas y trabajo pendiente. Faltan correcciones completas, importadores Excel/PDF, reportes detallados, registro de bonos y administración de usuarios, además de conectar las operaciones transaccionales del backend. El login ya verifica la sesión y el perfil; no se ha creado la primera cuenta de administrador. Se creó el esquema protegido de 16 tablas en el proyecto independiente SICAR COBRANZA; ver ../database/README.md. La UI aún no guarda datos en ese proyecto.

## Pruebas y vista previa

```sh
node --test tests/*.test.cjs
python3 build_preview.py
```

El generador actualiza `vista-previa.html` y `../amor-preview.html` desde los archivos fuente, sin dependencias externas. La vista incluye los scripts y estilos; Google Fonts es opcional, con tipografías locales de respaldo.

La versión web no tendrá impresión de tickets, por decisión del usuario. La paridad funcional se limita a los procesos y reportes descargables, excluyendo la impresión.
