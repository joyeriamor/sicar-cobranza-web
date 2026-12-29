# Traslado de SICARCobranza a web — referencia del 8 de diciembre de 2026

Objetivo: conservar las reglas del programa de escritorio y mejorar la organización web. No se requiere importar la base histórica. El código de referencia está en `el proyecto original SICARCobranza`, AssemblyVersion 1.0.26.0; contiene los ajustes V40. La copia de Escritorio es anterior (1.0.10.0).

## Implementación transaccional

El estado inicial y las discrepancias observadas del .exe quedan documentados abajo. La segunda etapa agrega la migración `sicar_operaciones_transaccionales`, que conecta ventas y cobranzas por asesor y corte a Supabase. Incluye abonos, comisiones, correcciones con ajuste y auditoría, operaciones auxiliares, bonos, gasto/arqueo/cierre, perfiles y asignaciones, importación Excel/PDF y reportes filtrables en CSV.

La validación local cubre persistencia y bloqueos con PostgreSQL, además de reglas y casos de importación. La importación PDF usa texto seleccionable y su compatibilidad debe cotejarse con los formatos PDF reales del negocio. El flujo web conserva el bloqueo de cortes cerrados y excluye reinicio, borrados masivos e impresión. Aún corresponde cotejar en Windows las diferencias de redondeo y de autoajuste descritas aquí y validar el recorrido con la primera cuenta operativa.

### Selección de grupos e historial de cortes

`FrmSeleccionGrupo` permite crear o seleccionar grupos abiertos y `GrupoService.CrearGrupo` inserta un nuevo `IdGrupo` sin una restricción global sobre el nombre. `FormPrincipal` guarda el arqueo por ese ID y `FrmConsultarCierres` consulta el historial por ID y fecha de cierre. La web reutiliza el corte abierto del mismo nombre cuando está autorizado y conserva el ID del corte previo al crear otro con ese nombre. No programa aperturas ni cierres mensuales automáticos.

## Alcance integrado

| Parte | Fuente C# | Implementación web |
| --- | --- | --- |
| Once modalidades y cálculos | `FormPrincipal.cs`, `CalcularTodo`, líneas 2521–3388 | `business-rules.js`, `calcular` |
| Redondeo de ganancias/comisiones al peso | `FormPrincipal.cs`, `RedondearAlEntero`, línea 2503 | Cálculo en centavos enteros, mitades hacia afuera |
| Validaciones al registrar | `FormPrincipal.cs`, `btnGuardarDevolucion_Click`, líneas 3811–3909 | `validarRegistro`; campos mixtos positivos y suma limitada al neto |
| Historial de abonos | `Services/CobranzaService.cs`, `TipoManejaAbonos`, línea 801 | Cinco modalidades; acumulado separado del abono individual |
| Habilitación de comisión | `FormPrincipal.cs`, `GuardarComisionEnPago`, línea 4283 | Especial, mixta, Especial 60% y Promotora 50% esperan liquidación; Consigna puede generar pendiente con pago parcial |
| Saldo guardado | `Models/Venta.cs`, `SaldoRestante` | Resultado usado en tablas y recargas |
| Bonos de casa/efectivo y mejores vendedoras | `Services/BonoService.cs`, líneas 97–335 | Cálculo por ruta, máximo documento por nombre, nivel por $1,000 y candidatas por $1,500 |
| Conciliación de arqueo | `FrmArqueo.cs`, `ActualizarTotales`, línea 818 | Importe del corte − gastos − efectivo − depósitos; captura manual del importe del corte |

La interfaz muestra neto, ganancia, ajuste, pago anterior, abono actual, acumulado, saldo y comisión antes de guardar. Los datos de prueba se guardan en un único registro local con revisión para detectar otra pestaña y evitar sobrescrituras. El historial y las comisiones no se duplican al reenviar el mismo formulario. Los conceptos informativos no crean abonos. Regalo confirma sin escribir un movimiento financiero, igual que el botón Guardar original.

## Diferencias encontradas en el propio código original

- Regalo muestra saldo cero en `CalcularTodo`, pero el botón Guardar retorna sin persistir. La web conserva ese comportamiento de no registro; en la vista de cálculo el saldo procede del modelo, por lo que puede verse el neto.
- Especial/Contado con MontoBase = 0: la pantalla usa la base cero, pero `Venta.SaldoRestante` usa MontoNeto como respaldo. Las tablas web usan el modelo guardado. Contado exige Monto Aplicado positivo al registrar.
- Consigna con centavos: la web calcula el porcentaje a cobrar sobre el neto y redondea al peso al final. Usa ese total para sugerir el pago, calcular el saldo y liquidar. La comisión se genera al peso a partir de la base y el porcentaje de la modalidad.
- Autoajuste de Consigna y Promotora 50% (FormPrincipal.cs, ramas de cálculo): si la venta neta es menor a $1,000 y se captura manualmente un múltiplo de $1,000 superior al neto, se modifica la nota y se calcula el pago real. Ejemplo Consigna $5,000 − NC $4,100, captura $1,000: NC $4,000, neto $1,000, ganancia $350, comisión $150, pago $650. La web muestra y guarda los importes ajustados también al liquidar un pendiente del corte abierto, sin duplicar abonos anteriores. No modifica ventas ya liquidadas salvo mediante corrección explícita; los pagos previos que superen el nuevo total requieren revisar el cobro antes de ajustar. La comprobación se basa en el código original, no en una ejecución de Windows.
- El motor permite calcular correcciones reemplazando el total sin sumarlo al anterior, pero la interfaz no habilita correcciones hasta trasladar los permisos, grupos/cortes y auditoría. La modalidad y base del cobro quedan bloqueadas una vez registrado.

## Pendientes al cierre de la etapa local (registro histórico)

1. Importación de ventas desde Excel/PDF; el alta manual, los asesores y los grupos ya están implementados localmente.
2. Correcciones de cobros liquidados/pendientes, cambios de modalidad, reconstrucción de historial y permisos administrativos.
3. Registro/pago de objetivos de bonos en Diferencias; hoy se calculan los objetivos y se pueden capturar los conceptos manualmente.
4. Autenticación y administración de usuarios; endpoints transaccionales que calculen en servidor y conecten la UI al esquema Supabase ya creado.
5. Reportes descargables detallados equivalentes a las consultas del escritorio, además de los CSV actuales.
6. Cotejo visual en navegador y funcional con el .exe en Windows antes de declarar equivalencia completa.

## Segunda entrega: grupos, operaciones y cierre

- `workflow.js` traslada validaciones de GrupoService, VentaService, FrmDiferencia, FrmRecuperacion y FrmArqueo. `management.js` presenta sus formularios.
- Asesores, grupos, renombrado de grupos abiertos, ventas y deduplicación por folio/fecha.
- Diferencias: pago menos monto otorgado; Contado genera comisión al 10%, redondeada al entero y vinculada únicamente a esa diferencia. Cartón se registra con este nombre normalizado para que su efectivo entre al arqueo.
- Recuperaciones conservan mes, grupo de origen y modalidad. Inscripciones y comisiones atrasadas se registran por grupo; estas últimas se restan del corte incluso pendientes, como en el escritorio.
- Pago de comisiones, sin repetir ni cambiar las ya pagadas. El arqueo descuenta solo comisiones normales pagadas.
- Cierre con importe automático, gastos detallados, efectivo y depósito. Snapshot del resumen y conciliación conservado para consulta; se permite cerrar con faltante/sobrante, igual que el original. Un corte cerrado no puede recibir abonos, auxiliares, nuevas ventas ni pagos de comisiones, ni volver a cerrarse.
- El cierre y la consulta CSV no sustituyen todavía los reportes descargables detallados. No se implementó reapertura sin validar primero su flujo administrativo.
- Historial local de acciones; los cobros conservan antes/después. La atribución por usuario está pendiente de autenticación.
- La base independiente SICAR COBRANZA tiene 16 tablas con RLS, índices, importes decimales, autorizaciones de lectura por grupo y escrituras públicas revocadas. Las comprobaciones SQL de diferencias, arqueos, duplicados y denegación de escritura fueron revertidas y no dejaron datos de prueba. Detalles en `../database/README.md`.

## Verificación realizada

109 pruebas automatizadas con Node.js: límites de tramos, notas, abonos, ajuste mixto, autoajustes, redondeo, modalidades informativas, bonos, conciliación, doble envío, recarga, cambios en otra pestaña y fallo de almacenamiento. Las pruebas de interfaz ejecutan los scripts reales con un adaptador DOM en memoria; no sustituyen una prueba visual en navegador.

Se verificó la sintaxis de los scripts. Además se ejecutaron comprobaciones SQL contra la nueva estructura de Supabase y el asesor de seguridad no reportó avisos. No se ejecutó el .exe de Windows ni se afirma una comparación automática con ese ejecutable. La prueba visual con Chrome no pudo completarse: el entorno impide abrir el navegador de pruebas y escuchar un puerto local. La base histórica y el proyecto C# no fueron modificados.

## Acceso y publicación preparada

Login con Supabase Auth y perfil activo, registro sin permisos automáticos y temas claro/vino, oscuro y arena. La vista de prueba permanece separada y no consulta datos de negocio del servidor. Se revisaron la pantalla de acceso y el selector en Chrome nativo. La carpeta /docs está lista para Pages; el sitio está publicado en joyeriamor/sicar-cobranza-web. El primer administrador sigue pendiente.

La versión web no tendrá impresión de tickets, por decisión del usuario. La paridad funcional se limita a los procesos y reportes descargables, excluyendo la impresión.

Personalización visual adaptada del panel de K@nd@: ocho paletas, color personalizado, claro/oscuro, vista previa global, guardar/cancelar y contraste automático. Preferencia guardada por navegador.


## Revisión y correcciones de paridad del 22 de diciembre de 2026

- El reporte privado de comisión del asesor se calcula en servidor y requiere rol administrador. Incluye las bases Consigna/PXC al 15% y 5%, gastos sobre base 15%, Promotora 50%, Especial, Contado de Diferencias, Recuperaciones y atrasadas. Se utilizan el saldo persistido y las comisiones realmente aplicadas al corte, evitando duplicar comisiones de un mismo folio; el redondeo de la comisión del asesor es a dos decimales, como FrmReporteCorteDetallado.
- El formato del cierre aprobado se mantiene. El detalle de atrasadas incluye las pendientes que sí afectan el corte, y Promotora 50% se presenta en Especial. Se conserva la distribución mixta actual; no se añade la comisión privada del asesor al cierre ordinario.
- El contexto de asesor se aplica en las consultas, dashboard, grupos, bonos, operaciones, abonos, reportes y arqueos. La autorización de datos continúa dependiendo de las asignaciones RLS; el servidor impide al operador pagar atrasadas de otro asesor. Importación por asesor autorizada incluso sin grupo abierto; el ID del asesor forma parte de la identidad del folio, de modo que dos prefijos iguales no colisionan.
- Reportes: filtro de modalidad, fechas de venta/registro, devoluciones, sin registro, historial por folio, conceptos de operaciones, acumulados y XLSX. No llegó conserva referencia a su corte histórico sin asignar un grupo a los folios intocados. Las diferencias incluyen observaciones y cálculo inmediato; operaciones muestran acumulados de los cuatro módulos.
- Rendimiento: paginación visual de cobranza, índice de cobros por folio interno, consulta de auditoría histórica de 100 registros por petición. Continúa la sincronización incremental. La primera carga sigue obteniendo el estado autorizado; medir el consumo antes de cambiar la arquitectura de consulta.
- Validación pendiente: ejecutar el .exe en Windows y repetir escenarios de autoajuste, cambio de objetivo de bonos, reexportación histórica después de movimientos administrativos y uso real de PDF/Excel. El resumen del arqueo está persistido; el detalle sigue reconstruyéndose desde registros de su corte, por lo que una corrección administrativa puede actualizar el histórico. No se cancela automáticamente con un negativo X aislado: pedir el reporte con los dos renglones X.

### Depósitos por folio en el cuadre

El arqueo registra cada depósito como folio textual y monto; conserva ceros iniciales y calcula automáticamente el total. El cierre y la corrección administrativa verifican en servidor los folios duplicados: un mismo folio no puede aparecer dos veces dentro del corte; si existe en otro corte se muestra el grupo y se exige confirmación explícita. Excel y PDF imprimen el detalle de folios y montos en el cuadro inferior. Los arqueos anteriores conservan el total sin inventar referencias y pueden desglosarse desde Editar corte.
