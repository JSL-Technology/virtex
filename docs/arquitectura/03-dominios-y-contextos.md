# 03 · Dominios y contextos acotados

Decisiones: [ADR-0003](adr/0003-monolito-modular.md) y
[ADR-0008](adr/0008-ddd-hexagonal-y-propiedad-de-datos.md). Un monolito modular **de verdad**: cada
módulo es dueño de sus datos, expone una interfaz pública y depende solo de lo que se le permite.

## 1. Dominios, contextos y carpetas

La unidad que comprueba la puerta `verify:boundaries` es el **contexto acotado**. Cada carpeta de
`apps/backend/api/src/app/` pertenece a uno, y cada contexto depende solo de los que lista y solo de lo
que publican. Los decide [ADR-0039 §2](adr/0039-reglas-de-frontera-revisadas.md) y los declara
`tools/verify/module-boundaries.config.mjs` (`CONTEXT_OF_FOLDER` y `CONTEXT_DEPENDENCIES`). Los dominios de
la línea base los agrupan. «Base» significa `plataforma`, `identidad`, `monetizacion` y `colaboracion`.

| Dominio | Contexto | Carpetas | Depende de |
|---|---|---|---|
| **Infraestructura y adaptadores** | `plataforma` | `common`, `shared`, `contracts`, `core`, `security`, `i18n`, `config`, `currencies`, `markets`, `geo`, `cache`, `queues`, `websockets`, `mail`, `search`, `health`, `metrics`, `storage`, `database`, `audit` | — |
| **Platform** | `control-plane` | `control-plane`, `payment`, `legal` | `plataforma` |
| | `monetizacion` | `saas` | `plataforma`, `control-plane` |
| | `identidad` | `auth`, `users`, `roles`, `organizations` | `plataforma`, `monetizacion` |
| | `colaboracion` | `workflow-engine`, `workflows`, `documents`, `notifications`, `push-notifications`, `my-work` | `plataforma`, `identidad`, `monetizacion` |
| | `extensiones` | `extensions` | base |
| | `integracion-de-datos` | `data-transfer`, `inbound-mail` | base, `ledger`, `tesoreria`, `inventario`, `ventas`, `compras`, `rrhh` |
| **Finance** | `ledger` | `accounting`, `journal-entries`, `chart-of-accounts`, `dimensions`, `financial-reporting` | base |
| | `presupuestos` | `budgets` | base, `ledger` |
| | `consolidacion` | `consolidation` | base, `ledger` |
| | `intercompania` | `intercompany` | base, `ledger` |
| | `activos-fijos` | `fixed-assets` | base, `ledger`, `fiscal` |
| | `tesoreria` | `treasury`, `reconciliation` | base, `ledger` |
| **Localization** | `fiscal` | `einvoicing`, `compliance`, `taxes`, `localization` | base, `ledger` |
| **Sales** | `ventas` | `invoices`, `sales`, `customers`, `collections`, `pos`, `price-lists`, `customer-service` | base, `ledger`, `fiscal`, `tesoreria`, `inventario` |
| **Procurement** | `compras` | `procurement`, `suppliers`, `accounts-payable` | base, `ledger`, `fiscal`, `tesoreria`, `inventario`, `presupuestos` |
| **Inventory** | `inventario` | `inventory`, `supply-chain`, `units-of-measure` | base, `ledger` |
| | `produccion` | `manufacturing` | base, `ledger`, `inventario` |
| **People** | `rrhh` | `hcm`, `payroll` | base, `ledger`, `fiscal`, `tesoreria` |
| **Projects** | `proyectos` | `projects` | base, `ledger`, `ventas`, `rrhh` |
| **Analytics** | `lectura` | `reports`, `analytical-reporting`, `bi`, `dashboard`, `overview`, `datasheets`, `relationship-map` | base |
| **Intelligence** | `inteligencia` | `ai` | base, `inventario` |

**La tabla es la configuración.** La puerta falla si las dos difieren, si una carpeta no está en ella o si una
entrada nombra una carpeta que no existe.

**Lo que está en transición** ([guía 16 §4.0](16-guia-de-modularizacion-y-buenas-practicas.md)):

- `saas` se disuelve en `entitlements` y `usage`, del mismo contexto ([ADR-0031](adr/0031-division-del-dominio-de-monetizacion.md)).
- `localization` y `audit` se dividen. Hasta entonces están en el contexto de su parte principal.
- `core` y `workflows` desaparecen. Están en el contexto de quien los absorbe.
- `retail` nace como contexto propio en la fase 3, con el POS como primera carpeta. Hoy `pos` es de `ventas`.

**El módulo de producto es otra pregunta.** Qué producto ejecuta el código de una carpeta lo dice
`PRODUCT_MODULE_OF_FOLDER`, en el mismo archivo. Es lo que declara cada controlador con `@InModule` y lo que
nombran las definiciones de producto ([15](15-productos-verticales.md)). No interviene en la frontera.

People, Projects y Analytics no figuran en la línea base como dominios con nombre, pero existen y se
gobiernan igual.

Cada producto vertical sigue la misma regla ([15 §3](15-productos-verticales.md)):

- su dominio es un contexto y un módulo de producto propios (`retail`, `food`, `health`…), arriba del grafo;
- depende de los contextos compartidos que necesita, y ninguno de ellos depende de él;
- lo que comparte con otros verticales (lotes, agenda, órdenes de trabajo) lo construye el módulo
  dueño que registra `SHARED_CAPABILITIES`, nunca el vertical.

## 2. Qué tiene cada módulo

| Elemento | Regla | Dónde |
|---|---|---|
| Lógica de negocio | Dentro del módulo, en servicios de dominio; los controladores solo traducen HTTP | `<carpeta>/*.service.ts` |
| Entidades y reglas de integridad | Del módulo; las restricciones que la base puede garantizar (únicos, CHECK, claves foráneas, disparadores de inmutabilidad) se declaran en la base | `<carpeta>/entities`, migraciones |
| Interfaz pública | De cada carpeta: su `index.ts`, su `.module.ts`, `contracts/`, `ports/` y `events/`. Solo para el código de prueba, los dobles de `*.testing.ts` o `testing/` | `PUBLIC_SURFACE` y `TESTING_SURFACE` en la configuración de la puerta ([ADR-0044 §1](adr/0044-medicion-del-verificador-de-fronteras.md)) |
| Piezas de construcción | `common`, `shared`, `contracts`, `security`, `i18n` y `config` se importan por ruta: no tienen dueño de negocio | `BUILDING_BLOCKS` |
| Contratos de entrada y salida | DTO propios (nunca la entidad como respuesta universal) y contratos en `contracts/` cuando otro módulo los consume | `dto/`, `contracts/` |
| Propiedad de datos | Lee y escribe solo en sus tablas; lo de otro lo pide por su contrato | La tabla que declara su `@Entity`, con el nombre escrito, o `TABLES_WITHOUT_ENTITY`. `verify:table-owners` comprueba que cada tabla tiene una sola dueña ([02 §9](02-tenencia-y-datos.md)) |
| Pruebas | Unitarias e integración contra PostgreSQL del propio módulo; verificador vivo si toca dinero, impuestos o aislamiento. Producción no importa nunca su apoyo ([ADR-0046](adr/0046-el-apoyo-de-pruebas-es-codigo-de-prueba.md)) | `*.spec.ts`; su apoyo, en `*.testing.ts` o `testing/`; `tools/verify/` |
| Eventos de dominio | Los que publica, con nombre y carga mínima en `contracts/business-events` | ADR-0009 |

## 3. Dependencias permitidas

El grafo es acíclico y describe el destino, no el código de hoy. La puerta falla si la configuración
declara un ciclo:

```mermaid
flowchart BT
  controlPlane["control-plane"] --> plataforma
  monetizacion --> controlPlane
  identidad --> monetizacion
  colaboracion --> identidad
  extensiones --> colaboracion
  lectura --> colaboracion
  ledger --> colaboracion
  fiscal --> ledger
  tesoreria --> ledger
  inventario --> ledger
  presupuestos --> ledger
  consolidacion --> ledger
  intercompania --> ledger
  activosFijos["activos-fijos"] --> fiscal
  produccion --> inventario
  inteligencia --> inventario
  ventas --> fiscal
  ventas --> tesoreria
  ventas --> inventario
  compras --> fiscal
  compras --> tesoreria
  compras --> inventario
  compras --> presupuestos
  rrhh --> fiscal
  rrhh --> tesoreria
  proyectos --> ventas
  proyectos --> rrhh
  integracion["integracion-de-datos"] --> ventas
  integracion --> compras
  integracion --> rrhh
```

El dibujo omite las flechas que ya se alcanzan por otra. Los permisos no son transitivos: la lista completa es
la de §1. Por ejemplo, solo `monetizacion` puede depender de `control-plane`.

**`ledger` no depende de ningún contexto operativo.** Los operativos contabilizan por su puerto síncrono, dentro
de la misma unidad de trabajo: el documento y su asiento se confirman juntos o no se confirma ninguno
([guía 16 §4.2](16-guia-de-modularizacion-y-buenas-practicas.md), [ADR-0033](adr/0033-outbox-inbox-y-unidad-de-trabajo.md)).
Contabilidad implementa esos contratos y los registra al arrancar (`LedgerPostingRegistry`,
`PeriodGateRegistry`, `CloseReadinessRegistry`), igual que presupuestos el suyo (`BudgetControlRegistry`).
Ninguno de los dos conoce a quien los usa.

### Las capas de la plataforma

La plataforma es el contexto del que dependen todos, así que un ciclo entre sus carpetas los ata a todos, y las
reglas de contexto no lo ven. Por eso tiene su propio grafo, `PLATFORM_DEPENDENCIES`
([ADR-0045 §2](adr/0045-ciclos-sql-ajeno-capas-y-tamano.md)). Abajo van las piezas de construcción (§2), cada una
sobre las anteriores, y encima los módulos:

| Carpeta | De qué carpetas de la plataforma puede depender |
|---|---|
| `config`, `i18n` | De ninguna |
| `common` | `config`, `i18n` |
| `contracts` | `i18n`, `common` |
| `markets` | `config`, `i18n`, `common` |
| `security` | `config`, `i18n`, `common`, `contracts` |
| `shared` | `config`, `i18n`, `common`, `contracts`, `security` |
| `cache`, `geo`, `health`, `mail`, `metrics`, `search`, `storage` | Las piezas |
| `currencies`, `database` | Las piezas y `markets` |
| `audit` | Las piezas y `storage` |
| `queues`, `websockets` | Las piezas y `cache` |
| `core` | `common`, hasta que desaparezca |

Un contrato no conoce a quien lo implementa: por eso `contracts` va debajo de `security` y de `shared`. Y
`currencies` es un módulo, con su API y sus tareas programadas: lo que baja a `common` es el catálogo de monedas
que hoy le pide `common/money.ts`.

## 4. Prohibiciones y su control

| Prohibición | Control |
|---|---|
| Modificar las tablas internas de otro módulo, o leerlas | `foreign-entity-registration` (registrar en `forFeature` una entidad ajena), `cross-module-transaction` (entregar la transacción a código de otro contexto, sea un servicio o una función) y `foreign-table-sql` (nombrar la tabla de otra carpeta en una consulta, [ADR-0045 §3](adr/0045-ciclos-sql-ajeno-capas-y-tamano.md)) |
| Dependencias circulares | Entre contextos, `module-cycle`. Entre carpetas, `folder-cycle`: todo par A ↔ B y, dentro de un contexto, también los ciclos de tres o más ([ADR-0045 §1](adr/0045-ciclos-sql-ajeno-capas-y-tamano.md)). Y `forward-ref`, el ciclo que un módulo de Nest ya reconoce |
| Depender de una capa superior de la plataforma | `platform-layer` (§3) |
| Importar lógica interna de otro dominio | `private-import` (importar fuera de la superficie pública) y `forbidden-dependency` (arista no permitida). Entre carpetas del mismo contexto, `folder-private-import` y `folder-forbidden-dependency` |
| Compartir una entidad de dominio como DTO universal | `verify:body-dto` cubre las entradas. **Falta**: regla de salida que detecte controladores que devuelven entidades de otro módulo (fase 1) |
| Depender de implementaciones concretas de infraestructura | Puertos en `contracts/` y `ports/`; el contrato `ExchangeRates` es el ejemplo más reciente. Desde fuera de la plataforma, un adaptador (`storage`, `mail`, `search`…) se usa por lo que publica. **Falta**: regla que prohíba importar SDK de proveedores fuera de los adaptadores (fase 1) |

**Una transacción que abarca dos contextos no se pasa por parámetro.** La lleva la unidad de trabajo: un contrato
que debe ejecutarse en la transacción del llamador lo dice en su documentación y lo comprueba con
`UnitOfWork.assertActive` (ADR-0033 §1.5). Hasta que esa pieza exista, los contratos de `contracts/` que
reciben un `EntityManager` son deuda con nombre, no el modelo a seguir.

## 5. Estado medido y metas

La línea base está en `tools/verify/module-boundaries.baseline.json`, y cada una de sus claves solo baja.

**Desde el 2026-12-22 mide por contexto y lee con el compilador.** Subió de 1.245 a 1.881 sin que el código
cambiara, porque ahora ve deuda que ya existía ([ADR-0044](adr/0044-medicion-del-verificador-de-fronteras.md)):

- la que hay entre carpetas que compartían módulo de producto;
- la que entra en el interior de la plataforma;
- las entidades y las transacciones que el lector anterior no reconocía.

Qué fue de cada entrada está en `tools/verify/module-boundaries.rekeys/`.

**Las reglas nuevas del [ADR-0045](adr/0045-ciclos-sql-ajeno-capas-y-tamano.md) también cuentan deuda que ya
existía.** Con las dos primeras, `folder-cycle` y `platform-layer`, son 1.983. Con la tercera,
`foreign-table-sql`, 2.374: 391 accesos a la tabla de otra carpeta, 11 de ellos para escribirla.

**Las metas no cambian con la medida.** Ver más deuda no es un motivo para pedir menos. Ningún ciclo, sea de
contextos o de carpetas, pasa de la fase 1:

| Regla | 2026-12-22 | Fin de fase 1 | Fin de fase 3 |
|---|---|---|---|
| `module-cycle` | 11 | **0** | 0 |
| `forward-ref` | 29 | **0** | 0 |
| `cross-module-transaction` | 282 | ≤ 40 | 0 |
| `foreign-entity-registration` | 39 | **0** | 0 |
| `forbidden-dependency` | 206 (+105 en pruebas) | ≤ 60 | 0 |
| `private-import` | 718 (+451 en pruebas) | ≤ 200 | 0 en código de producción |
| `folder-private-import` y `folder-forbidden-dependency` | 28 (+12 en pruebas) | **0** en cada frente al terminarlo (ADR-0039 §4) | 0 |
| `folder-cycle` | 90 | **0** | 0 |
| `platform-layer` | 9 (+3 en pruebas) | **0** | 0 |
| `foreign-table-sql` | 391 (11 escriben) | ≤ 100, y ninguna escribe | 0 |
| **Total** | **2.374** | **≤ 400** | **0 en código de producción** |

**El tamaño de archivo se mide aparte,** con `npm run verify:file-size`: no es una dependencia y abarca todas las
aplicaciones y librerías ([ADR-0045 §4](adr/0045-ciclos-sql-ajeno-capas-y-tamano.md)). El 2026-12-22 pasan de 600
líneas 70 archivos de producción, 46 del backend y 22 del cliente web. Ninguno puede crecer ni se admite otro. La
meta es cero en cada frente al terminarlo, y cero en total al fin de la fase 3.

Los pares con más deuda, por donde empezar. El detalle por contexto y carpeta, con archivo y línea, lo da
`npm run verify:boundaries -- --report`:

| Regla | Pares principales |
|---|---|
| Transacción compartida | ventas → fiscal (43), ventas → identidad (36), compras → identidad (23), activos-fijos → ledger (19), activos-fijos → identidad (15), ventas → ledger (14) |
| Dependencia prohibida | fiscal → ventas (36), lectura → ledger (27), control-plane → monetizacion (26), plataforma → identidad (18), lectura → ventas (17), control-plane → identidad (16) |
| Import del interior | identidad → plataforma (50), ledger → identidad (38), fiscal → ventas (36), ledger → plataforma (33), ventas → identidad (31), ventas → fiscal (31) |
| Registro de entidad ajena | lectura → ventas (6), lectura → identidad (4), consolidacion → identidad (3), fiscal → identidad (3) |
| Tabla ajena | colaboracion → identidad (40), activos-fijos → ledger (23), lectura → ledger (21), compras → identidad (16), fiscal → ventas (15), ledger → identidad (14); entre carpetas del mismo contexto, ventas (22), ledger (19) e identidad (16) |
| Ciclos entre contextos | `identidad` con `plataforma`, `control-plane`, `monetizacion`, `ledger` y `fiscal`; `ledger` con `plataforma`, `fiscal` y `activos-fijos`; `fiscal` ↔ `ventas`; `control-plane` ↔ `monetizacion`; `colaboracion` ↔ `plataforma` |
| Ciclos entre carpetas | Dentro de `plataforma` (31), `identidad` (20) y `ledger` (11); 24 pares cruzan de contexto |
| Capas de la plataforma | `common` → `shared` (2), `security`, `currencies` y `markets`; `config` y `security` → `shared`; `contracts` y `shared` → `markets` |

Las metas pasan a ser parte de la puerta en la fase 1: además del trinquete, `verify:boundaries`
falla si una regla supera la meta de la fase vigente. Así la puerta deja de ser solo un trinquete y
pasa a ser una meta con fecha por agrupación, como pide el patrón SP-08 de la auditoría.

## 6. Preparación para extraer servicios

La extracción no será automática: separar datos, despliegues, observabilidad y fallos distribuidos
es trabajo. Esta arquitectura la hace una evolución controlada y no una reescritura, si cada
módulo cumple antes de extraerse:

1. Cero violaciones de frontera propias, en entrada y en salida.
2. Ninguna transacción compartida fuera de contratos, y los contratos que cruzan transacciones
   rediseñados como mensajes con compensación.
3. Eventos de integración versionados por el outbox, consumidores idempotentes.
4. Tablas en su propio esquema de PostgreSQL y ninguna lectura ajena que no pase por su contrato o
   por un modelo de lectura.
5. Trazas con el mismo identificador de correlación de punta a punta.

Candidatos naturales cuando la carga lo justifique (ADR nuevo con la medición): Identity (ya
orientado a un proveedor externo), Notifications, la transmisión fiscal (`einvoicing`, con su outbox
propio) y la analítica.
