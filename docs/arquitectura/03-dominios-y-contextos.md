# 03 · Dominios y contextos acotados

Decisiones: [ADR-0003](adr/0003-monolito-modular.md) y
[ADR-0008](adr/0008-ddd-hexagonal-y-propiedad-de-datos.md). Un monolito modular **de verdad**: cada
módulo es dueño de sus datos, expone una interfaz pública y depende solo de lo que se le permite.

## 1. Dominios, contextos y carpetas

La unidad que la puerta `verify:boundaries` comprueba es el **módulo** (contexto acotado o grupo de
ellos) de `tools/verify/module-boundaries.config.mjs`. Los dominios de la línea base los agrupan.
Toda carpeta nueva de `apps/backend/api/src/app/` entra en esta tabla y en `MODULE_OF_FOLDER`, o la
puerta falla.

| Dominio | Módulo de la puerta | Contextos y carpetas |
|---|---|---|
| **Platform** | `identidad` | Identity (`auth`, `users`, `roles`), Tenancy (`organizations` y `control-plane`, dueño del esquema `control_plane` y del alta de empresas en `control-plane/onboarding`, ADR-0036), Subscriptions y Licensing (`saas`, `payment`), `geo`, `legal` |
| | `configuracion` | Marketplace (`extensions`), Workflow (`workflow-engine`, el único motor de procesos, y `workflows`, las políticas de aprobación que corren sobre él: [ADR-0031](adr/0031-un-solo-motor-de-procesos.md)), `documents`, `notifications`, `push-notifications`, `data-transfer`, `inbound-mail`, `integrations` (claves de API y webhooks: [ADR-0017](adr/0017-api-publica-y-marketplace.md)), `projects` |
| **Finance** | `contabilidad` | Accounting (`accounting`, `journal-entries`, `chart-of-accounts`, `financial-reporting`, `dimensions`, `audit-adjustments` —ajustes propuestos por una auditoría—; la revaluación cambiaria en `accounting/services/currency-revaluation.service.ts`), Fixed Assets (`fixed-assets`), Group (`consolidation`, `intercompany`) |
| | `finanzas` | Treasury (`treasury`, `reconciliation`), Budgets (`budgets`), Payment terms (`payment-terms`, ADR-0035) |
| **Sales** | `ventas` | `invoices`, `sales`, `customers`, `collections`, `price-lists`, `customer-service`, `einvoicing` (motor de transmisión), `compliance` (conjuntos de datos de declaraciones) |
| **Retail** (vertical) | `ventas` hoy; `retail` en la fase 3 | `pos` hoy; en la fase 3, cajas, sesiones de caja, promociones, perecederos y operación sin conexión |
| **Procurement** | `compras` | `procurement`, `accounts-payable`, `suppliers` |
| **Inventory** | `inventario` | `inventory`, `supply-chain`, `units-of-measure`, `manufacturing` (base de Factory) |
| **People** | `rrhh` | `payroll`, `hcm` |
| **Localization** | `plataforma` (`markets`), `configuracion` (`localization`, `taxes`) | Paquetes de país `markets/<cc>`, catálogo de impuestos, provisión por mercado |
| **Analytics** | `reportes` | `reports`, `analytical-reporting`, `bi`, `dashboard`, `overview`, `datasheets`, `my-work`, `relationship-map` |
| **Intelligence** | `inteligencia` | `ai` |
| **Infrastructure y adapters** | `plataforma` | `common`, `shared`, `contracts`, `core`, `config`, `database`, `cache`, `queues`, `websockets`, `mail`, `search`, `health`, `metrics`, `storage`, `security`, `i18n`, `currencies` (datos de referencia), `audit` (la bitácora que escribe todo módulo) |

People y Analytics no figuran en la línea base como dominios con nombre, pero existen y se
gobiernan igual. Retail nace como módulo propio en la fase 3, con el POS como primer contexto: hoy
`pos` vive en `ventas`.

Cada producto vertical sigue la misma regla ([15 §3](15-productos-verticales.md)):

- su dominio es un módulo propio (`retail`, `food`, `health`…), arriba del grafo;
- depende de los módulos compartidos que su definición nombra, y ninguno de ellos depende de él;
- lo que comparte con otros verticales (lotes, agenda, órdenes de trabajo) lo construye el módulo
  dueño que registra `SHARED_CAPABILITIES`, nunca el vertical.

## 2. Qué tiene cada módulo

| Elemento | Regla | Dónde |
|---|---|---|
| Lógica de negocio | Dentro del módulo, en servicios de dominio; los controladores solo traducen HTTP | `<carpeta>/*.service.ts` |
| Entidades y reglas de integridad | Del módulo; las restricciones que la base puede garantizar (únicos, CHECK, claves foráneas, disparadores de inmutabilidad) se declaran en la base | `<carpeta>/entities`, migraciones |
| Interfaz pública | El archivo `.module.ts`, `contracts/`, `ports/` y `events/` del módulo | `PUBLIC_SURFACE` en la configuración de la puerta |
| Contratos de entrada y salida | DTO propios (nunca la entidad como respuesta universal) y contratos en `contracts/` cuando otro módulo los consume | `dto/`, `contracts/` |
| Propiedad de datos | Escribe solo en sus tablas | Registro de propiedad (fase 1) |
| Pruebas | Unitarias e integración contra PostgreSQL del propio módulo; verificador vivo si toca dinero, impuestos o aislamiento | `*.spec.ts`, `tools/verify/` |
| Eventos de dominio | Los que publica, con nombre y carga mínima en `contracts/business-events` | ADR-0009 |

## 3. Dependencias permitidas

El grafo es acíclico y describe el destino, no el código de hoy:

```mermaid
flowchart BT
  plataforma
  identidad --> plataforma
  configuracion --> identidad
  configuracion --> plataforma
  contabilidad --> configuracion
  finanzas --> contabilidad
  inventario --> configuracion
  ventas --> inventario
  ventas --> finanzas
  compras --> inventario
  compras --> finanzas
  rrhh --> configuracion
  reportes --> configuracion
  inteligencia --> inventario
```

(Las flechas transitivas hacia `plataforma` e `identidad` se omiten.) **Ningún módulo operativo
depende de `contabilidad`**: publica un hecho o llama a un contrato que Contabilidad implementa y
registra al arrancar (`LedgerPostingRegistry`, `PeriodGateRegistry`, `CloseReadinessRegistry`,
`BudgetControlRegistry`). Así cualquier módulo operativo se puede extraer sin llevarse el libro mayor.

## 4. Prohibiciones y su control

| Prohibición | Control |
|---|---|
| Modificar las tablas internas de otro módulo | `foreign-entity-registration` (registrar en `forFeature` una entidad ajena); `cross-module-transaction` (pasar el `EntityManager` a un servicio ajeno).; `foreign-raw-write` (SQL crudo que escribe en una tabla ajena) |
| Dependencias circulares | `module-cycle` y `forward-ref` |
| Importar lógica interna de otro dominio | `private-import` (importar fuera de la superficie pública) y `forbidden-dependency` (arista no permitida) |
| Compartir una entidad de dominio como DTO universal | `verify:body-dto` cubre las entradas.; `foreign-entity-in-controller` cubre la salida: un controlador que devuelve o recibe una entidad de otro módulo |
| Depender de implementaciones concretas de infraestructura | Puertos en `contracts/` y `ports/`; el contrato `ExchangeRates` es el ejemplo más reciente.; `vendor-sdk-outside-adapter` prohíbe importar el SDK de un proveedor fuera de su adaptador declarado en `VENDOR_SDKS` |

La transacción **sí** puede cruzar un contrato declarado en `contracts/`: es la forma acotada y
legítima de, por ejemplo, comprobar el período contable dentro de la transacción de un ajuste de
inventario para que un cierre no se cuele entre ambos.

## 5. Estado medido y metas

La tabla se genera desde `module-boundaries.baseline.json` y las metas desde
`tools/verify/module-boundaries.goals.json`; `verify:boundaries` falla si no coinciden (ARQ-16).
`--update` la regenera al fijar un avance y `--write-doc` la reescribe sin tocar el baseline.

<!-- verify:boundaries:estado — generado por tools/verify/module-boundaries.mjs --write-doc; no editar a mano -->
Baseline de `verify:boundaries`: 702 violaciones en total, 442 en código de producción. Metas en `tools/verify/module-boundaries.goals.json`.

| Regla | Hoy (producción) | Fin de fase 1 — Fundación de la plataforma (exigible: sin fecha) | Fin de fase 3 — primer vertical (exigible: sin fecha) |
|---|---|---|---|
| `forbidden-dependency` | 79 (+82 en pruebas) | 60 | 0 |
| `module-cycle` | 0 | 0 | 0 |
| `private-import` | 266 (+175 en pruebas) | 200 | 0 |
| `foreign-entity-registration` | 28 | 0 | 0 |
| `cross-module-transaction` | 31 | 40 | 0 |
| `forward-ref` | 5 | 0 | 0 |
| `foreign-raw-write` | 10 (+3 en pruebas) | 0 | 0 |
| `foreign-entity-in-controller` | 23 | 0 | 0 |
| `vendor-sdk-outside-adapter` | 0 | 0 | 0 |
| `testing-helper-in-production` | 0 | — | — |
| **Total** | **442** | **400** | **0** |
<!-- /verify:boundaries:estado -->

La puerta tiene tres capas:

1. **Trinquete.** Ningún par `regla|origen|destino` puede subir respecto al baseline.
2. **Metas por fase.** Topes por regla, por total y por agrupación de origen, solo sobre código de
   producción. Cada fase tiene `enforceFrom`: hasta esa fecha —o mientras sea `null`— la puerta avisa
   cuánto falta; desde ella, bloquea. Fijar la fecha es decisión del responsable del producto
   (ADR-0026); hoy ninguna fase la tiene, así que las metas están en modo aviso.
3. **Coherencia.** Toda carpeta tiene dueño en `MODULE_OF_FOLDER`, toda clave de ese mapa es una
   carpeta que existe, y esta tabla dice lo que dice el baseline.

Los pares con más deuda, con archivo y línea, salen de `npm run verify:boundaries -- --report`. No se
copian aquí: una lista escrita a mano es la que ya se había desfasado (1.109 frente a 1.100).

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
