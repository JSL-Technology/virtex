# Herramientas de la auditoría

Los scripts que produjeron cada medición y cada captura del informe. No contienen rutas de la
máquina donde se ejecutaron: las rutas se pasan como argumentos o con la variable de entorno
`AUDITORIA_DIR`, que por defecto es `<tmp>/auditoria-33`.

Reglas comunes:

- Python siempre con `-I` (modo aislado).
- Los guiones de TypeScript se ejecutan desde la raíz del repositorio:
  ```bash
  TS_NODE_TRANSPILE_ONLY=true TS_NODE_PROJECT=tools/verify/tsconfig.boot.json \
    npx ts-node -r tsconfig-paths/register <guion.ts>
  ```
- Solo usan datos `QA-`. El correo va al buzón de desarrollo.

## Medición

| Script | Uso | Produce |
|---|---|---|
| `analizar_modulos.py` | `python3 -I analizar_modulos.py <repo> <boundaries-config.json> <salida.json>` | Grafo de carpetas del backend, ciclos, repositorios, escrituras, creaciones y SQL sobre tablas ajenas, tamaños y módulos globales |
| `analizar_frontend.py` | `python3 -I analizar_frontend.py <repo> <salida.json>` | Imports entre features y de la base hacia features (composición, barriles y estáticos), tamaños y recursos HTTP |
| `matriz_por_modulo.py` | `python3 -I matriz_por_modulo.py <backend.json> <frontend.json> <boundaries-config.json> <salida.md>` | `05-matriz-por-modulo.md` |

| `inventario_ui.py` | `python3 -I inventario_ui.py <repo> <inventario-ui.json>` | Las rutas, el menú y las secciones de Ajustes del cliente, con su permiso. Es la entrada de los cuatro siguientes |
| `acciones_vs_permisos.mjs` | `node acciones_vs_permisos.mjs <repo> <inventario-ui.json> <salida.json> [grafo.json] [acciones.json]` | Cada acción de pantalla frente al permiso que exige la API. Sigue el código con el compilador de TypeScript y el de Angular |
| `acciones_por_vista.py` | `python3 -I acciones_por_vista.py <inventario-ui.json> <acciones.json> <salida-anterior.json> <salida.md>` | El anexo [acciones de Contabilidad](../evidencias/acciones-de-contabilidad.md) |
| `mapa_del_menu.py` | `python3 -I mapa_del_menu.py <inventario-ui.json> <salida.md>` | El anexo [mapa del menú](../evidencias/mapa-del-menu-de-contabilidad.md) |
| `rutas_del_servidor.py` | `python3 -I rutas_del_servidor.py <repo> <inventario-ui.json> <salida.json>` | Las direcciones de pantalla que envía el servidor y no existen en el cliente |
| `acoplamiento.cjs` | `node acoplamiento.cjs <repo> <aristas.json>` | Quién importa a quién entre las 77 carpetas, símbolo por símbolo, con el analizador de TypeScript |
| `grafo-nest.cjs` | `node grafo-nest.cjs <repo>` | Cada `forwardRef` y si hay, entre archivos, un camino de vuelta que lo justifique |

`boundaries-config.json` se exporta desde la raíz del repositorio con:

```bash
node --input-type=module -e "import * as m from './tools/verify/module-boundaries.config.mjs'; console.log(JSON.stringify({MODULE_OF_FOLDER:m.MODULE_OF_FOLDER, ALLOWED_DEPENDENCIES:m.ALLOWED_DEPENDENCIES}))" > boundaries-config.json
```

## Capturas de código

| Script | Uso |
|---|---|
| `evidencia_codigo.py` | `python3 -I evidencia_codigo.py <repo> <carpeta-del-informe> <carpeta-html> [prefijos]`. Genera una página HTML por captura. `prefijos` es una lista de prefijos numéricos separados por comas (`18,19,25`); sin ella genera todas. |
| `evidencia_contabilidad.py` | `python3 -I evidencia_contabilidad.py <repo> <aristas.json> <carpeta-html> [prefijos]`. Las capturas de código del módulo de Contabilidad. |
| `figuras_contabilidad.py` | `python3 -I figuras_contabilidad.py <carpeta-html> [prefijos]`. Los esquemas: menús, enlaces, arquitectura, volumen y cuadre. |
| `paginas.py` | Lo que comparten las dos anteriores. No se ejecuta. |
| `fotografiar-html.js` | `node fotografiar-html.js <carpeta-html> <carpeta-png>`. Fotografía cada página completa a escala 2 y bloquea toda petición que no sea `file://`. |
| `comprimir.mjs` | `node comprimir.mjs <de> <a> <comienzos>`. Comprime con `sharp` las PNG cuyo nombre empieza por alguno de los textos dados («v00,v01a») |

## Pruebas y capturas en vivo

Necesitan la API (puerto 3000), el cliente (puerto 4200), PostgreSQL, Redis y, para las subidas,
`clamd`.

| Script | Qué hace |
|---|---|
| `seed-33.ts` | Siembra la empresa `QA-DOCS33`: carpetas, archivos (por la API real, con su análisis antivirus), una factura emitida y un miembro lector |
| `shots-33.js` | Capturas 01 a 09: repositorio, subidas EICAR (422) y con el antivirus parado (503), lector antes de H-02 y factura reimpresa. Recibe el PID de `clamd` como argumento para pararlo y reanudarlo. |
| `shots-h02-despues-33.js` | Capturas 06b y 06c, tras corregir H-02 |
| `handlebars-vivo-33.ts` | H-01 de punta a punta: arranca la aplicación completa, emite un aviso de cobro, imprime una factura y emite otro aviso. Deja los correos en el buzón de desarrollo. |
| `handlebars-global-helper.repro.ts` | La reproducción aislada de H-01 con el código real del correo y de la factura |
| `shots-correo-33.js` / `shots-correo-corregido-33.js` | Capturas 10 y 10b: los dos avisos lado a lado |
| `usuarios-borrado-33.ts` | H-07, primera parte: Pasante33 (200) y Vendedora33 (409) |
| `usuarios-borrado-2-33.ts` | H-07, segunda parte: Consultora33 (200, porque pertenece a otra empresa) y Auditora33 (400; tras quitar la evidencia, 200) |
| `shots-h07-33.js` | Capturas 30a a 30c: el borrado rechazado en la interfaz |

## Contabilidad

Los guiones de [`contabilidad/`](contabilidad/) guardan sus datos y sesiones en `$AUDITORIA_DIR/contabilidad/`
(`datos/`, `sesiones/` y `shots/`), nunca en el repositorio. Antes de empezar, copia ahí la carpeta `archivos/`.
`sql.sh` toma la conexión de las variables `DB_*` y abre la base en modo de solo lectura.

| Guion | Qué hace | Hallazgos |
|---|---|---|
| `crear-empresas.ts`, `crear-miembro.ts` | Dos empresas `QA-` por el camino del alta de pago, con propietario y contador, y un auxiliar con permisos sueltos | — |
| `01-base` a `05-ajuste-auditoria` | Un año de operación: apertura, ventas, compras, préstamo, activos, presupuesto y ajuste de auditoría | — |
| `10-tipo-de-asiento`, `20-estados`, `32-anterior` | El tipo del asiento y lo que hace con los estados | C-01, C-17, C-19 |
| `11-aprobacion`, `13-aprobacion-b`, `14-importar-recurrente`, `15-recurrente`, `54-aprobado` | Los siete caminos frente a la política de aprobación | C-02, C-14, C-20 |
| `16-cuentas`, `17-cuentas-b`, `30-destructivas`, `31-tras-fusion`, `41-terceros` | Reglas de la cuenta, fusión, libro por defecto y cuentas de control | C-03, C-04, C-06 a C-08 |
| `12-presupuesto`, `51-presupuesto-dimension` | El control de presupuesto y los centros de costo | C-05 |
| `21-cierre-libros`, `45-cerrar-fantasma`, `55-devengo`, `56-tarea-devengos.ts` | Cierre, mayor cortado, ejercicio creado por una fecha y devengos | C-07, C-15, C-18, C-34 |
| `42-diarios`, `44-varias`, `47-categoria-flujo`, `48-importar`, `57-impuestos`, `58-borrar-itbis` | Diarios, segmentos, categorías, importación e impuestos | C-10, C-16, C-20, C-26, C-28 |
| `40-flujo-activo`, `43-baja-sin-diario`, `50-baja` | Compra y baja de un activo | C-10, C-17, C-23 |
| `46-auditoria`, `53-evidencia`, `52-grupo` | Evidencia de auditoría y consolidación | C-21, C-30 |
| `59-libro-diario` | El informe de libro diario que ninguna pantalla usa | C-12 |
| `61-direcciones-rotas`, `62-evento-asiento`, `63-producto-sin-existencias`, `64-revisar-alerta` | Direcciones que envía el servidor y el evento «Asiento contabilizado» | C-02, C-41, V-34 |
| `explorar-conta`, `cap-*.js` | Abren cada pantalla y toman las capturas. `captura.js`, `sesion.js`, `marcas.js` y `api.mjs` son la base común | Capturas c01 a c41 |

| Guion | Qué hace |
|---|---|
| `cuadre-de-estados.mjs` | `node cuadre-de-estados.mjs <empresa> <año>`. Compara cada estado con una suma independiente en SQL. Solo lee |
| `volumen/volumen.sh` | Copia la base `QA-`, le añade 300,000 asientos, mide los informes y borra la copia |
