# 04. Cliente web: acoplamiento entre features y con la base

| Campo | Valor |
|---|---|
| Alcance | `apps/core/client-web/src/app`: 34 features, `core/` (189 archivos), `layout/` y `shared/` |
| Medido sobre | `ef455d34` |
| Datos | [`evidencias/medicion-frontend.json`](evidencias/medicion-frontend.json) (producido por `herramientas/analizar_frontend.py`) |
| Feature por feature | [05-matriz-por-modulo.md](05-matriz-por-modulo.md#cliente-web-feature-por-feature) |

## 1. Cómo está construido y qué se midió

El cliente es Angular, con componentes independientes. Cada feature es una carpeta de
`features/`. La navegación la definen ocho manifiestos de módulo
(`core/modules/manifests/*.manifest.ts`), que cargan las pantallas de forma diferida con
`loadComponent`. Esos manifiestos son la **raíz de composición**: es correcto que conozcan a las
features. La base (`core/`, `layout/`, `shared/`) no debería conocerlas por ningún otro camino.

| Magnitud | Valor |
|---|---|
| Features | 34 |
| Con al menos un hallazgo | 21 (A: 15 · I: 13 · P: 4) |
| Pares de features que se importan | 36, con 67 imports |
| Imports de la base hacia features | 217 = 177 de composición + 34 de barriles + 6 estáticos |
| Barriles de `core/api` | 34, de los cuales 5 no los usa nadie |
| `core/` | 189 archivos, 21,251 líneas, 76 specs |
| `shared/` | 133 archivos, 11,415 líneas, 46 specs |

Códigos: **A** importa código de otra feature. **I** la base la importa fuera de las rutas.
**P** pocas pruebas. Los umbrales están en [05](05-matriz-por-modulo.md#criterios-y-umbrales).

## 2. Hallazgos

### F-01. La base conoce a las features fuera de la tabla de rutas

**Qué.** Hay 217 imports de `core/` y `layout/` hacia `features/`:

- **177 son de composición** (rutas diferidas de los manifiestos). Son correctos.
- **34 pasan por barriles de `core/api`.** Cada barril re-exporta el servicio de datos de una
  feature (`core/api/accounting.service.ts:7 → features/accounting/data/accounting.service`). La
  dirección de la dependencia queda al revés: la base depende de la feature y otras features
  importan «de la base» lo que en realidad es de una feature hermana.
- **6 son imports estáticos de la base a una feature:**

| Archivo de la base | Importa | Efecto |
|---|---|---|
| `core/models/product.model.ts:7` | el tipo `Product` de `features/inventory` | El modelo «común» de producto es el de inventario |
| `core/services/invoices.ts:2` | el tipo `DocumentLot` de `features/inventory/data/stock.service` | La base de facturas depende del servicio de existencias |
| `core/export/statement-export.service.ts:11` | `features/reports/data/financial-reporting.service` | La exportación genérica depende de una feature de reportes |
| `core/services/regional-format.service.ts:7` | `UsersService` de `features/settings` | El formato regional de toda la aplicación depende de la pantalla de ajustes |
| `layout/main/main.layout.ts:26` | `SettingsModal` de `features/settings` | El marco de la aplicación carga los ajustes de forma estática |
| `layout/main/main.layout.ts:108` | `CopilotPanel` de `features/ai` | El marco carga el copiloto de forma estática |

**Barriles que no usa nadie** (se pueden borrar sin efecto): `core/api/dashboard.service.ts`,
`documents.service.ts`, `localization.service.ts`, `reconciliation.service.ts` y
`workflows.service.ts`.

**Evidencia.** [Captura 23](capturas/23-frontend-base-y-features-acopladas.png);
`baseHaciaFeatures` y `barrilesCoreApi` de la medición.

**Por qué importa.** Lo que vive en `core/` se presenta como estable y compartido. Si depende de una
feature, cambiar esa feature rompe la base, y no se puede extraer ni cargar una feature sin
arrastrar la otra. Los dos imports estáticos del `layout` meten los ajustes y el copiloto en el
paquete inicial de **cada** pantalla, aunque el usuario nunca los abra.

### F-02. Features que usan el interior de otras: 36 pares, 67 imports

| Par | Imports | Qué se comparte |
|---|---|---|
| inventory → masters | 8 | `warehouses.service` en 5 pantallas, `units-of-measure.service` |
| purchasing → inventory | 5 | `stock.service`, `product-units.service`, el editor de lotes |
| settings → ai | 4 | Servicio de IA, panel de agentes, panel de políticas, panel MCP |
| settings → auth | 4 | «Agregar empresa» reutiliza tres pasos del registro y su formulario |
| invoices → inventory | 3 | Editor de lotes, existencias, unidades |
| purchasing → masters | 3 | `warehouses.service` en recepciones |
| accounting → contacts | 2 | Servicios de clientes y proveedores en el mayor de terceros |
| accounting → settings | 2 | `organization-settings.service` |
| accounts-payable → accounting | 2 | Servicios de activos fijos y tesorería |
| … 27 pares más | 1 o 2 cada uno | Lista completa en `entreFeatures` |

**Patrones**

1. **`masters` funciona como núcleo compartido sin serlo.** 16 imports de otras features, sobre
   todo de almacenes, unidades y listas de precios. Son catálogos de datos maestros, que todo el
   ERP consume. Deberían publicarse como biblioteca de dominio compartida, con API explícita, no
   como interior de una feature.
2. **`ai` reparte componentes visuales.** La insignia de procedencia de IA la usan cuatro features
   (`sales`, `accounts-payable`, `invoices` y `purchasing`), y los paneles de agentes y de
   políticas viven en `ai` pero se muestran en ajustes. Es un componente de diseño compartido y
   debería estar en `shared/`.
3. **Ajustes reutiliza el registro por dentro.** «Agregar empresa» importa los pasos internos del
   asistente de registro (`add-company.component.ts:8-17`). Reutilizar está bien; hacerlo por el
   interior de otra feature, no. El asistente de alta de empresa es un componente con dos usos y
   debería extraerse.
4. **Un ciclo: `dashboard ↔ overview`.** `overview.page.ts:24` incrusta la pantalla completa
   `DashboardPage`, y un widget del tablero importa `overview.service`. Dos pantallas de inicio que
   se contienen una a la otra.
5. **Las features financieras se leen entre sí.** `accounts-payable` y `payroll` importan
   `treasury.service` de `accounting`, y `settings` importa el catálogo de cuentas. Es coherente con
   T-03 del backend, donde casi todo depende de contabilidad.

**Evidencia.** [Captura 23](capturas/23-frontend-base-y-features-acopladas.png) y la sección
`entreFeatures` de la medición.

### F-03. Features sin pruebas

| Feature | Líneas TS | Archivos | Specs |
|---|---|---|---|
| `workflow` | **8,272** | 24 | **0** |
| `payroll` | 1,668 | 6 | 0 |
| `datasheets` | 849 | 7 | 0 |
| `overview` | 462 | 2 | 0 |
| `legal` | 145 | 1 | 0 (por debajo del umbral) |

**El caso más serio es `workflow`.** Es el editor de flujos de aprobación (8,272 líneas), el
segundo más grande del cliente después de `accounting` y `settings`, y no tiene una sola prueba. En
nómina pasa lo mismo: cálculos con dinero sin una prueba de cliente.

**Stubs.** `manufacturing` (43 líneas), `wms` (39) y `projects` (29) son esqueletos sin
funcionalidad. No son un defecto de código, pero sí una promesa visible si aparecen en el menú.

### F-04. Permisos que solo se comprobaban en el servidor (H-02, corregido)

El repositorio de archivos mostraba subir, cambiar tipo, renombrar y eliminar a quien no tenía
`documents:manage`, y el servidor respondía 403
([capturas 06](capturas/06-lector-ve-acciones-de-gestion.png),
[07](capturas/07-lector-sube-y-recibe-403.png) y [08](capturas/08-lector-cambia-tipo-y-recibe-403.png)).

**La corrección** (`ef455d34`) aplica la directiva `appRequires`, la que ya protegía «Nueva carpeta»,
a esas acciones. La fija una prueba (`repository.spec.ts:153-267`).

**Las demás pantallas.** El barrido, acción por acción, está en la auditoría visual: 166 acciones se ofrecen sin
comprobar el permiso, en 57 pantallas ([V-06](09-auditoria-visual.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar) y su
[anexo](evidencias/acciones-ofrecidas-sin-permiso.md)). **Ya están corregidas**, salvo 20 de Contabilidad, y un control
de CI impide que vuelvan ([registro](10-registro-de-correcciones.md#v-06-la-pantalla-ofrece-lo-que-el-servidor-va-a-negar)).

### Lo que encontró la auditoría visual en el código del cliente

Tres causas son de construcción, no de diseño, y se corrigen una sola vez:

| Causa | Qué se ve | Hallazgo |
|---|---|---|
| Las filas de un formulario se seguían por su posición y no por su línea | La fila enseña una línea y el documento guarda otra | [V-35](09-auditoria-visual.md#v-35-lo-que-se-veía-en-una-línea-no-era-lo-que-se-guardaba), **CORREGIDO** (H-09) |
| `strictTemplates` está apagado: el compilador no revisa las plantillas | La palabra «true» en lugar de un error, y una moneda que no aparece nunca | [V-23](09-auditoria-visual.md#v-23-el-compilador-no-revisa-las-plantillas), **CORREGIDO** |
| Cada pantalla decide cómo tratar un fallo de la API | Un error se lee como «no hay datos», en 231 sitios posibles | [V-22](09-auditoria-visual.md#v-22-un-error-se-muestra-como-no-hay-datos-o-como-la-palabra-true), **CORREGIDO** |

## 3. Evaluación

| Criterio | Valoración | Por qué |
|---|---|---|
| Una responsabilidad por feature | **Media** | Las features siguen los módulos del negocio, pero `masters`, `ai` y `settings` se usan como bibliotecas compartidas sin serlo |
| Acoplamiento | **Medio** | 67 imports entre features y 40 de la base hacia features fuera de las rutas (34 por barriles y 6 estáticos). Sin verificador de fronteras en el cliente, a diferencia del backend |
| Escalabilidad del código | **Media** | La carga diferida es correcta, pero el `layout` mete ajustes y copiloto en el paquete inicial |
| Pruebas | **Desigual** | `core/` está bien cubierto (76 specs), pero `workflow` y `payroll` no tienen ninguna |
| Buenas prácticas | **Buena base** | Componentes independientes, manifiestos por módulo, directiva de permisos reutilizable, `appRequires` |

## 4. Lo que hay que conservar

- **Los manifiestos de módulo** con `loadComponent`: son la raíz de composición correcta.
- **Las directivas `appRequires` y `appHasPermission`**, que esconden lo que el usuario no puede
  hacer.
- **`core/` con pruebas** (76 specs en 189 archivos).
- **La traducción por claves.** `verify:i18n` pasa con «All checks passed.»
  ([`chk-i18n.txt`](evidencias/salidas/chk-i18n.txt)).
