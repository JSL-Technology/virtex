# 16 · Guía de modularización y buenas prácticas

**Estado:** Borrador para revisión · 2026-12-16
**Base del análisis:** commit `c99e9b32` (2026-12-14)
**Relacionados:** [03](03-dominios-y-contextos.md), [04](04-integracion-interna.md), [05](05-seguridad-y-cumplimiento.md),
[09](09-calidad-y-confiabilidad.md), [12](12-hoja-de-ruta.md), [14](14-registro-de-riesgos.md) y los ADR
[0003](adr/0003-monolito-modular.md), [0005](adr/0005-modelo-de-tenencia.md), [0007](adr/0007-autorizacion.md),
[0008](adr/0008-ddd-hexagonal-y-propiedad-de-datos.md), [0009](adr/0009-integracion-interna-y-outbox.md),
[0010](adr/0010-inmutabilidad-financiera.md), [0011](adr/0011-infraestructura-celdas.md) y
[0016](adr/0016-confiabilidad-y-observabilidad.md).
**Anexo:** [16-A · Inventario completo de acoplamiento](16-anexo-inventario-completo.md), con la ficha de
cada carpeta, los 42 ciclos y las 1.095 excepciones de frontera con archivo, línea y frente que las resuelve.

## Cómo leer esta guía

Esta guía reúne en un solo lugar lo que hay que hacer para que el backend y el frontend de VIRTEX
tengan módulos con una sola responsabilidad, fronteras verificadas y un diseño robusto, escalable,
seguro y fácil de operar. Recoge:

- la evaluación de la *Propuesta de división del módulo saas* (15 de diciembre de 2026) y sus correcciones;
- el análisis de acoplamiento y cohesión de todo el backend y del frontend;
- los estándares transversales que cualquier cambio debe cumplir.

Está ordenada así:

1. **Principios** que deciden cualquier duda (§1).
2. **Diagnóstico** con cifras medidas (§2).
3. **Decisiones de arquitectura** que hay que registrar como ADR antes de mover código (§3).
4. **Frentes de trabajo**, uno por problema, cada uno con evidencia, destino, cómo hacerlo y criterio de salida (§4).
5. **Estándares transversales** que se aplican a todo (§5).
6. **Orden de ejecución**, definición de hecho, antipatrones, preguntas abiertas y criterios globales (§6 a §10).

**Alcance.** La guía cubre **todo el sistema**, no solo la monetización: las 77 carpetas del backend
(`apps/backend/api/src/app`) y las 34 features del frontend (`apps/core/client-web`). El módulo `saas` es
uno de los 26 frentes (§4.5); ocupa más espacio porque partía de una propuesta escrita que había que
corregir punto por punto. Para encontrar lo que afecta a una carpeta concreta:

1. busca la carpeta en el **mapa de destino** (§4.0), que dice a qué contexto va y qué frente la trata;
2. lee ese frente en §4;
3. consulta su ficha y sus violaciones exactas: las de ahora, en el inventario que escribe
   `npm run architecture:coupling-inventory` (§11); las del commit base, en el
   [anexo 16-A](16-anexo-inventario-completo.md).

Ninguna carpeta, ningún ciclo y ninguna excepción del verificador queda sin frente asignado: el anexo lo
demuestra fila por fila.

Cada afirmación sobre el código se comprobó en el commit base. Lo que no se pudo comprobar está marcado
como **verificar**. Las cifras cambian con cada commit: hay que volver a medirlas antes de empezar cada
frente (§11 explica cómo).

---

## 1. Principios rectores

Cuando dos opciones parezcan razonables, decide la que cumple más de estos principios, en este orden.

1. **Un solo dueño por dato** (ADR 0008). Cada tabla tiene un único módulo que la escribe. Los demás la
   leen por contrato o por su propia proyección, nunca registrando la entidad ajena.
2. **Una sola responsabilidad por módulo.** Un módulo responde a una sola pregunta de negocio. Si para
   describirlo hace falta "y", son dos módulos.
3. **Lo que debe ir junto, va junto.** Dos carpetas que se importan mutuamente son un solo contexto mal
   partido. Dividir por sustantivos técnicos (`accounts`, `entries`) en lugar de por contexto de negocio
   crea ciclos.
4. **Las dependencias forman un grafo sin ciclos (DAG).** Se depende de contratos (`contracts/`, `ports/`,
   `events/`), nunca del interior de otro módulo (`entities/`, `services/`, `repositories/`, `dto/`).
5. **La plataforma no conoce el dominio.** `common`, `shared`, `config`, `security`, `currencies` y similares
   no importan ningún módulo de negocio ni de identidad.
6. **Consistencia fuerte donde hay una invariante; eventual donde se tolera retraso.** Una factura y su
   asiento se confirman juntos. Un informe o una notificación pueden llegar después.
7. **Fallar cerrado por defecto.** Ante falta de información (sin plan, sin límite, sin instantánea, sin
   permiso), se deniega. Se puede degradar con la *última información conocida*, nunca con *ninguna*.
8. **Idempotencia y auditoría.** Toda operación que se puede repetir (webhooks, eventos, reintentos HTTP,
   consumo de cuota) se cuenta una sola vez. Todo cambio contractual o financiero deja rastro inmutable,
   con autor, motivo, valor anterior y valor nuevo (ADR 0010).
9. **No construir sobre infraestructura que no existe.** Primero la pieza de la que se depende (outbox,
   inbox, celdas), después lo que la usa. Es orden, no recorte.
10. **Los contratos se diseñan para el destino final desde el primer día.** La implementación puede ser
    provisional; la forma del contrato no. Así cambiar la implementación no toca a ningún llamador. Esto
    distingue una arquitectura evolutiva de un parche.
11. **Partir del código real.** Ningún plan se aprueba sobre un listado de archivos: se lee el código, sus
    llamadores y sus pruebas.
12. **Ninguna fase mezcla mover archivos con cambiar comportamiento.** Si cambia el comportamiento, se
    declara, se prueba y se publica por separado.
13. **Lo que no se verifica en CI no existe.** Toda regla de esta guía termina en un verificador o en una
    prueba.

### Vocabulario obligatorio

Estos términos significan siempre lo mismo en el código, la API y la documentación.

| Término | Significado |
| --- | --- |
| Plan | Oferta comercial con nombre, **por producto** (`saas_plans.product_code`). |
| Versión de plan | Combinación inmutable de features, límites y precios de un plan. |
| Feature | Capacidad que se habilita o no (`FeatureKey`). |
| Límite | Cantidad máxima de un recurso (`ResourceKey`) por ventana. |
| Suscripción | Contrato de una **organización** para un **producto**, con un plan, estado y vigencia. |
| Habilitación | Una **entidad legal** (empresa) que trabaja bajo una suscripción (`product_enablements`). |
| Override | Excepción contractual por organización, con caducidad, motivo y autor. |
| Entitlement | Lo que la organización **tiene derecho** a usar según su contrato. |
| Feature flag | Interruptor de **despliegue**. No es un entitlement. |
| Cuota | Límite contratado por periodo (usage). No es un rate limit. |
| Rate limit | Protección de la plataforma por segundo (`shared/rate-limit`). No es una cuota. |
| Telemetría | Medición operativa (tiempo, memoria, red). No es consumo facturable. |
| Consumo facturable | Uso que cuenta contra una cuota o que se cobra. Idempotente y conciliado. |
| Decisión | Resultado de una comprobación de acceso: permitido o no, con motivo y versión. |

---

## 2. Diagnóstico actual

### 2.1 Cifras del backend (`apps/backend/api/src/app`)

Son las del commit base de la guía, medidas por módulo de producto. Desde el 2026-12-22 el verificador mide
por contexto y ve más deuda con el mismo código (ADR-0044): las cifras vigentes están en
[03 §5](03-dominios-y-contextos.md) y en el inventario de acoplamiento (§11).

| Indicador | Valor | Fuente |
| --- | --- | --- |
| Violaciones de frontera aceptadas en la línea base | **1.095** | `tools/verify/module-boundaries.baseline.json` |
| · Imports del interior de otro módulo | 428 (+232 en pruebas) | regla `private-import` |
| · Dependencias prohibidas por el grafo destino | 199 (+91 en pruebas) | regla `forbidden-dependency` |
| · Transacciones compartidas (`EntityManager` a otro módulo) | 96 | regla `cross-module-transaction` |
| · `forwardRef` en `@Module` | 29 | regla `forward-ref` |
| · Entidades de otro dueño registradas | 15 | regla `foreign-entity-registration` |
| · Ciclos entre grupos de módulos | 5 | regla `module-cycle` |
| Ciclos de dos sentidos entre **carpetas** | **42** | análisis de imports (sin pruebas ni migraciones) |
| Archivos de más de 1.000 líneas | 15 | ídem |
| Archivos que importan la entidad `Organization` | 108 | ídem |
| Archivos que importan la entidad `User` | 82 | ídem |

Pares de grupos con más excepciones (producción y pruebas; el detalle de todos los pares está en la
sección C del anexo):

| Origen → destino | Excepciones | Frentes |
| --- | --- | --- |
| ventas → contabilidad | 125 | §4.2, §4.7 |
| contabilidad → identidad | 86 | §4.3, §4.4 |
| ventas → identidad | 81 | §4.3, §4.4, §4.19 |
| finanzas → contabilidad | 80 | §4.2, §4.7, §4.12 |
| compras → contabilidad | 75 | §4.2, §4.7, §4.20 |
| identidad → configuración | 72 | §4.3, §4.4, §4.18 |
| configuración → contabilidad | 65 | §4.7, §4.8, §4.18 |
| reportes → contabilidad | 58 | §4.13 |
| contabilidad → configuración | 54 | §4.9, §4.18 |
| reportes → ventas | 46 | §4.13 |
| inventario → contabilidad | 44 | §4.2, §4.17 |

Ciclos entre grupos: `contabilidad ↔ identidad`, `configuración ↔ contabilidad`,
`configuración ↔ identidad`, `identidad ↔ plataforma` y `configuración ↔ ventas`.

Ciclos entre carpetas con más tráfico (imports en cada sentido). Los 42, cada uno con el frente que lo
resuelve, están en la sección B del anexo:

| Par | → | ← |
| --- | --- | --- |
| `auth ↔ users` | 58 | 16 |
| `accounting ↔ journal-entries` | 28 | 16 |
| `auth ↔ organizations` | 22 | 18 |
| `auth ↔ i18n` | 33 | 1 |
| `einvoicing ↔ invoices` | 19 | 15 |
| `organizations ↔ shared` | 23 | 4 |
| `accounting ↔ chart-of-accounts` | 20 | 2 |
| `audit ↔ auth` | 2 | 19 |
| `chart-of-accounts ↔ journal-entries` | 9 | 11 |
| `accounting ↔ organizations` | 18 | 1 |
| `auth ↔ saas` | 16 | 2 |
| `organizations ↔ users` | 5 | 13 |
| `einvoicing ↔ pos` | 3 | 13 |
| `common ↔ currencies` | 1 | 14 |
| `inventory ↔ supply-chain` | 12 | 2 |
| `auth ↔ roles` | 5 | 8 |
| `security ↔ shared` | 1 | 11 |
| `control-plane ↔ saas` | 8 | 3 |

Archivos más grandes:

| Archivo | Líneas |
| --- | --- |
| `invoices/invoices.service.ts` | 2.938 |
| `accounts-payable/accounts-payable.service.ts` | 2.231 |
| `reconciliation/reconciliation.service.ts` | 2.021 |
| `journal-entries/journal-entries.service.ts` | 1.692 |
| `fixed-assets/fixed-asset-events.service.ts` | 1.553 |
| `einvoicing/services/fiscal-submission.service.ts` | 1.372 |
| `consolidation/consolidation.service.ts` | 1.245 |
| `users/users.service.ts` | 1.245 |
| `fixed-assets/capitalization.service.ts` | 1.162 |
| `einvoicing/regimes/do/dgii.adapter.ts` | 1.078 |
| `chart-of-accounts/chart-of-accounts.service.ts` | 1.064 |
| `einvoicing/regimes/do/ecf-xml-builder.service.ts` | 1.055 |
| `auth/services/registration.service.ts` | 1.042 |
| `payment/adapters/stripe-payment.adapter.ts` | 1.030 |
| `financial-reporting/financial-reporting.service.ts` | 1.004 |
| `saas/saas.service.ts` | 799 |

### 2.2 Cifras del frontend (`apps/core/client-web/src/app/features`)

- Solo 3 ciclos entre features: `ai ↔ settings`, `accounting ↔ settings` y `dashboard ↔ overview`.
- `settings` es la feature con más dependencias salientes.
- Páginas demasiado grandes: `workflow/designer/workflow-designer.page.ts` (1.396 líneas),
  `invoices/new/new.page.ts` (1.190), `invoices/detail/detail.page.ts` (1.184),
  `accounts-payable/form/form.page.ts` (993) y `accounting/data/fixed-assets.service.ts` (866).

### 2.3 Lo que ya está bien y hay que conservar

- Hay verificadores en CI (`tools/verify/module-boundaries.mjs`, `subscription-writes.mjs`,
  `tenant-scope-guard.mjs`, `step-up-coverage.mjs`), y la línea base de excepciones solo puede bajar.
- Existen `contracts/`, puertos, registros (`shared/inbox`, `shared/lifecycle`, `WorkflowActionRegistry`,
  `contracts/data-transfer`, `contracts/inbound-mail`) y el contrato `organizations/contracts/tenant-owned`,
  que usan 104 archivos.
- RLS forzada por tenant (`ForceTenantRowLevelSecurity`) y verificación de aislamiento.
- El consumo de cuota ya es atómico y no aborta la transacción del llamador
  (`saas/repositories/usage-metric.repository.ts`, corrección del incidente FAC-INV-01).
- La cuota falla **cerrado** sin plan o sin límite definido (`saas.service.ts`, `enforceLimit`).
- Las ventanas mensuales ya se anclan al día de facturación, en UTC (`saas/quota-window.ts`).
- `EntitlementsPort` ya existe (`saas/contracts/entitlements.contract.ts`) y
  `auth/plan-features.interceptor.ts` ya lo usa.
- La suscripción ya vive en `control_plane.subscriptions` con un solo escritor (`SubscriptionsService`),
  y el estado de facturación se registra sobre ella (`payment/billing-state.service.ts`).
- Idempotencia HTTP (`idempotency_records`) y outbox fiscal (`fiscal_submissions`).

---

## 3. Decisiones de arquitectura que hay que registrar primero

Las decisiones siguientes cambian la dirección de muchos frentes y se registran **antes** de mover código.
Cada ADR sigue la estructura habitual: estado, decide, relacionados, contexto, decisión, consecuencias,
estado en el código y cómo se verifica.

| ADR | Decisión | Por qué primero |
| --- | --- | --- |
| [0031](adr/0031-division-del-dominio-de-monetizacion.md) | División del dominio de monetización (§4.5). **Aceptado el 2026-12-18.** | Desbloquea `saas`, `auth`, `payment` y `organizations`. |
| 0032 | Contabilización por puerto síncrono con unidad de trabajo (§4.2) | Decide el destino de 96 transacciones compartidas y 199 dependencias prohibidas. |
| [0033](adr/0033-outbox-inbox-y-unidad-de-trabajo.md) | Unidad de trabajo implícita, outbox transaccional e inbox (§4.1). **Aceptado el 2026-12-18.** | Es requisito de todo lo que integra por eventos, y del contrato de cuota sin `manager`. |
| 0034 | Configuración por módulo (fin de `OrganizationSettings` monolítica) (§4.3) | Rompe dos ciclos entre grupos. |
| 0035 | Contexto Ledger (§4.7) | Cierra los ciclos internos de contabilidad. |
| 0036 | Contexto Fiscal (§4.8) | Saca lo fiscal de ventas, configuración, plataforma e identidad. |
| 0037 | Modelo de lectura propio para informes (CQRS) (§4.13) | Elimina las lecturas de tablas ajenas. |
| 0038 | Motores únicos: aprobaciones, numeración y notificaciones (§4.9 a §4.11) | Elimina fuentes de verdad duplicadas. |
| [0039](adr/0039-reglas-de-frontera-revisadas.md) | Contextos y reglas de frontera revisados (§4.15). **Aceptado el 2026-12-18.** | El verificador debe medir lo correcto. |
| 0040 | Contextos de Inventario y Producción (§4.17) | Rompe el ciclo de entidades `inventory ↔ supply-chain`. |
| 0041 | Rastro de auditoría como puerto de plataforma; ajustes de auditoría en Ledger (§4.18) | `audit` tiene ciclos con cinco carpetas. |
| 0042 | Código por país solo en `markets` (§4.24) | Cierra la segunda ubicación del código por país. |
| 0043 | Identidades externas (portal de clientes) (§4.19) | Separa un tipo de principal con riesgos propios. |
| [0044](adr/0044-medicion-del-verificador-de-fronteras.md) | Medición del verificador de fronteras: superficie pública por carpeta, lectura con el compilador y reclaveado (§4.15). **Aceptado el 2026-12-22.** | Sin ella, medir por contexto borraría deuda real de la línea base y dejaría otra sin ver. |
| [0045](adr/0045-ciclos-sql-ajeno-capas-y-tamano.md) | Ciclos entre carpetas, SQL sobre tablas ajenas, capas de la plataforma y tamaño de archivo (§4.6, §4.14, §4.15). **Aceptado el 2026-12-22.** | Sin ella, los ciclos largos y el acceso a tablas ajenas por su nombre no se ven. |
| [0046](adr/0046-el-apoyo-de-pruebas-es-codigo-de-prueba.md) | El apoyo de pruebas es código de prueba (§4.15). **Aceptado el 2026-12-22.** | Sin ella, el verificador cuenta como deuda del producto lo que no se despliega. |

La numeración es orientativa; se asigna al crear cada ADR. Los ADR 0031 a 0046 forman un solo programa. También hay que actualizar
`03-dominios-y-contextos.md`, `04-integracion-interna.md` y `12-hoja-de-ruta.md`.

---

## 4. Frentes de trabajo

Cada frente tiene: **problema**, **evidencia**, **destino**, **cómo hacerlo** y **criterio de salida**.

### 4.0 Mapa de destino: las 77 carpetas

Cada carpeta del backend, el contexto al que pertenece al final y el frente que la trata. Las cifras de
cada carpeta (tamaño, dependencias, ciclos, internos ajenos que importa) están en la sección A del anexo.

| Carpeta | Grupo actual | Contexto destino | Qué cambia | Frentes |
| --- | --- | --- | --- | --- |
| `auth` | identidad | Identidad | Solo autenticación; el registro comercial sale a onboarding. | §4.4 |
| `users` | identidad | Identidad | Expone `UserDirectory`; nadie importa la entidad `User`. | §4.4 |
| `roles` | identidad | Identidad | Roles y permisos; rompe ciclos con `auth`, `users` y `organizations`. | §4.4 |
| `organizations` | identidad | Identidad | Perfil y estructura de grupo; pierde `OrganizationSettings` monolítica, `Plan` y `FiscalRegion`; el historial de suscripción sale. | §4.3, §4.4 |
| `control-plane` | identidad | Control-plane | Catálogo, suscripciones, colocación y onboarding nuevo. | §4.4, §4.5 |
| `saas` | identidad | Monetización en celda | Se disuelve: nacen las carpetas de primer nivel `entitlements/` y `usage/`; la carpeta `saas` desaparece. | §4.5 |
| `payment` | identidad | Control-plane › billing | Se renombra a `billing`; solo hechos de pago de la suscripción de VIRTEX. | §4.5 |
| `legal` | identidad | Control-plane › crecimiento | Es una lista de espera de mercados (`market-waitlist`), no algo legal: se renombra y se mueve. | §4.25 |
| `geo` | identidad | Plataforma (datos de referencia) | Consulta geográfica sin dominio. | §4.25 |
| `accounting` | contabilidad | Ledger | Periodos, ejercicios, cierres y libros dentro de un solo contexto. | §4.7 |
| `journal-entries` | contabilidad | Ledger | Diarios y asientos; publica el puerto de contabilización. | §4.2, §4.7 |
| `chart-of-accounts` | contabilidad | Ledger | Plan de cuentas; el aprovisionamiento por país lo pide Fiscal por contrato. | §4.7, §4.8 |
| `dimensions` | contabilidad | Ledger | Dimensiones analíticas. | §4.7 |
| `financial-reporting` | contabilidad | Ledger | Estados financieros legales. | §4.7, §4.13 |
| `consolidation` | contabilidad | Vecino de Ledger | Deja de registrar `OrganizationSettings` y `OrganizationSubsidiary`. | §4.3, §4.7 |
| `intercompany` | contabilidad | Vecino de Ledger | Usa el puerto de contabilización. | §4.2, §4.7 |
| `fixed-assets` | contabilidad | Vecino de Ledger | Usa el puerto; parte de sus seis archivos de más de 600 líneas. | §4.2, §4.7, §4.14 |
| `budgets` | finanzas | Finanzas › presupuestos | Lee saldos por contrato; deja de registrar `JournalEntryLine` y `Ledger`. | §4.7 |
| `treasury` | finanzas | Tesorería | Dueño único del movimiento de caja y banco. | §4.12 |
| `reconciliation` | finanzas | Tesorería | Concilia contra el movimiento y el mayor por contratos. | §4.12, §4.14 |
| `invoices` | ventas | Ventas | Casos de uso separados; depende de contratos fiscales, no de `einvoicing`. | §4.8, §4.14, §4.19 |
| `sales` | ventas | Ventas | Deja de importar internos de `customers`, `users` e `invoices`. | §4.19 |
| `customers` | ventas | Ventas › cuentas por cobrar | Los cobros mueven caja por el puerto de tesorería; rompe el ciclo con `invoices`. | §4.12, §4.19 |
| `collections` | ventas | Ventas › cobranza | Deja de importar 10 internos de `invoices`. | §4.19 |
| `pos` | ventas | Ventas › punto de venta | Depende de contratos fiscales, no del interior de `einvoicing`. | §4.8, §4.19 |
| `price-lists` | ventas | Ventas › precios | Sin cambios de fondo; usa contratos de producto. | §4.19 |
| `customer-service` | ventas | Ventas › servicio | Las cuentas del portal de clientes son identidad externa; los casos y la base de conocimiento se quedan. | §4.19 |
| `einvoicing` | ventas | Fiscal | Emisión electrónica, regímenes por país y contingencia. | §4.8, §4.24 |
| `compliance` | ventas | Fiscal | Declaraciones y reportes fiscales. | §4.8 |
| `procurement` | compras | Compras | Un solo motor de aprobaciones (hoy usa los dos). | §4.9, §4.20 |
| `suppliers` | compras | Compras | Maestro de proveedores. | §4.20 |
| `accounts-payable` | compras | Compras › cuentas por pagar | Casos de uso separados; pagos por el puerto de tesorería. | §4.12, §4.14, §4.20 |
| `inventory` | inventario | Inventario | Se resuelve el ciclo de entidades con `supply-chain`; contabiliza por el puerto. | §4.2, §4.17 |
| `supply-chain` | inventario | Inventario › almacenes | Almacenes, ubicaciones y existencias, con dirección única respecto a productos. | §4.17 |
| `units-of-measure` | inventario | Inventario | Sin cambios de fondo. | §4.17 |
| `manufacturing` | inventario | Producción | Contexto propio que consume productos y existencias por contrato. | §4.17 |
| `hcm` | rrhh | RR. HH. | Expone contratos de empleado; deja de importar internos de `localization`. | §4.21 |
| `payroll` | rrhh | RR. HH. › nómina | Usa contratos de `hcm` y el puerto de contabilización. | §4.2, §4.21 |
| `reports` | reportes | Lectura | Lee del modelo de lectura o de vistas publicadas. | §4.13 |
| `analytical-reporting` | reportes | Lectura | Se fusiona con `bi`. | §4.13 |
| `bi` | reportes | Lectura | Se fusiona con `analytical-reporting`. | §4.13 |
| `dashboard` | reportes | Lectura | Se fusiona con `overview`. | §4.13 |
| `overview` | reportes | Lectura | Se fusiona con `dashboard`; deja de registrar `VendorBill`, `AuditLog` y `AccountingPeriod`. | §4.13 |
| `datasheets` | reportes | Lectura | Deja de registrar entidades de cinco dueños y de usar 4 `forwardRef`. | §4.13 |
| `relationship-map` | reportes | Lectura | Consume un contrato de vínculos entre documentos en lugar del `DataSource` global. | §4.13 |
| `my-work` | reportes | Colaboración | Bandeja de trabajo; lee una sola fuente de aprobaciones. | §4.9 |
| `ai` | inteligencia | Inteligencia | Usa solo contratos; las features de IA son de clase `costly`. | §4.22 |
| `localization` | configuracion | Fiscal y plataforma | Lo fiscal va a Fiscal; el formato regional y el idioma, a plataforma. | §4.8 |
| `taxes` | configuracion | Fiscal | Impuestos. | §4.8 |
| `extensions` | configuracion | Extensiones | Contexto propio; separa telemetría de consumo facturable. | §4.5, §4.25 |
| `workflows` | configuracion | Se elimina | Sus llamadores pasan a `workflow-engine`. | §4.9 |
| `workflow-engine` | configuracion | Colaboración | Motor único de aprobaciones y procesos. | §4.9 |
| `audit` | configuracion | Plataforma (rastro) y Ledger (ajustes) | El rastro de auditoría queda como puerto de plataforma; los ajustes propuestos por auditores van a Ledger. | §4.18 |
| `documents` | configuracion | Colaboración | Gestor documental; usa `storage` por contrato. | §4.25 |
| `notifications` | configuracion | Colaboración › notificaciones | Contexto único con adaptadores por canal. | §4.11 |
| `push-notifications` | configuracion | Colaboración › notificaciones | Pasa a ser un adaptador de canal. | §4.11 |
| `projects` | configuracion | Proyectos | Proyectos, tareas y partes de horas son negocio, no configuración. | §4.25 |
| `data-transfer` | configuracion | Integración de datos | Sin cambios de fondo; ya usa contratos. | §4.25 |
| `inbound-mail` | configuracion | Integración de datos | Sin cambios de fondo; ya usa contratos. | §4.25 |
| `common` | plataforma | Plataforma | Utilidades puras; rompe ciclos con `shared`, `currencies` y `markets`. | §4.6 |
| `shared` | plataforma | Plataforma | Sin dominio: `statements`, `document-sequences` y `fiscal-clock` salen. | §4.6, §4.10 |
| `contracts` | plataforma | Plataforma | Contratos de integración, sin implementación. | §4.6 |
| `core` | plataforma | Se elimina | Su único archivo (`models/general-ledger.model.ts`) es de Ledger. | §4.6, §4.7 |
| `security` | plataforma | Plataforma | Rompe el ciclo con `shared`. | §4.6 |
| `i18n` | plataforma | Plataforma | Deja de importar `auth/dto/user-response.dto`. | §4.6 |
| `config` | plataforma | Plataforma | Deja de importar `roles`; la validación del entorno se reparte por módulo. | §4.6, §4.23 |
| `currencies` | plataforma | Plataforma (datos de referencia) | Deja de importar `organizations` y `auth`. | §4.6 |
| `markets` | plataforma | Plataforma (datos de referencia por país) | Único lugar para el código por país, junto con los regímenes fiscales. | §4.24 |
| `cache` | plataforma | Plataforma | Sin cambios. | — |
| `queues` | plataforma | Plataforma | Un archivo de 27 líneas: se fusiona con `shared/jobs`. | §4.25 |
| `websockets` | plataforma | Plataforma | Sin cambios de fondo. | — |
| `mail` | plataforma | Plataforma (adaptador de correo) | Deja de importar `users`. | §4.11 |
| `search` | plataforma | Plataforma | Búsqueda global por contratos de cada dominio. | §4.25 |
| `health` | plataforma | Plataforma | Sin cambios. | — |
| `metrics` | plataforma | Plataforma | Sin cambios. | — |
| `storage` | plataforma | Plataforma | Sin cambios. | — |
| `database` | plataforma | Plataforma | Contiene las 272 migraciones de todos los dominios: hace falta propiedad por módulo. | §4.26 |

### 4.1 Fundamentos de integración: outbox, inbox y unidad de trabajo

**Problema.** El ADR 0009 decide un outbox transaccional con consumidores idempotentes, pero su propio
"estado en el código" dice que los eventos se emiten **después del commit, en proceso**: si el proceso cae
en medio, se pierden. El único outbox real es el fiscal (`fiscal_submissions`). Todo diseño basado en
eventos (proyección de entitlements, modelo de lectura, notificaciones fiables) depende de esto.

**Destino.**

- **Outbox transaccional:** el evento de integración se escribe en la misma transacción que el cambio.
  Un relay lo publica con entrega al menos una vez y orden por agregado.
- **Inbox:** cada consumidor registra los `eventId` procesados y descarta los repetidos.
- **Sobre común** de cada evento: `eventId`, `occurredAt`, `tenantId`, `aggregateId`, `aggregateVersion`,
  `schemaVersion`, `correlationId` y `causationId`.
- **Unidad de trabajo implícita:** el contexto transaccional se propaga con `AsyncLocalStorage` (o una
  librería equivalente), para que ningún módulo pase un `EntityManager` o un `QueryRunner` a otro.
- Puerto `MessageBus` con adaptadores: en proceso, con el estado de entrega en PostgreSQL, ahora; RabbitMQ
  en la entrega 1.6 (ADR 0022). BullMQ no es adaptador del bus: puede perder un trabajo ya confirmado y el
  outbox lo daría por entregado ([ADR-0033](adr/0033-outbox-inbox-y-unidad-de-trabajo.md) §4.3). No se
  adopta Kafka por anticipación.

**Cómo hacerlo.**

1. Tabla `outbox` (particionada por fecha) e índice por `published_at IS NULL`.
2. Relay con `SELECT … FOR UPDATE SKIP LOCKED` en lotes, reintentos con espera exponencial y una cola de
   mensajes fallidos visible en el panel de jobs.
3. Tabla `inbox` con restricción única `(consumer, event_id)`.
4. Registro de esquemas de eventos en `libs/shared/types`, validados en CI. Un cambio incompatible sube
   `schemaVersion` y la versión anterior convive durante dos versiones.
5. Servicio de unidad de trabajo y un decorador `@Transactional()` que los servicios usan en lugar de
   recibir `manager`.

Decidido en [ADR-0033](adr/0033-outbox-inbox-y-unidad-de-trabajo.md), con el diseño completo: unidad de
trabajo, sobre, registro de esquemas, tablas, relay, inbox, transportes, operación y la clasificación de
cada evento que hoy se emite en proceso.

**Criterio de salida.**

- La prueba que mata el proceso entre el commit y la publicación demuestra que el evento se entrega.
- La prueba de doble entrega demuestra que no hay doble efecto.
- La prueba de desorden demuestra que el estado final es el mismo.
- Métrica de retraso del outbox con alerta (p99 > 5 s).

### 4.2 Contabilización: puerto síncrono, no eventos

**Problema.** El grafo destino (`module-boundaries.config.mjs`) dice que los módulos operativos
"contabilizan por evento". El código contabiliza de forma síncrona en la transacción del llamador:
96 llamadas pasan `manager` a otro módulo.

| Origen → destino | Llamadas | Ejemplos |
| --- | --- | --- |
| ventas → contabilidad | 16 | `invoice-posting.service.ts`, `customer-payments.service.ts` |
| compras → contabilidad | 12 | `accounts-payable.service.ts`, `vendor-debit-notes.service.ts` |
| finanzas → contabilidad | 11 | `reconciliation.service.ts`, `treasury.service.ts` |
| compras → inventario | 9 | `goods-receipts.service.ts`, `purchase-orders.service.ts` |
| contabilidad → configuración | 8 | auditoría y aprobaciones en `period-closing` y `journal-entries` |
| RR. HH. → contabilidad | 8 | `payroll-accounting.service.ts` |

**Evaluación objetiva.** En un ERP fiscal, el documento y su asiento deben confirmarse juntos. Si el asiento
llega después por evento, puede existir una factura sin asiento. Eso rompe una invariante contable que
exige un auditor y que protege el ADR 0010. La regla equivocada es la del destino, no el código. Lo que sí
está mal es el **mecanismo**: pasar objetos del ORM entre módulos y depender de su interior.

**Destino.**

- Un **puerto de contabilización** propiedad de contabilidad, publicado en `contracts/ledger-posting`
  (ya existe): `post`, `reverse` y `describe`. Los operativos dependen del contrato, no del módulo.
- Contabilidad implementa el puerto y lo registra. La inversión de dependencia se mantiene: contabilidad no
  conoce ventas, compras ni nómina.
- La transacción se comparte por la **unidad de trabajo** (§4.1), no por parámetro.
- Lo que tolera retraso (informes, notificaciones, analítica) va por outbox.
- Lo mismo con inventario (`goods-receipts`) y con auditoría (`recordWithManager`): puerto síncrono dentro
  de la misma unidad de trabajo, porque la auditoría de un cierre debe ser atómica con el cierre.

**Criterio de salida.**

- ADR 0032 aceptado. El grafo (`CONTEXT_DEPENDENCIES`, ADR-0039) ya permite que un operativo dependa de lo
  que publica `ledger`: su contrato de contabilización.
- La regla `cross-module-transaction` llega a 0.
- Una prueba demuestra que, si el asiento falla, el documento no se confirma, y al revés.

### 4.3 Configuración por módulo: fin de `OrganizationSettings` monolítica

**Problema.** `organizations/entities/organization-settings.entity.ts` (519 líneas) guarda en una sola fila
parámetros de casi todos los dominios:

- unas 40 cuentas contables por defecto (inventario, ventas, IVA, nómina, depreciación, intercompañía,
  inflación, diferencias cambiarias, GRNI…);
- tolerancias de cuentas por pagar y de recepción de órdenes de compra;
- control presupuestario, recordatorios de cobranza, emisión fiscal, tipo de cambio y su antigüedad;
- correo del remitente, branding, formato regional y `requireMfa`.

La registran como propia `consolidation`, `einvoicing`, `sales` y `datasheets`. Es la causa principal de
los ciclos `identidad ↔ contabilidad` e `identidad ↔ configuración`.

**Destino.** Cada módulo es dueño de sus parámetros, con clave `organization_id`:

| Tabla nueva | Dueño | Contenido |
| --- | --- | --- |
| `accounting_settings` | Ledger | Cuentas por defecto, convención de depreciación, inflación, cierre, días de contabilización futura |
| `procurement_settings` | Compras | Tolerancias de precio y de recepción |
| `budget_settings` | Finanzas | Modo y tolerancia del control presupuestario |
| `collections_settings` | Ventas › Cobranza | Recordatorios automáticos y días |
| `fiscal_settings` | Fiscal | Modo de emisión, tipo de contribuyente, régimen |
| `fx_settings` | Plataforma (`currencies`) | Tipo de cambio, tolerancia, antigüedad máxima |
| `payroll_settings` | RR. HH. | Cuentas de nómina, si se decide que no son del mayor |
| `mail_settings` | Notificaciones | Remitente, responder a, copia |
| `organization_profile` | Identidad | Branding, formato regional, idioma de libros |
| `security_policy` | Identidad | `requireMfa` y futuras políticas |

**Cómo hacerlo.**

1. Crear un contrato de lectura por módulo (`AccountingSettingsPort`, etc.) implementado al principio sobre
   la tabla actual. Pasar los llamadores al contrato.
2. Expand/contract: crear la tabla nueva, escribir en las dos, copiar el histórico en lotes, leer de la
   nueva y conciliar.
3. Borrar la columna de la tabla antigua cuando ningún lector la use.
4. Las pantallas de configuración del frontend se reparten por feature, sin un único formulario gigante.

**Criterio de salida.**

- `OrganizationSettings` desaparece o se queda solo con el perfil de identidad.
- Ningún módulo registra una tabla de configuración ajena.
- Los ciclos `identidad ↔ contabilidad` e `identidad ↔ configuración` desaparecen.

### 4.4 Identidad: autenticación separada del onboarding comercial

**Problema.**

- `auth` tiene 41 dependientes y 20 dependencias, y depende de `payment`, `saas` y `control-plane`.
- `auth/services/registration.service.ts` (1.042 líneas) importa `Plan`, `plan-change`,
  `SubscriptionsService` y `ControlPlaneService`.
- `auth.module.ts` importa `PaymentModule` y `ControlPlaneModule`.
- `auth/listeners/registration-payment.listener.ts` reacciona a un pago.
- `auth/plan-features.interceptor.ts` lee `product-entitlements.reader`, `company-placement.reader` y
  `product-definitions` del control-plane directamente, además de `EntitlementsPort`.
- Seis controladores de `auth` importan `allow-inactive-subscription.decorator` de `saas`.
- Ciclos: `auth ↔ users`, `auth ↔ organizations`, `organizations ↔ users`, `auth ↔ roles`, `audit ↔ auth`,
  `auth ↔ saas` y `auth ↔ payment`, con `forwardRef` entre `AuthModule`, `UsersModule` y
  `OrganizationsModule`.
- Otros ciclos del mismo grupo, que el verificador no ve porque está dentro de `identidad`:
  `organizations ↔ roles`, `roles ↔ users`, `control-plane ↔ organizations`, `organizations ↔ saas`,
  `saas ↔ users` y `auth ↔ payment`. Más dos que cruzan a otros grupos: `audit ↔ auth` y `audit ↔ users`
  (§4.18), y `mail ↔ users` (§4.11).
- Internos ajenos que importa cada uno (anexo, sección A): `auth` importa 54 internos de `users`, 21 de
  `organizations` y 18 de `audit`; `users` importa 11 de `organizations`, 7 de `auth` y 6 de `roles`;
  `organizations` importa 6 de `auth` y 3 de `saas` y de `control-plane`.
- `auth` es la carpeta más grande del backend junto con `einvoicing` y `markets` (116 archivos y 16.261
  líneas): `auth.service.ts` (879), `session.service.ts` (969) y `registration.service.ts` (1.042).
- `Organization` la importan 108 archivos y `User` 82, en lugar de usar contratos.
- `organizations/entities/organization.entity.ts` importa `Plan` (saas), `FiscalRegion` (localization) y
  `Tenant` (control-plane).

**Destino.**

| Módulo | Responsabilidad única |
| --- | --- |
| `auth` | Autenticación: credenciales, sesiones, MFA, WebAuthn, SSO, step-up, tokens. Nada comercial. |
| `users` | Personas y su perfil. |
| `roles` | Roles y permisos (ADR 0007). |
| `organizations` | Organización y entidades legales, su perfil y su estructura de grupo. |
| `control-plane/onboarding` (nuevo) | El alta de un cliente: coordina identidad, suscripción, pago y aprovisionamiento como un proceso (saga) con pasos compensables. |

**Cómo hacerlo.**

1. Contratos públicos: `CurrentPrincipal` (ya existe `security/principal`), `UserDirectory`,
   `OrganizationDirectory` y `TenantOwned`. Los módulos dejan de importar las entidades `User` y
   `Organization`; las FK se declaran por columna (`organization_id`) sin relación TypeORM hacia la
   entidad ajena.
2. Sacar el registro comercial a `control-plane/onboarding`. `auth` solo expone "crear credencial" y
   "verificar identidad".
3. El decorador de suscripción inactiva pasa a ser de entitlements, y el guard se aplica de forma global
   con exenciones declaradas, no importado por cada controlador de `auth`.
4. `Organization` deja de conocer `Plan`. La relación vive en la suscripción.
5. Eliminar los `forwardRef` uno a uno; cada uno indica un ciclo que hay que romper con un contrato o con
   un evento.

**El alta pagada, mientras llega la saga.** El alta la terminan a la vez dos llamadas, el webhook de Stripe
y el navegador que vuelve del pago, y cualquiera puede repetirse. Al preparar la unidad de trabajo (§4.1)
aparecieron cinco defectos, todos anteriores, que se corrigieron el 2026-12-22 porque tocaban el dinero del
cliente:

1. La llamada que perdía la carrera cancelaba la suscripción de la cuenta que la otra acababa de crear.
2. Una entrega de Stripe procesada cuando la fila del alta ya se había purgado hacía lo mismo.
3. Un alta fallida, con su cobro ya cancelado, podía crear la cuenta en una llamada posterior.
4. Nest registra el error de un `@OnEvent` y lo descarta. Stripe recibía «procesado» y no volvía a entregar.
5. La devolución no se pedía nunca. La factura de Stripe perdió `payment_intent` en la versión 2025-03-31
   de su API y una conversión de tipos lo ocultaba, mientras el correo decía que ya se había solicitado.

Reglas que valen desde entonces y que la saga hereda. `verify:provisioning` las comprueba con la aplicación
real:

- Un alta termina una sola vez, como `completed` o como `failed`, y lo decide su fila en
  `pending_registrations`, bloqueada al leerla. Un fallo pasajero de la base no la termina.
- Está resuelta cuando existe la cuenta o cuando el cobro está cancelado y devuelto (`charge_undone_at`).
  El evento de Stripe se da por procesado solo entonces, así que su reintento es el de la compensación.
- Deshacer un cobro se puede repetir y nunca toca una suscripción que factura a una cuenta nuestra.
- Al proveedor se le llama fuera de toda transacción, y al cliente se le avisa cuando el cobro ya está
  deshecho, no antes.
- Los objetos de Stripe se leen con los tipos de su SDK, sin conversiones, también en los dobles de prueba.

Queda para la saga:

- La compensación por el outbox. Hoy la reintenta Stripe al volver a entregar, durante tres días; después la
  fila queda para un operador, y la tarea horaria la cuenta en sus avisos.
- Dos altas distintas con el mismo nombre de empresa a la vez chocan en `UQ_organizations_slug`. La que
  pierde se devuelve en lugar de reintentarse.
- Una fila `pending` se purga a las 24 horas aunque esté pagada. Si la base falla más tiempo que ese, el
  cobro se devuelve y no queda a quién avisar.
- Una fila `failed` con el cobro devuelto no se purga, y guarda datos personales sin fecha de fin. El plazo
  hay que **verificarlo con abogado local**.

**Criterio de salida.**

- `auth` no depende de `payment`, `saas` ni `control-plane`.
- Cero `forwardRef` en identidad.
- Ningún import de `organizations/entities/organization.entity` ni de `users/entities/user.entity` fuera
  de su módulo.

### 4.5 Monetización: división del módulo `saas`

Esta sección sustituye a la *Propuesta de división del módulo saas*, con sus correcciones.

#### 4.5.1 Qué se conserva de la propuesta

- Cuatro responsabilidades con un dueño cada una:

  | Responsabilidad | Módulo | Pregunta que responde |
  | --- | --- | --- |
  | Catálogo comercial | `control-plane/catalog` (existe) | ¿Qué se vende y qué incluye cada versión de plan? |
  | Suscripciones | `control-plane/subscriptions` (existe) | ¿Qué contrató la organización y en qué estado está? |
  | Entitlements | `entitlements/` (nuevo, primer nivel) | ¿Puede esta entidad legal hacer esto ahora mismo? |
  | Usage | `usage/` (nuevo, primer nivel) | ¿Cuánto ha consumido y en qué ventana? |

- No se crea un módulo `subscriptions` nuevo: el control-plane ya aloja la suscripción.
- Dependencias en un solo sentido: entitlements lee de usage y de su instantánea; usage no depende de
  ningún módulo de monetización; el control-plane nunca importa módulos de celda; payment registra hechos
  de pago y no decide el estado de la suscripción.
- Versiones de plan inmutables; la suscripción apunta a `planVersionId`.
- Overrides como registros propios con `validUntil`, motivo, autor, permiso `subscriptions.override` y
  step-up.
- Máquina de estados explícita de la suscripción en `control-plane/subscriptions/domain/`.
- Dos tipos de métrica: acumulativa (`metered`, en `usage_counter`) y de estado (`gauge`, contada en la
  fuente por `UsageSource`, que sustituye a `usage-sources.ts`).
- Eventos de uso de solo inserción con restricción única `(tenant_id, idempotency_key)`.
- Códigos de error estables:

  | Situación | HTTP | Código |
  | --- | --- | --- |
  | Feature no incluida | 403 | `ENTITLEMENT_REQUIRED` |
  | Producto no habilitado | 403 | `PRODUCT_NOT_ENABLED` |
  | Cuota agotada | 403 | `QUOTA_EXCEEDED` |
  | Suscripción inactiva | 402 | `SUBSCRIPTION_INACTIVE` |
  | Exceso de peticiones | 429 | `RATE_LIMITED` (lo gestiona `shared/rate-limit`, no usage) |

  Un rechazo no revela información de otros planes ni de otros tenants.
- Renombres: `feature-flag.guard.ts` → `feature-entitlement.guard.ts`; `plan-limit.decorator.ts` →
  `requires-quota.decorator.ts`; `plan-limit-check.guard.ts` → `quota.guard.ts`.
- `saas.controller.ts` se divide por recurso (`/plans`, `/entitlements/me`, `/usage`). Las rutas antiguas
  siguen como alias con cabecera `Deprecation` y `Sunset` durante dos versiones, con una métrica de uso.
- `saas.module.ts` es una fachada temporal y se elimina al final.
- Asignación archivo por archivo de la propuesta, que sigue siendo válida como punto de partida (la tabla
  completa está en la propuesta original), con las correcciones de §4.5.2.
- Modo sombra con `ENTITLEMENTS_ENGINE` = `legacy` | `shadow` | `new`, para volver atrás sin desplegar.
- Script `entitlement-coverage.mjs` en CI desde la primera fase: cada endpoint declara `@RequiresFeature`,
  `@RequiresQuota` o `@AvailableOnAllPlans`.
- Observabilidad: `entitlements_decisions_total`, `entitlements_check_duration_seconds`,
  `entitlements_snapshot_age_seconds`, `entitlements_stale_decisions_total`, `usage_events_total`,
  `usage_duplicate_events_total`, `usage_consume_rejected_total`, `usage_counter_drift_ratio`, retraso del
  outbox, trazas con motivo y `snapshotVersion`, logs estructurados de todos los rechazos, conciliación
  nocturna y panel de soporte por tenant.

#### 4.5.2 Correcciones obligatorias

1. **Leer el código antes de aprobar.** La propuesta se basó en `git ls-files`. La fase 0 lee
   `saas.service.ts` (799 líneas: `planForPrice`, `consume`, `enforceLimit`, `checkFeature`, `features`,
   `getUsage`, `quota`, `checkLimit`…), `subscriptions.service.ts`, `billing-state.service.ts`,
   `product-entitlements.reader.ts` y todos sus llamadores. La asignación de `saas.service.ts` "por
   método" se completa antes de cualquier movimiento.
2. **Lo que ya existe no se reconstruye:** `EntitlementsPort`, el consumo atómico, las ventanas ancladas,
   el uso del puerto en el interceptor y el registro del estado en la suscripción. La fase 1 de la
   propuesta está en parte hecha.
3. **Conservar el algoritmo de `incrementUsage`.** Primero `INSERT … ON CONFLICT DO NOTHING`, después el
   `UPDATE … WHERE count + :amount <= :limit RETURNING`, sin lanzar nunca un error dentro de la transacción
   del llamador. El SQL de la propuesta omite el primer paso y reintroduce el defecto de FAC-INV-01.
4. **Fallar cerrado sin instantánea.** La política de fallo se corrige así:

   | Clase | Instantánea desactualizada | Ninguna instantánea |
   | --- | --- | --- |
   | `core` | Última conocida, sin límite de antigüedad | **Deniega** y alerta |
   | `standard` | Última conocida hasta 72 h | **Deniega** y alerta |
   | `costly` | Última conocida hasta 1 h | **Deniega** con `snapshot_unavailable` |

   "Sin ninguna instantánea" significa una organización nunca aprovisionada; permitirla reabre el agujero
   que `enforceLimit` cerró a propósito. La clase de cada feature es un dato del catálogo y la decide
   producto.
5. **Producto y entidad legal en el contexto.** `TenantContext` lleva `organizationId`, `legalEntityId` y
   `productCode`. `check`, `limit`, `consume` y `snapshot` los usan. Las claves de usage incluyen el
   producto. La RLS se diseña sobre el tenant correcto (hoy usage usa `organization_id`).
6. **Dos etapas, con el orden correcto:**
   - **Etapa A (ahora):** separar los módulos con lecturas síncronas por contrato dentro del monolito, con
     los **contratos definitivos** (`Decision` con `reason` y `snapshotVersion`, contexto completo).
   - **Etapa B:** instantánea local alimentada por eventos, **solo cuando el outbox y el inbox de §4.1
     estén en producción**. Las celdas del ADR 0011 todavía no existen ("Sin IaC, CD, regiones ni
     celdas"). Hasta entonces, la generación de caché actual (un pago se nota en la siguiente petición)
     es más consistente que una proyección con retraso de 5 s.
7. **Separar la telemetría de extensiones.** `extensions/services/metering.service.ts` guarda tiempo de
   ejecución, memoria y tráfico de salida por plugin: es telemetría. Solo pasa a `UsageRecorder` lo que
   cuenta contra una cuota o se cobra; el resto va a métricas operativas con su propia retención.
8. **Suscripciones sin plan.** La entidad documenta suscripciones legadas sin plan. Antes de exigir
   `planVersionId` en todas, se decide qué se hace con ellas (asignar plan, migrar a un plan legado o
   cerrar) y se escribe en la migración.
9. **Precios del proveedor.** Versionar planes afecta a `planForPrice()` y a los IDs de precio mensual y
   anual. Cada versión de plan guarda sus precios del proveedor, y la traducción precio → versión es
   única y probada.
10. **Diferencias esperadas en el modo sombra.** El cambio de política de fallo y la máquina de estados
    cambian decisiones a propósito. Se escribe la lista de diferencias esperadas; el criterio es "cero
    diferencias **no esperadas** durante 14 días".
11. **Rutas reales del repositorio:**

    | La propuesta dice | En el repositorio |
    | --- | --- |
    | `scripts/module-boundaries.*`, `scripts/subscription-writes.mjs` | `tools/verify/` |
    | `packages/types` | `libs/shared/types` |
    | `rate-limit/` | `shared/rate-limit/` |

12. **La gobernanza completa se mantiene** (CODEOWNERS, conciliación, paneles, alertas), con la condición
    de que cada alerta tenga dueño y procedimiento de respuesta.

13. **`saas` se disuelve; no queda como carpeta paraguas.** La propuesta dejaba `saas/entitlements` y
    `saas/usage`. Se corrige a dos carpetas de primer nivel, `entitlements/` y `usage/`, por tres razones:
    - "SaaS" es el modelo de negocio, no una responsabilidad. Una carpeta que solo agrupa dos contextos
      no tiene dueño propio ni pregunta que responder.
    - El verificador trata cada carpeta de primer nivel como unidad: solo reconoce `<carpeta>/contracts/`
      como superficie pública y no mira imports dentro de la misma carpeta. Con `saas/entitlements` y
      `saas/usage`, los contratos de cada uno no contarían como públicos y entitlements podría usar
      internos de usage sin que nada lo detecte.
    - Como carpetas propias, la dirección *entitlements → usage* (y nunca al revés) se declara en
      `FOLDER_BOUNDARIES` y se verifica en CI.
    El módulo de producto de ambas (`PRODUCT_MODULE_OF_FOLDER`, antes `MODULE_OF_FOLDER`) sigue siendo
    `identidad`; su contexto es `monetizacion` (ADR-0039).

#### 4.5.3 Lo que faltaba

- **Partición de `usage_event`** por mes, con retención y archivado. Sin esto, la tabla se degrada en uno o
  dos años.
- **Conciliación con el proveedor de pago.** Los webhooks llegan duplicados y desordenados: idempotencia por
  ID de evento, orden por fecha de creación o versión, y un job que compara el estado local con el del
  proveedor y alerta las diferencias.
- **Traducción explícita de estados.** Hoy `subscription.status` guarda el texto del proveedor (`active`,
  `trialing`, `past_due`…) y `inService` lo interpreta. La máquina de estados propia necesita una tabla de
  traducción de cada estado del proveedor, probada caso por caso.
- **Cierre de ciclo de facturación por uso**, aunque no se use todavía: cierre de periodo inmutable
  (ADR 0010) y envío idempotente al proveedor.
- **Contadores calientes.** El bloqueo de fila sirve para cuotas de ERP. Para métricas de alto volumen
  (tokens de IA) se mide con una prueba de carga y, si hace falta, se reserva cuota por lotes o se reparte
  el contador en varias filas.
- **Orden de los guards:** autenticación → autorización RBAC (ADR 0007) → producto habilitado →
  entitlement → cuota. La cuota solo se consume si todo lo anterior pasó, y se revierte si la operación de
  negocio falla.
- **Pruebas de contrato productor/consumidor** de los eventos en CI.

#### 4.5.4 Fuera de `saas/`

| Archivo | Destino |
| --- | --- |
| `auth/plan-features.interceptor.ts` | Solo llama a `EntitlementsPort.snapshot()`; no lee el control-plane. |
| `control-plane/subscriptions/product-entitlements.reader.ts` | En la etapa B, publica `ProductEnablementChanged`. |
| `control-plane/entities/subscription.entity.ts` | `control-plane/subscriptions/entities/`. |
| `organizations/entities/organization-subscription-history.entity.ts` | `control-plane/subscriptions/entities/subscription-history.entity.ts`. |
| `payment/billing-state.service.ts`, `billing-overview.ts` | Payment conserva los hechos de pago; la regla de estado vive en subscriptions. |
| `payment/` (todo) | Se renombra a `billing` (facturación SaaS de VIRTEX) dentro del control-plane, para no confundirlo con los pagos de negocio. |
| `extensions/services/metering.service.ts` | Telemetría separada; solo lo facturable va a `UsageRecorder`. |
| `extensions/services/billing.service.ts` | **Verificar** si cobra plugins; si es así, es de `billing`. |
| `common/database/testing/subscriptions.ts` | `control-plane/subscriptions/testing/`. |
| `docs/.../suscripcion-saas.md`, `saas-payment.md` | Se actualizan al final. |

**Internos de `saas` que se importan hoy desde fuera.** Cada uno se sustituye por un contrato antes de
mover nada (fase 1):

| Archivo de `saas` | Imports desde fuera | Sustituto |
| --- | --- | --- |
| `contracts/entitlements.contract` | 22 | Ya es contrato: se amplía con el contexto completo. |
| `saas.service` | 15 | `EntitlementsPort` y `UsageRecorder`. |
| `plan-change` | 12 | Contrato de subscriptions (`inService`, ventana de impago). |
| `decorators/allow-inactive-subscription.decorator` | 12 | Decorador público de entitlements, con guard global. |
| `entities/plan.entity` | 9 | Contrato de consulta del catálogo; nadie importa la entidad. |
| `enums/saas-resource.enum` | 8 | `ResourceKey` en `libs/shared/types`. |
| `enums/billing-period.enum` | 8 | Contrato de subscriptions. |
| `utils/saas-cache-key.factory` | 4 | Interno de entitlements; la invalidación se pide por contrato o por evento. |
| `saas.config` | 3 | Configuración propia de cada módulo (§4.23). |
| `guards/feature-flag.guard` | 2 | `feature-entitlement.guard` público. |
| `guards/plan-limit-check.guard` | 1 | `quota.guard` público. |
| `decorators/plan-limit.decorator` | 1 | `requires-quota.decorator` público. |

Quienes más importan `saas`: `payment` (18), `auth` (16), `ai` (11), `control-plane` (8),
`organizations` (7), `invoices` (6) y `users` (5).

#### 4.5.5 Fases

| Fase | Contenido | Condición de salida |
| --- | --- | --- |
| 0 | Leer el código y responder las preguntas abiertas (§9). ADR 0031 "Propuesto". | Asignación verificada contra el código. |
| 1 | Contratos definitivos (`EntitlementsPort` ampliado, `UsageRecorder`, `UsageReader`, `QuotaCounter`, `UsageSource`) sobre el código actual; todos los llamadores pasan a ellos; `entitlement-coverage.mjs` en CI. | Ningún import interno de `saas/` desde fuera. |
| 2 | Extraer usage con expand/contract (`usage_event` particionada, `usage_counter`), conservando el algoritmo atómico. | 7 días de conciliación sin diferencias; lectura de la tabla nueva. |
| 3 | Extraer entitlements con lecturas síncronas (etapa A) y la política de fallo corregida. | Modo sombra 14 días sin diferencias no esperadas; paso a `new`. |
| 4 | Catálogo y suscripciones consolidados: planes versionados, `plan-change`, historial, máquina de estados, traducción de estados del proveedor, conciliación. | `subscription-writes.mjs` encuentra un solo escritor; cada suscripción tiene versión de plan o decisión documentada. |
| 5 | Separar telemetría de extensiones y llevar lo facturable a `UsageRecorder`. | Totales por tenant y mes iguales; sin doble conteo. |
| 6 | Retirar `SaasModule`, el adaptador, las rutas antiguas, `metering_record` (si aplica) y la tabla antigua. | La carpeta `saas/` no existe; `entitlements/` y `usage/` son carpetas de primer nivel. |
| 7 | Etapa B: instantánea por eventos, cuando §4.1 esté en producción. | Retraso p99 < 5 s y alerta de antigüedad activa. |

### 4.6 Plataforma sin dominio

**Problema.**

- `shared/statements/` (antigüedad y estado de cuenta) es dominio de cuentas por cobrar y por pagar; lo
  usan `customers`, `accounts-payable` y `reports`.
- `shared/document-sequences/` tiene una entidad con FK a `Organization`.
- `shared/fiscal-clock.ts` aplica reglas de la autoridad fiscal.
- `shared/tenancy/tenant-country.resolver.ts`, `shared/idempotency/idempotency-record.entity.ts` y
  `shared/shared.module.ts` importan la entidad `Organization`.
- `currencies` (plataforma) importa `OrgSettingsService` y `JwtAuthGuard`.
- `config/roles.config.ts` importa `RoleEnum` de `roles`.
- `i18n/locale.interceptor.ts` importa `auth/dto/user-response.dto`: la plataforma depende de un DTO de
  identidad (ciclo `auth ↔ i18n`).
- `core` contiene un solo archivo, `models/general-ledger.model.ts`: un modelo del libro mayor dentro de la
  plataforma.
- Ciclos dentro de la propia plataforma: `common ↔ shared`, `common ↔ currencies`, `common ↔ markets`,
  `security ↔ shared` y `config ↔ shared`. Y hacia identidad: `organizations ↔ shared` y `config ↔ roles`.
- Hay cuatro cajones de infraestructura (`common`, `shared`, `core`, `contracts`) sin una regla clara de
  qué va en cada uno.

**Destino.**

| Carpeta | Contenido permitido |
| --- | --- |
| `common` | Utilidades puras sin estado ni Nest: dinero, fechas, decimales, validadores, transformadores. |
| `shared` | Infraestructura Nest transversal: tenancy, idempotencia, jobs, inbox, lifecycle, observabilidad, rate limit. |
| `contracts` | Contratos de integración entre módulos (puertos y eventos), sin implementación. |
| `core` | Se fusiona con `shared` o se elimina (hoy tiene un archivo). |

**Cómo hacerlo.**

1. `statements` → un submódulo de partidas abiertas, usado por cobranza y por cuentas por pagar mediante
   contrato.
2. `document-sequences` → el motor único de numeración (§4.10).
3. `fiscal-clock` → contexto Fiscal (§4.8), con un contrato `FiscalClock` que lee la zona horaria del
   contribuyente.
4. La plataforma usa `TenantContext` (identificadores), nunca la entidad `Organization`. Las FK se declaran
   por columna.
5. `currencies` recibe la configuración de tipo de cambio por un puerto (`FxSettingsPort`) y los guards se
   aplican de forma global, sin importar `auth`.
6. `RoleEnum`, si lo necesita la configuración, se mueve a un contrato de plataforma.
7. `i18n` lee el idioma del usuario de `CurrentPrincipal` (`security/principal`), no de un DTO de `auth`.
8. `core/models/general-ledger.model.ts` pasa a Ledger y la carpeta `core` desaparece.
9. Regla de capas **dentro** de la plataforma, para que no haya ciclos. La tabla de las 20 carpetas está en
   [ADR-0045 §2](adr/0045-ciclos-sql-ajeno-capas-y-tamano.md), y el verificador la comprueba. `currencies` es
   un módulo con API y tareas, no una capa de base: lo que baja a `common` es su catálogo de monedas.

**Criterio de salida.** El ciclo `identidad ↔ plataforma` desaparece, y las reglas
`forbidden-dependency|plataforma|*` y `platform-layer` llegan a 0.

### 4.7 Contexto Ledger: el libro mayor junto

**Problema.** `accounting`, `journal-entries`, `chart-of-accounts`, `dimensions`, `fixed-assets`,
`consolidation`, `intercompany` y `financial-reporting` son ocho carpetas, con ciclos
`accounting ↔ journal-entries` (28/16), `chart-of-accounts ↔ journal-entries` (9/11),
`accounting ↔ chart-of-accounts` (20/2) y `accounting ↔ fixed-assets` (2/8), y `forwardRef` entre
`JournalEntriesModule`, `ChartOfAccountsModule`, `AccountingModule` y los módulos de activos fijos. Además,
`budgets` registra `JournalEntryLine` y `Ledger`.

Más evidencia:

- Internos ajenos: `accounting` importa 24 de `journal-entries` y 16 de `chart-of-accounts`;
  `journal-entries` importa 12 de `accounting` y 8 de `chart-of-accounts`; `fixed-assets` importa 14 de
  `journal-entries`.
- Ciclos con otros grupos: `accounting ↔ organizations` y `chart-of-accounts ↔ organizations` (las cuentas
  por defecto viven en `OrganizationSettings`, §4.3), `chart-of-accounts ↔ localization` (el aprovisionamiento
  del plan de cuentas por país, §4.8) y `accounting ↔ audit` y `audit ↔ journal-entries` (§4.18).
- `fixed-assets` tiene 9.447 líneas, con seis archivos de más de 600: `fixed-asset-events.service.ts`
  (1.553), `capitalization.service.ts` (1.162), `depreciation.service.ts` (965), `fixed-assets.service.ts`
  (963), `dto/fixed-asset.dto.ts` (772) y `tax-book.service.ts` (679).
- `core/models/general-ledger.model.ts` es un modelo del mayor que vive en la plataforma.
- `consolidation` (1.245 líneas en su servicio) importa 7 internos de `organizations` y 4 de
  `chart-of-accounts`; `intercompany` importa internos de `journal-entries` y `accounting`.

**Cómo hacerlo.**

1. Crear la carpeta del contexto (`ledger/`) con submódulos internos y un `contracts/` único:
   `LedgerPosting` (contabilizar, revertir, describir), `LedgerBalances` (saldos y movimientos),
   `ChartOfAccountsQuery`, `FiscalCalendar` y `AccountingSettingsPort`.
2. Mover las carpetas actuales dentro del contexto **sin cambiar comportamiento**, y eliminar los
   `forwardRef` que solo existían por estar en carpetas distintas.
3. Pasar a los contextos vecinos (activos fijos, consolidación, intercompañía, presupuestos) a los
   contratos.
4. El plan de cuentas por país lo aplica Fiscal llamando a `ChartOfAccountsProvisioning`, no al revés.

**Destino.**

- **Ledger** (un contexto, una superficie pública): plan de cuentas, diarios, asientos, periodos, ejercicio,
  cierres, dimensiones, libros, saldos y estados financieros legales. Submódulos internos sin restricción
  entre ellos; hacia fuera, solo `contracts/ledger-*`.
- **Contextos vecinos** que consumen el puerto: activos fijos, consolidación, intercompañía y presupuestos.
- Presupuestos lee saldos por un contrato de consulta (`LedgerBalances`), no registrando entidades.

**Criterio de salida.** Cero ciclos y cero `forwardRef` dentro de contabilidad; ningún módulo fuera de
Ledger registra entidades del mayor.

### 4.8 Contexto Fiscal

**Problema.** Lo fiscal está repartido en siete sitios:

| Pieza | Dónde está hoy |
| --- | --- |
| `einvoicing` (e-CF, DGII, contingencia, QR) | ventas |
| `compliance` (declaraciones y reportes DGII) | ventas |
| `taxes` | configuración |
| `localization` (regímenes, retenciones, aprovisionamiento) | configuración |
| `markets` (paquetes por país) | plataforma |
| `shared/fiscal-clock` | plataforma |
| `organizations/contracts/fiscal-emission-mode`, `fiscal-today` | identidad |

Las declaraciones no son ventas: incluyen compras, retenciones y nómina. Hay ciclos
`einvoicing ↔ invoices` (19/15), `einvoicing ↔ pos` (3/13), `compliance ↔ invoices`,
`localization ↔ taxes`, `einvoicing ↔ localization`, `invoices ↔ localization` y
`localization ↔ organizations`. `invoices` registra `TenantWithholdingRegime` de `localization`.

Más evidencia:

- `einvoicing` es la carpeta más grande del backend: 101 archivos y 21.160 líneas. Importa 20 internos de
  `organizations`, 19 de `invoices` y 10 de `customers`. `invoices` importa 11 internos de `einvoicing`, y
  `pos` importa 12.
- Archivos grandes: `services/fiscal-submission.service.ts` (1.372), `regimes/do/dgii.adapter.ts` (1.078),
  `regimes/do/ecf-xml-builder.service.ts` (1.055) y `services/fiscal-contingency.service.ts` (612);
  `compliance/returns/return-dataset.ts` (776), que además pasa `manager` a contabilidad.
- El código por país está en dos sitios: `einvoicing/regimes/` (ar, br, cl, co, do, ec, mx, pe) y
  `markets/` (279 archivos). Ver §4.24.

**Destino.**

- Contexto **Fiscal** con: impuestos, regímenes y retenciones, numeración fiscal, emisión electrónica,
  contingencia, reloj fiscal y declaraciones.
- `markets` sigue siendo datos de referencia por país; solo Fiscal y la localización consumen sus paquetes
  concretos (`verify:country-neutrality` se mantiene).
- Ventas, POS, compras y nómina dependen de contratos fiscales: "calcula impuestos de este documento",
  "asigna número fiscal", "emite este documento". Fiscal depende de un contrato de **documento emitido**,
  no de `invoices`.

**Criterio de salida.** Sin ciclos entre Fiscal y los módulos operativos; ningún módulo operativo registra
entidades fiscales.

### 4.9 Un solo motor de aprobaciones

**Problema.** `workflows` (1.217 líneas) y `workflow-engine` (5.380 líneas) tienen cada uno su
`workflow-approval.source.ts`. `journal-entries` usa el antiguo (`workflowsService.startApprovalProcess`,
dentro de su transacción). Hay dos fuentes de verdad de "pendiente de aprobar", y el frontend tiene
`approvals` y `workflow`.

Quién usa cada motor hoy:

| Motor | Lo usan |
| --- | --- |
| `workflows` (antiguo) | `accounting`, `accounts-payable`, `audit`, `journal-entries`, `notifications`, `procurement` |
| `workflow-engine` (nuevo) | `collections`, `procurement` |

`procurement` usa **los dos** a la vez. `audit` registra un manejador de aprobación en el motor antiguo e
importa su entidad `approval-policy` (ciclo `audit ↔ workflows`). Hay un `forwardRef` de
`JournalEntriesModule` a `WorkflowsModule` y otro de `WorkflowsModule` a `AuditModule`.

**Destino.** `workflow-engine` es el único motor. Los dominios registran sus acciones y sus disparadores en
`WorkflowActionRegistry` y nunca se importan entre sí. `my-work` lee una sola fuente.

**Cómo hacerlo.** Inventario de los llamadores de `workflows`, migración de definiciones y de instancias
abiertas, modo sombra si hay aprobaciones en curso, y borrado de `workflows`.

**Criterio de salida.** La carpeta `workflows` no existe y hay una sola fuente de aprobaciones.

### 4.10 Un solo motor de numeración

**Problema.** Hay tres mecanismos: `shared/document-sequences` (con entidad propia),
`journal-entries/journal-entry-numbering.service.ts` (con `journal-entry-sequence.entity.ts`) y
`invoices/adapters/fiscal-numbering`, más los rangos de `einvoicing`.

**Destino.** Un motor de secuencias con estrategias (interna, por diario, fiscal por rango autorizado). Todas
cumplen lo mismo: reserva sin huecos cuando la ley lo exige, concurrencia segura (bloqueo de fila o
`SELECT … FOR UPDATE`), auditoría de cada número asignado o anulado y particionado por tenant. La numeración
fiscal vive en Fiscal y usa el motor.

**Criterio de salida.** Una sola tabla de secuencias (o una por estrategia, del mismo dueño) y una prueba de
concurrencia que demuestra que no hay duplicados ni huecos.

### 4.11 Notificaciones

**Problema.** `notifications`, `push-notifications` y `mail` son el mismo concepto con tres canales, y
`mail ↔ users` es un ciclo. Además, `notifications` importa 3 internos de `push-notifications` y 2 de
`users`; `workflow-engine` importa 2 internos de `notifications`; `mail` importa un interno de `users`; y
`auth` importa 9 internos de `mail`. `saas` también importa `mail` y `notifications` para los avisos de
facturación (`billing-notifications.listener.ts`).

**Destino.** Contexto único de notificaciones con: catálogo de tipos de notificación, preferencias por
usuario, plantillas localizadas, adaptadores por canal (correo, push, en la aplicación, websockets) y
entrega por outbox con reintentos. `mail` queda como adaptador de infraestructura sin conocer `users`.

### 4.12 Movimientos de tesorería

**Problema.** Cobros (`customers/customer-payments.service.ts`, 942 líneas), pagos a proveedores
(`accounts-payable/vendor-payments`), `treasury`, `collections` y `reconciliation` mueven dinero sin un
modelo común.

**Destino.** Cuentas por cobrar y cuentas por pagar siguen siendo contextos propios. El **movimiento de
tesorería** (entrada o salida de caja o banco) tiene un único dueño, `treasury`, al que ambos llaman por
puerto. `reconciliation` concilia contra ese movimiento y contra el mayor por contratos de consulta.
`collections` se queda en ventas como gestión de cobro.

### 4.13 Informes: modelo de lectura propio

**Problema.** Hay nueve carpetas de informes (`reports`, `analytical-reporting`, `financial-reporting`,
`bi`, `dashboard`, `overview`, `datasheets`, `my-work`, `relationship-map`):

- `dashboard` y `overview` se solapan (también en el frontend, donde forman un ciclo);
- `bi` y `analytical-reporting` se solapan;
- `datasheets` registra `VendorBill`, `Product`, `Budget` y `OrganizationSettings`; `overview` registra
  `VendorBill`, `AuditLog` y `AccountingPeriod`;
- `datasheets`, `relationship-map`, `dashboard` y `overview` leen con SQL directo tablas como `invoices`,
  `journal_entry_lines`, `customers`, `products`, `budgets` u `organization_settings`;
- `relationship-map` usa el `DataSource` global y los metadatos de TypeORM: no importa módulos, pero está
  acoplado al esquema de todos;
- `bi` lee `sales_cube_view`, una vista que una migración borró y ninguna volvió a crear: `GET /bi/sales` falla
  siempre (IA-B05 de la [auditoría de noviembre](../auditorias/2026-11-07-auditoria-madurez-construccion-produccion/modulos/bi-dashboard-overview-reports.md)).

Esto contradice la regla declarada: "Reportes no lee las tablas transaccionales de nadie".

Más evidencia:

- `datasheets` importa internos de 13 carpetas (`users`, `invoices`, `organizations`, `inventory`,
  `accounts-payable`, `customers`, `hcm`, `budgets`, `chart-of-accounts`, `roles`, `financial-reporting`,
  `treasury`, `accounting`) y declara 4 `forwardRef` (`FinancialReportingModule`, `TreasuryModule`,
  `CurrenciesModule`, `AccountingModule`).
- `reports` importa 6 internos de `journal-entries` y 4 de `invoices`; `dashboard` importa internos de 7
  carpetas; `overview`, de 5.
- `relationship-map/document-flow.service.ts` tiene 634 líneas.
- `reportes → contabilidad` suma 58 excepciones, `reportes → ventas` 46 y `reportes → identidad` 22
  (anexo, sección C).

**Destino.**

- **Informes legales** (balance, resultados, libros) dentro de Ledger.
- **Contexto de lectura** (CQRS) con proyecciones propias alimentadas por eventos del outbox: tableros,
  BI, hojas de datos y resumen.
- Mientras no haya outbox: **vistas publicadas por cada dueño** (vistas SQL versionadas o contratos de
  consulta), nunca la tabla directamente. Así el dueño puede cambiar su esquema sin romper informes.
- `dashboard` y `overview` se fusionan; `bi` y `analytical-reporting` se fusionan.
- El mapa de relaciones consume un contrato de "vínculos entre documentos" que publica cada dominio.

**Criterio de salida.** Ningún módulo de informes registra entidades ajenas ni consulta tablas ajenas. Lo mide
`foreign-table-sql` desde el 2026-12-22 (§4.15). `sales_cube_view` se crea o desaparece con su endpoint, y sale de
`ENTITIES_WITHOUT_TABLE`.

### 4.14 Servicios y páginas demasiado grandes

**Problema.** Ver las tablas de §2.1 y §2.2. Además de los servicios, hay otras clases de archivo que
concentran demasiado:

- **Entidades enormes:** `invoices/entities/invoice.entity.ts` (645 líneas) y
  `organizations/entities/organization-settings.entity.ts` (519, §4.3).
- **DTO enormes:** `fixed-assets/dto/fixed-asset.dto.ts` (772).
- **Validadores y configuración:** `workflow-engine/validation/workflow-graph.validator.ts` (704) y
  `config/env.validation.ts` (704, §4.23).
- **Ensamblado:** `app.module.ts` (475 líneas, 70 imports).
- **Otros archivos de 600 líneas o más:** `ai/copilot/copilot.service.ts` (860),
  `ai/gateway/ai-gateway.service.ts` (700), `procurement/purchase-orders.service.ts` (721),
  `journal-entries/services/journal-query.service.ts` (735), `data-transfer/data-transfer.service.ts`
  (684), `markets/do/returns/itbis-it1.ts` (669), `inventory/inventory-adjustments.service.ts` (631),
  `accounts-payable/bill-capture.service.ts` (620), `invoices/services/invoice-renderer.service.ts` (617),
  `collections/collections.service.ts` (614), `localization/services/localization.service.ts` (607),
  `pos/pos.service.ts` (945), `payroll/services/payroll-run.service.ts` (902),
  `treasury/treasury.service.ts` (810), `accounting/inflation-adjustment.service.ts` (809) y
  `workflow-engine/workflow-engine.service.ts` (782).

La lista completa por carpeta está en la sección A del anexo.

- Una entidad grande suele ser un agregado con varios conceptos dentro (cabecera, totales, estado fiscal,
  estado de cobro): se separan en entidades u objetos de valor con su propio ciclo de vida.
- Un DTO grande se divide por caso de uso (crear, actualizar, cambiar estado), no un DTO con todo opcional.
- `app.module.ts` se reduce a importar un módulo por contexto; cada contexto ensambla sus submódulos.

**Cómo hacerlo.**

- Un caso de uso por clase: `IssueInvoice`, `VoidInvoice`, `CreateCreditNote`, `PreviewInvoice`…
- Lógica de negocio en el dominio (agregados, objetos de valor, políticas), no en el servicio de aplicación.
- El servicio de aplicación orquesta: carga, invoca el dominio, persiste y publica.
- Límite: ningún archivo de producción supera 600 líneas sin una justificación escrita en su cabecera. CI lo
  comprueba con una línea base por archivo que solo baja (`npm run verify:file-size`,
  [ADR-0045 §4](adr/0045-ciclos-sql-ajeno-capas-y-tamano.md)). Al terminar un frente, ninguno de los suyos queda en ella.
- En el frontend: componentes de presentación, stores por página y servicios de datos por recurso; los
  formularios grandes se dividen por sección.

**Orden.** `invoices.service.ts`, `accounts-payable.service.ts`, `reconciliation.service.ts`,
`journal-entries.service.ts`, `users.service.ts` y `registration.service.ts` (este último se resuelve con
§4.4).

### 4.15 Reglas de frontera revisadas

**Problema.**

1. Los grupos mezclan cosas: `identidad` incluye `saas`, `payment`, `geo`, `legal` y `control-plane`;
   `configuración` incluye `projects`, `documents`, `notifications`, `extensions`, `audit` y
   `workflow-engine`; `ventas` incluye `compliance` y `einvoicing`. Dentro de un grupo, el verificador
   permite cualquier dependencia.
2. `MODULE_OF_FOLDER` (hoy `PRODUCT_MODULE_OF_FOLDER`) declaraba `jurisdictions` y `batch-processes`, que no
   existen, y el comentario sobre la revaluación cambiaria apuntaba a una carpeta inexistente. Resuelto en
   el paso 1 del ADR-0039 §6.
3. El destino "contabilizar por evento" se corrige según §4.2.
4. Solo se miden 5 ciclos entre grupos; hay 42 entre carpetas.
5. El acoplamiento por SQL directo y por `DataSource` global no se mide.
6. `@nx/enforce-module-boundaries` está instalado pero configurado como no-op.

**Destino.**

- Grupos que describen contextos reales: Identidad, Control-plane (catálogo, suscripciones, onboarding,
  billing, aprovisionamiento), Monetización en celda (entitlements, usage), Ledger, Fiscal, Ventas,
  Compras, Inventario, Tesorería, RR. HH., Lectura (informes), Colaboración (aprobaciones, notificaciones,
  documentos, proyectos), Extensiones y Plataforma.
- Medir también los ciclos **entre carpetas**, con su propia línea base.
- Regla nueva: SQL directo o `getRepository` sobre una tabla de otro dueño (catálogo de tablas por
  dueño, generado de las entidades).
- Regla nueva: tamaño de archivo (§4.14).
- Regla nueva: `entitlement-coverage.mjs` (§4.5).
- Borrar las entradas de carpetas inexistentes y hacer que el verificador falle si una entrada no
  corresponde a ninguna carpeta.
- A medio plazo, convertir los módulos en librerías Nx con `exports` y activar
  `@nx/enforce-module-boundaries` con etiquetas.

Decidido en [ADR-0039](adr/0039-reglas-de-frontera-revisadas.md). La lista de contextos de arriba es un
resumen. La completa es la columna «Contexto destino» de §4.0, que el ADR convierte en `CONTEXT_OF_FOLDER`
con su DAG: 22 contextos, entre ellos Producción, Proyectos, Inteligencia, Integración de datos y los
vecinos de Ledger.

Cómo se mide lo decide [ADR-0044](adr/0044-medicion-del-verificador-de-fronteras.md): qué publica cada
carpeta, también las de la plataforma; la lectura con el compilador en lugar de expresiones regulares; qué es
una transacción compartida; y la correspondencia que exige cambiar de medida.

[ADR-0045](adr/0045-ciclos-sql-ajeno-capas-y-tamano.md) define las cuatro reglas que faltaban: ciclos entre
carpetas, capas de la plataforma, SQL sobre tablas ajenas y tamaño de archivo.

**Hecho el 2026-12-22:**

- Los problemas 1 y 3. El verificador mide por contexto con el grafo del ADR-0039 y lee con el compilador. La
  línea base pasó de 1.245 a 1.881 entradas sin que el código cambiara, con la correspondencia de cada paso
  publicada.
- El problema 4. `folder-cycle` cuenta 90 ciclos: los 42 pares de la guía y 48 de tres o más carpetas dentro de
  un contexto, que un par roto habría dejado sin ver. `platform-layer` cuenta 9 dependencias contra las capas de
  §4.6.
- El problema 5. `foreign-table-sql` cuenta 391 accesos a la tabla de otra carpeta: en un texto SQL, por nombre o a
  través de una función que arma la consulta. Cambiar un import por el nombre de la tabla ya no baja la cuenta.
  `verify:table-owners` comprueba en CI que cada tabla tiene una sola dueña.
- El tamaño de archivo (§4.14). `verify:file-size` no deja crecer a los 70 que pasan de 600 líneas, ni que otro
  pase. La migración `InvoicingOverhaul` se exime con su motivo.
- El apoyo de pruebas (`testing/` y `*.testing.ts`) dejó de contarse como código del producto
  ([ADR-0046](adr/0046-el-apoyo-de-pruebas-es-codigo-de-prueba.md)).
- El anexo 16-A es un comando, `npm run architecture:coupling-inventory`, y CI publica el inventario con cada cambio
  de `main` (§11).

### 4.16 Frontend

- Romper los 3 ciclos: lo que `ai` y `accounting` toman de `settings` pasa a `shared` o a un servicio de
  datos de la feature dueña; `dashboard` y `overview` se fusionan como en el backend.
- `settings` se reparte: cada feature es dueña de su pantalla de configuración, enlazada desde un índice.
- Dividir las páginas grandes (§4.14).
- Alinear nombres con los contextos del backend o documentar la correspondencia:

  | Feature del frontend | Backend |
  | --- | --- |
  | `purchasing` | `procurement` |
  | `approvals`, `workflow` | `workflows` (se elimina) y `workflow-engine` |
  | `customer-receipts` | `customers/customer-payments` |
  | `wms` | `supply-chain` |
  | `data-exports`, `data-imports` | `data-transfer` |
  | `global-search` | `search` |
  | `contacts`, `masters` | Varios maestros (clientes, proveedores, productos, unidades); hay que decidir a qué contexto va cada pantalla. |

- Regla de frontera para features en CI, igual que en el backend.
- Los tipos compartidos con el backend vienen solo de `libs/shared/types`, versionados.
- Cada feature es una ruta perezosa (*lazy*) con su propio estado, y no importa el interior de otra
  feature: comparte por `shared` o por un servicio de datos público de la feature dueña.
- Accesibilidad (`libs/shared/ui-a11y`) e internacionalización (`libs/shared/ui-i18n`) se comprueban en CI
  en cada página nueva o dividida.
- La aplicación de escritorio (`apps/desktop`) y el punto de venta (`apps/pos`) consumen los mismos
  contratos y tipos versionados que la web; un cambio de contrato se prueba contra las tres.

### 4.17 Inventario, almacenes y producción

**Problema.**

- `inventory ↔ supply-chain` es un ciclo **de entidades**: `inventory-adjustment.entity.ts` y
  `stock-transfer.entity.ts` apuntan a `Warehouse` de `supply-chain`, `inventory.module.ts` registra
  `Location`, `StockLevel` y `StockMovement` de `supply-chain`, y a la vez `stock-level.entity.ts` y
  `stock-movement.entity.ts` de `supply-chain` apuntan a `Product` de `inventory`. `inventory` importa 12
  internos de `supply-chain`.
- `inventory/inventory-posting.service.ts` importa la entidad `JournalEntry`, la entidad `Journal`, el DTO
  `create-journal-entry` y `ledger-narrative.service` de `journal-entries`: contabiliza tocando el interior
  del mayor.
- Compras pasa `manager` a inventario 9 veces (`receiveGoods`, `returnGoods`,
  `absorbReceivedCostDifference`) y ventas 5 veces.
- `inventario → contabilidad` suma 44 excepciones.
- `manufacturing` (766 líneas) está en el grupo de inventario aunque es otro proceso de negocio (listas de
  materiales, centros de trabajo, órdenes de producción).

**Destino.**

- **Inventario** como un solo contexto con dos submódulos y dirección única: el **maestro de artículos**
  (productos, unidades de medida) y las **existencias** (almacenes, ubicaciones, niveles, movimientos,
  ajustes, traslados, valoración). Las existencias dependen del maestro; nunca al revés.
- Contratos públicos: `ProductCatalog` (consulta de artículos), `StockPort` (recibir, devolver, emitir,
  trasladar, absorber diferencia de coste) y `StockQuery` (disponibilidad).
- La valoración de existencias contabiliza por `LedgerPosting` (§4.2).
- **Producción** como contexto propio, que consume `ProductCatalog` y `StockPort`.
- Compras y ventas llaman a `StockPort` dentro de la misma unidad de trabajo (§4.1), sin pasar `manager`.

**Criterio de salida.** Sin ciclo entre `inventory` y `supply-chain`; ningún módulo registra entidades de
inventario; inventario no importa nada de `journal-entries` salvo el contrato.

### 4.18 Auditoría: rastro por un lado, ajustes de auditoría por otro

**Problema.** `audit` mezcla dos cosas sin relación:

1. **El rastro de auditoría** (quién cambió qué y cuándo): `audit-log.entity.ts`, que importan 25 archivos
   de forma directa, y `audit.service`, importado por 19.
2. **Los ajustes propuestos por auditores** (`audit/adjustments/`, entidad `proposed-adjustment.entity.ts`),
   que son contabilidad: apuntan a `Journal` y a `FiscalYear`, usan `adjustments.service`,
   `ledger-narrative.service` y `accounting-posting.port` de `journal-entries`, y se aprueban con el motor
   antiguo de `workflows`.

Por eso `audit` tiene ciclos con cinco carpetas (`auth`, `users`, `journal-entries`, `accounting`,
`workflows`), `auth` importa 18 internos de `audit`, y `audit` importa 4 internos de `users`. Hay
`forwardRef` hacia `AuditModule` desde `chart-of-accounts`, `journal-entries`, `payment`, `users` y
`workflows`.

**Destino.**

- **Rastro de auditoría** como puerto de plataforma: `AuditTrail.record(evento)` dentro de la unidad de
  trabajo, de solo inserción, inmutable (ADR 0010), con actor por identificador y una copia de su nombre (sin
  importar `User`), tenant, motivo, valor anterior y valor nuevo. Lectura por un contrato de consulta con
  permisos propios. Tabla particionada por fecha con retención definida. Opcionalmente, encadenado por
  hash para detectar manipulación.
- **Ajustes de auditoría** dentro de Ledger, aprobados por `workflow-engine`.

**Criterio de salida.** `audit` no importa ningún módulo de negocio ni de identidad; ningún módulo importa
`audit/entities/`; cero `forwardRef` hacia `AuditModule`.

### 4.19 Ventas: facturas, clientes, cobranza, pedidos, punto de venta y servicio

**Problema.**

- `ventas → identidad` es el par con más imports internos del sistema: 61 (más 14 en pruebas).
- `invoices` (8.488 líneas) importa internos de 16 carpetas: `einvoicing` 11, `organizations` 9,
  `customers` 4, `journal-entries` 4, `inventory` 3, `localization` 3 y otras. Registra
  `TenantWithholdingRegime` de `localization`.
- `customers ↔ invoices` es un ciclo. `customers` importa 4 internos de `journal-entries` y 2 de `treasury`,
  y llama a `saas/saas.service` para la cuota.
- `collections` importa 10 internos de `invoices`.
- `sales` (presupuestos y pedidos) importa 7 internos de `customers`, 6 de `users` y 4 de `invoices`.
- `pos` importa 12 internos de `einvoicing` y 7 de `invoices`.
- `customer-service` mezcla servicio (casos, base de conocimiento) con **identidad externa**:
  `customer-portal-account.entity.ts` relaciona `User` y `Customer` y registra quién concedió y revocó el
  acceso. `case.entity.ts` importa `User`.
- `invoices/services/withholding-resolver.service` lo usa también `accounts-payable` (`compras → ventas`):
  las retenciones no son de ventas.

**Destino.**

- `invoices` publica `IssuedDocumentQuery` y `InvoiceLifecycle` (emitir, anular, nota de crédito);
  `collections`, `customers`, `reports` y `pos` los usan en lugar de las entidades.
- `customers` es el maestro de clientes y las cuentas por cobrar (partidas abiertas, §4.6); los cobros mueven
  caja por el puerto de tesorería (§4.12).
- `sales` pasa de pedido a factura por un contrato ("facturar pedido"), no creando la factura por dentro.
- `pos` usa los contratos fiscales (§4.8) y `InvoiceLifecycle`.
- Las cuentas del portal de clientes pasan a Identidad como **identidades externas** (con su propio tipo
  de principal, permisos y sesión); `customer-service` las consulta por contrato.
- Las retenciones pasan a Fiscal.
- La cuota la consume `EntitlementsPort`/`QuotaGuard`, no `saas.service`.

**Criterio de salida.** Sin ciclo `customers ↔ invoices`; `ventas → identidad` sin imports internos; ningún
módulo de ventas importa internos de otro módulo de ventas.

### 4.20 Compras: requisiciones, órdenes, recepción y cuentas por pagar

**Problema.**

- `accounts-payable` (7.097 líneas; `accounts-payable.service.ts` 2.231 y `bill-capture.service.ts` 620)
  importa internos de 11 carpetas: `journal-entries` 7, `suppliers` 6, `procurement` 5, `organizations` 5,
  `workflows` 3, `currencies` 2, `accounting` 2, `treasury` 2, `chart-of-accounts` 2, `invoices` 1 y
  `storage` 1. Registra `ExchangeRate` de `currencies`. Pasa `manager` 12 veces a contabilidad y 4 a
  inventario.
- `procurement` (5.825 líneas) usa los dos motores de aprobación e importa 4 internos de `suppliers` y 2 de
  `inventory`.
- `compras → contabilidad` suma 75 excepciones, el quinto par con más excepciones del sistema (§2.1).

**Destino.**

- `suppliers` publica `SupplierDirectory`.
- `procurement` (requisición, orden de compra, recepción, costes de importación) publica
  `ReceiptQuery` para que cuentas por pagar haga la conciliación a tres vías por contrato.
- `accounts-payable` (factura de proveedor, notas, pagos) contabiliza por `LedgerPosting`, paga por el
  puerto de tesorería, calcula retenciones con Fiscal y obtiene el tipo de cambio por `FxRates`.
- Un solo motor de aprobaciones (§4.9).
- `accounts-payable.service.ts` se divide en casos de uso (§4.14).

**Criterio de salida.** `compras → *` sin imports internos ni registros de entidades ajenas.

### 4.21 RR. HH. y nómina

**Problema.**

- `payroll` importa 7 internos de `hcm`: las entidades `Employee` y `EmployeeCompensation` directamente, en
  `payroll.module.ts`, `payroll-run.service.ts`, `payroll-input.service.ts` y
  `payroll-fiscal-records.provider.ts`.
- `hcm` importa la entidad `IdentityDocumentType` y el `identity-document.service` de `localization`, y el
  módulo de aprovisionamiento de localización.
- `payroll` pasa `manager` 8 veces a contabilidad y declara `forwardRef` a `AuthModule`,
  `JournalEntriesModule` y `AccountingModule`.
- Las cuentas de nómina están en `OrganizationSettings` (§4.3).
- `payroll-run.service.ts` tiene 902 líneas.

**Destino.**

- `hcm` publica `EmployeeDirectory` (datos laborales y compensación vigente, con permisos propios, porque son
  datos personales sensibles).
- Los tipos de documento de identidad se leen de `markets`/Fiscal por contrato.
- `payroll` contabiliza por `LedgerPosting` y envía a Fiscal lo que la autoridad pide (`fiscal-records`) por
  contrato.
- Los datos de nómina tienen cifrado en reposo para campos sensibles, acceso auditado y retención legal
  definida.

**Criterio de salida.** `payroll` no importa entidades de `hcm`; cero `forwardRef` en RR. HH.

### 4.22 Inteligencia artificial

**Estado.** `ai` (72 archivos, 9.412 líneas) es de los módulos más limpios: no tiene ciclos, nadie lo
importa, y lo que toma de otros módulos son contratos (`saas/contracts/entitlements.contract` 12 veces,
`roles/contracts/member-access.contract` 7 veces, 30 imports de `contracts/`). Es el modelo a seguir.

**Lo que falta.**

- `copilot/copilot.service.ts` (860 líneas) y `gateway/ai-gateway.service.ts` (700) se dividen por caso de
  uso.
- Las features de IA son de clase `costly` en la política de fallo (§4.5) y su consumo de tokens va a
  `UsageRecorder` con prueba de carga del contador (contadores calientes, §4.5.3).
- Aislamiento por tenant en cada consulta que la IA hace a datos de negocio, con la misma RLS que el resto.
- Ningún dato personal en los prompts ni en los registros del proveedor de IA sin base legal y sin
  minimización; registro de qué datos se enviaron.
- Defensa contra inyección de instrucciones en el contenido que la IA lee (documentos, correos, notas): lo
  que viene de datos nunca se trata como instrucción, y las acciones que propone las confirma una persona
  por el módulo dueño (ya es la regla del grafo para `inteligencia`).
- Límite de coste por tenant y alerta de gasto.
- `apps/ai-engine` (Python) se integra solo por contratos versionados y con autenticación de servicio.

### 4.23 Configuración del entorno por módulo

**Problema.** `config/env.validation.ts` (704 líneas) valida unas 125 variables de entorno de todos los
módulos en un solo archivo: IA (`AI_*`), base de datos (`DB_*`), firma fiscal (`SIGNING_*`), correo
(`MAIL_*`), Redis, Stripe, JWT, plugins (`PLUGIN_*`), AWS, notificaciones push (`VAPID_*`),
almacenamiento, SMS y otras. `saas.config.ts` lo importan otros 3 módulos.

**Destino.**

- Cada módulo declara y valida su propia configuración al arrancar (`<modulo>.config.ts` con un esquema),
  y solo él la lee. La plataforma ofrece el mecanismo, no el contenido.
- Arranque que falla de inmediato si falta o es inválida una variable de un módulo cargado.
- Los secretos vienen del gestor de secretos; la configuración no contiene secretos con valores por
  defecto.
- Un inventario generado de todas las variables, por módulo, para operación.

### 4.24 El código por país, en un solo lugar

**Problema.** El código específico de cada país está en dos sitios:

- `markets/` (279 archivos, 16.436 líneas) con los paquetes por país (ar, bo, br, cl, co, cr, do, ec, gt,
  hn…), protegido por `verify:country-neutrality`;
- `einvoicing/regimes/` (ar, br, cl, co, do, ec, mx, pe) con los adaptadores de emisión electrónica, como
  `regimes/do/dgii.adapter.ts` y `regimes/do/ecf-xml-builder.service.ts`.

**Destino.** Una sola regla: todo lo que distingue a un país vive en su paquete de `markets/<país>/`, con
la misma estructura en todos (identidad fiscal, documentos, impuestos, retenciones, declaraciones, emisión
electrónica). Fiscal registra los adaptadores de cada paquete mediante `fiscal-regime.registry`. La regla
`country-neutrality` se extiende para que fuera de `markets/` no haya código de un país concreto, incluido
`einvoicing`.

**Pregunta abierta.** Si los adaptadores de emisión dependen de infraestructura (firma, transporte), esa
parte se queda en Fiscal como servicio genérico y el paquete del país solo aporta formato y reglas.

### 4.25 Módulos pequeños mal ubicados o mal nombrados

| Carpeta | Problema | Destino |
| --- | --- | --- |
| `legal` | Contiene `market-waitlist.entity.ts`: una lista de espera de mercados. No tiene nada legal y está en el grupo de identidad. | Se renombra (por ejemplo, `market-waitlist`) y pasa al control-plane como crecimiento comercial. Los datos de contacto que guarda son personales: consentimiento y retención. |
| `geo` | Consulta geográfica (161 líneas) en el grupo de identidad. | Plataforma, como datos de referencia. |
| `core` | Un solo archivo, `models/general-ledger.model.ts`. | Ledger; la carpeta desaparece. |
| `queues` | Un archivo de 27 líneas. | Se fusiona con `shared/jobs`. |
| `projects` | Proyectos, tareas y partes de horas en el grupo de configuración. | Contexto propio de Proyectos (o servicios profesionales), que factura por contrato con Ventas y contabiliza por `LedgerPosting` si imputa costes. |
| `documents` | Gestor documental en configuración; importa 2 internos de `storage`. | Colaboración; usa `storage` por contrato. |
| `extensions` | Plataforma de plugins en configuración; telemetría mezclada con medición (§4.5). | Contexto propio de Extensiones, con aislamiento de ejecución, firma de paquetes, consentimiento y política de admisión (ya existen `plugin-admission` y `signing-key.provider`). |
| `search` | Búsqueda global en plataforma. | Plataforma; cada dominio aporta su índice por `contracts/search`, sin que `search` importe dominios. |
| `data-transfer`, `inbound-mail` | En configuración. | Contexto de Integración de datos. Ya usan contratos: es solo un cambio de grupo. |
| `my-work` | En reportes. | Colaboración, junto al motor de aprobaciones. |
| `health`, `metrics`, `cache`, `websockets`, `storage` | Bien ubicados. | Sin cambios. |

### 4.26 Migraciones, datos de prueba y ensamblado

**Problema.**

- Las 272 migraciones de todos los dominios están en `database/migrations`, sin dueño declarado. Una
  migración de nómina y una de facturación se revisan igual.
- Las fábricas de datos de prueba de un dominio viven fuera de él (por ejemplo,
  `common/database/testing/subscriptions.ts`).
- `app.module.ts` (475 líneas) importa 70 módulos uno por uno.

**Destino.**

- Cada migración declara su contexto en el nombre o en una carpeta por contexto, y `CODEOWNERS` asigna la
  revisión al dueño. Una migración no toca tablas de dos contextos.
- Cada migración de datos tiene prueba de ida y vuelta (`tools/verify/upgrade-path.ts`) y plan de reversión.
- Cada contexto ofrece sus fábricas y fakes en su carpeta `testing/`.
- `app.module.ts` importa un módulo por contexto.
- `module-graph.spec.ts` (ya existe) se mantiene como prueba de que el grafo de Nest arranca sin
  `forwardRef`.

---

## 5. Estándares transversales

Se aplican a todo cambio, sea o no parte de un frente.

### 5.1 Estructura de un módulo

```
<modulo>/
  contracts/      # Lo único que otros pueden importar: puertos, tipos, eventos
  domain/         # Agregados, objetos de valor, políticas, máquinas de estado. Sin Nest ni ORM.
  application/    # Casos de uso. Orquestan dominio, repositorios y eventos.
  infrastructure/ # Repositorios, adaptadores, entidades ORM, clientes externos
  http/           # Controladores, DTO, guards propios
  testing/        # Fakes y fábricas de datos que el dueño ofrece a otros
  <modulo>.module.ts
```

- El dominio no depende de Nest, TypeORM ni HTTP.
- Las entidades ORM no salen del módulo. Hacia fuera viajan tipos del contrato.
- Los DTO validan la entrada en el borde (`class-validator`), con listas blancas y sin propiedades extra.

### 5.2 Diseño de API

- Versionado explícito; cambios incompatibles solo en una versión nueva.
- Retirada de rutas con cabeceras `Deprecation` y `Sunset`, durante al menos dos versiones, con métrica de
  uso.
- Errores con código estable y formato único (por ejemplo, RFC 9457 *problem details*), traducidos con
  `i18n/localized.exception`.
- `Idempotency-Key` en toda operación que crea o mueve dinero (ya existe `idempotency_records`).
- Paginación por cursor en colecciones grandes; límites máximos de página.
- El tenant sale siempre del contexto autenticado, nunca del cuerpo ni de un parámetro.
- Contrato OpenAPI generado y comprobado en CI contra el frontend.

### 5.3 Datos y migraciones

- Toda tabla de tenant tiene `tenant_id NOT NULL`, RLS forzada y prueba de aislamiento
  (`rls-isolation.ts`, `tenant-scope-guard.mjs`).
- Las tablas del control-plane son globales y solo las escribe su cuenta de servicio; las celdas no tienen
  permiso de escritura sobre ellas.
- Migraciones con patrón expand/contract: añadir, escribir en los dos, copiar en lotes, leer de lo nuevo,
  borrar lo viejo. Nunca renombrar ni borrar en el mismo despliegue que el código que deja de usarlo.
- Índices con `CREATE INDEX CONCURRENTLY`, lotes pequeños y `lock_timeout` en migraciones de tablas grandes.
- Cada migración de datos tiene prueba de ida y vuelta (`upgrade-path.ts`).
- Tablas que solo crecen (eventos, auditoría, outbox, usage, logs fiscales) particionadas por fecha, con
  retención y archivado definidos.
- Dinero siempre en decimal (`common/money`, `numeric.transformer`), nunca en coma flotante; un solo punto de
  redondeo (ADR 0030).
- Fechas en UTC en la base de datos; las fiscales se presentan en la zona horaria del contribuyente
  (reloj fiscal).
- Documentos emitidos inmutables (ADR 0010 y 0030): se corrigen con documentos nuevos, nunca editando.
- Copias de seguridad con recuperación puntual y restauraciones probadas (ADR 0011).

### 5.4 Seguridad

- Denegar por defecto: cada endpoint declara permiso (ADR 0007) y requisito de entitlement; CI lo
  comprueba (`step-up-coverage.mjs`, `entitlement-coverage.mjs`).
- Step-up para operaciones sensibles (overrides, cambios de plan, cambios de cuentas por defecto,
  exportaciones masivas, gestión de usuarios y SSO).
- Mínimo privilegio en cuentas de base de datos, de servicio y de CI.
- Secretos en el gestor central y cifrado con KMS; nunca en el repositorio, en variables de entorno de texto
  ni en logs.
- Auditoría inmutable de cambios contractuales, financieros y de seguridad, con autor, motivo, valor
  anterior y valor nuevo.
- Sin datos personales en eventos de uso, métricas ni logs; minimización y retención según la ley de
  protección de datos aplicable a cada mercado (en República Dominicana, la Ley 172-13; **verificar** con
  el área legal para cada país).
- Validación y saneamiento de toda entrada, incluidos archivos (`common/uploads/upload-inspector`).
- Webhooks con verificación de firma, ventana de tiempo e idempotencia.
- Análisis de dependencias, SBOM y política de cadena de suministro en CI (ya existe en `apps/desktop`;
  extender a todo).
- Modelado de amenazas en cada ADR que cambie una frontera de confianza.
- Referencia de verificación: OWASP ASVS nivel 2 como mínimo, nivel 3 para pagos, identidad y emisión fiscal.

### 5.5 Concurrencia e idempotencia

- Toda comprobación seguida de escritura sobre un recurso limitado se hace en una sola sentencia atómica o
  con bloqueo explícito. Nunca "leer, comparar y escribir" por separado.
- Ningún error de base de datos dentro de la transacción del llamador, aunque se capture: PostgreSQL aborta
  la transacción entera.
- Toda operación repetible tiene clave de idempotencia y restricción única.
- Consumidores de eventos idempotentes y tolerantes al desorden (versión de agregado).
- Jobs exclusivos por tenant (`shared/scheduling/exclusive-job`) y con conexiones cortas.

### 5.6 Rendimiento y escalabilidad

- Presupuestos de latencia por tipo de operación, medidos en producción (p50, p95, p99).
- Caché con invalidación por evento o por generación, con TTL solo como red de seguridad, y protección
  contra la estampida de recálculos (una sola carga por clave).
- Nunca cachear contadores de cuota ni saldos que deciden una operación.
- Lo que no decide nada (analítica, informes de uso) es asíncrono y en lotes, fuera de la transacción.
- Pruebas de carga antes de cada cambio en un camino crítico (emisión, contabilización, consumo de cuota,
  login).
- Escalar primero dentro del monolito (ADR 0003): índices, particiones, réplicas de lectura, colas. Solo se
  extrae un servicio con una necesidad medida y un ADR.

### 5.7 Observabilidad y operación

- Métricas RED (tasa, errores, duración) por endpoint y USE por recurso; métricas de negocio por contexto.
- Trazas distribuidas con `correlationId` desde el borde hasta el outbox y los consumidores.
- Logs estructurados, sin datos personales, con muestreo de aprobaciones y registro completo de rechazos.
- SLO por contexto crítico, con presupuesto de error (ADR 0016).
- Cada alerta tiene dueño, severidad y procedimiento de respuesta (*runbook*). Sin procedimiento, no hay
  alerta.
- Conciliaciones periódicas donde hay contadores o estados derivados: usage, saldos, estado de suscripción
  contra el proveedor, secuencias fiscales.
- Paneles de soporte que respondan "¿por qué no puedo hacer X?" sin entrar a la base de datos.

### 5.8 Pruebas

| Nivel | Qué prueba |
| --- | --- |
| Dominio | Reglas y máquinas de estado, todas las transiciones válidas e inválidas, sin base de datos. |
| Propiedades | Ventanas de cuota, redondeos, fechas (bordes de mes, bisiestos, días 29 a 31), con `fast-check`. |
| Contrato | Cada puerto, contra la implementación real y contra el fake de prueba. |
| Contrato de eventos | Productor y consumidor validados contra el esquema publicado. |
| Concurrencia | Postgres real: 200 consumos en paralelo con límite 100 aceptan exactamente 100; numeración sin duplicados. |
| Eventos | Cada evento entregado dos veces y en desorden; el estado final es el mismo. |
| Caída | Matar el proceso entre el commit y la publicación; el evento se entrega. |
| Multitenencia | Ningún tenant ve datos de otro; se amplía a cada tabla nueva. |
| Migración | Ida y vuelta de cada migración de datos. |
| Arquitectura | Reglas de frontera sin excepciones nuevas. |
| Cobertura de acceso | Todo endpoint declara permiso y requisito de entitlement. |
| Integración | Casos de uso completos con base de datos real. |
| Extremo a extremo | Flujos críticos del frontend (registro, emisión, cobro, cierre). |
| Carga | Caminos críticos con volumen realista. |
| Mutación | En el dominio financiero y fiscal, para medir la calidad de las pruebas, no solo su cobertura. |
| Producción | Modo sombra para cambios de motor de decisión, con lista de diferencias esperadas. |

Ninguna prueba se desactiva ni se pone en cuarentena para conseguir un build verde.

### 5.9 Gobernanza y CI

- ADR para toda decisión que cambie una frontera, un contrato público o la consistencia de un dato.
- Líneas base de excepciones que solo bajan; una excepción nueva rompe el build.
- `CODEOWNERS` (hoy no existe): un responsable por contexto; un cambio en `contracts/`, en
  `libs/shared/types` o en migraciones exige su revisión. Si el equipo es pequeño, una persona puede ser
  dueña de varios contextos, pero cada contexto tiene dueño declarado.
- Revisión de seguridad obligatoria en cambios de identidad, pagos, emisión fiscal y RLS.
- Pull requests pequeños: una fase o una parte de una fase; nunca mover archivos y cambiar comportamiento
  en el mismo PR.
- Despliegue progresivo con reversión, y feature flags de despliegue para cambios de comportamiento
  (distintos de los entitlements).

### 5.10 Documentación

- Cada contexto tiene un `README` con: responsabilidad, tablas que escribe, contratos que expone, eventos
  que publica y consume, y qué no hace.
- `03-dominios-y-contextos.md` es el mapa de contextos vigente; se actualiza en el mismo PR que cambia una
  frontera.
- El glosario (`glosario.md`) incluye el vocabulario de §1.
- Las auditorías y evaluaciones quedan en `docs/auditorias/` con fecha y commit de base.

---

## 6. Orden de ejecución

El orden se decide por las dependencias entre frentes y por el riesgo que reduce cada uno.

| Paso | Frente | Depende de | Por qué en este orden |
| --- | --- | --- | --- |
| 1 | ADR 0031 a 0043 (§3), reglas de frontera (§4.15), `CODEOWNERS` y propiedad de migraciones (§4.26) | — | Sin decisiones, dueños ni medición correcta, se trabaja contra el destino equivocado. |
| 2 | Unidad de trabajo, puerto de contabilización y puerto de rastro de auditoría (§4.1, §4.2, §4.18) | 1 | Resuelve la mayor familia de excepciones sin cambiar comportamiento. |
| 3 | Outbox e inbox (§4.1) | 1 | Requisito de todo lo que integra por eventos. |
| 4 | Configuración por módulo: tablas (§4.3) y entorno (§4.23); `Organization` sin `Plan` | 1 | Rompe dos ciclos entre grupos. |
| 5 | Identidad y onboarding (§4.4) | 4 | Saca lo comercial de `auth`. |
| 6 | Monetización fases 0 a 6 (§4.5) | 1, 5 | Encaja con 4 y 5; la etapa B espera a 3. |
| 7 | Plataforma sin dominio (§4.6) y módulos pequeños (§4.25) | 4 | Cierra `identidad ↔ plataforma` y los ciclos internos de la plataforma. |
| 8 | Ledger (§4.7), Fiscal (§4.8) y código por país (§4.24) | 2, 7 | Reorganizan los dos contextos más críticos ya con el puerto estable. |
| 9 | Motores únicos: aprobaciones, numeración y notificaciones (§4.9 a §4.11) | 3, 8 | Numeración fiscal necesita Fiscal; notificaciones fiables necesitan outbox. |
| 10 | Auditoría: ajustes a Ledger (§4.18) | 2, 8, 9 | Necesita Ledger y el motor de aprobaciones único. |
| 11 | Tesorería (§4.12) | 2, 8 | Ventas y compras pagan y cobran por su puerto. |
| 12 | Inventario y producción (§4.17) | 2, 8 | Compras y ventas usan `StockPort`. |
| 13 | Ventas (§4.19), Compras (§4.20) y RR. HH. (§4.21) | 2, 4, 8, 9, 11, 12 | Consumen todos los contratos anteriores. |
| 14 | Modelo de lectura (§4.13) | 3, 13 | Las proyecciones necesitan eventos fiables y contratos estables de los dominios. |
| 15 | Inteligencia artificial (§4.22) | 6 | Clase de fallo `costly` y consumo por `UsageRecorder`. |
| 16 | Servicios, entidades y páginas grandes (§4.14) | En paralelo desde el paso 2 | Se hace dentro de cada frente que toca el archivo. |
| 17 | Frontend (§4.16) | En paralelo | Sigue a cada frente del backend. |
| 18 | Monetización etapa B (§4.5, fase 7) | 3, 6 | Solo cuando el outbox está en producción. |

**Orden decidido el 2026-12-18** ([ADR-0031](adr/0031-division-del-dominio-de-monetizacion.md) §11). El
responsable del producto pidió empezar por `saas`. Se empieza por la monetización sin saltarse ninguna
dependencia real:

1. Del paso 1:
   - los ADR que necesita el frente: 0031, 0033 y 0039;
   - las reglas de frontera del [ADR-0039](adr/0039-reglas-de-frontera-revisadas.md) §6, para medir antes
     de mover.
2. Del paso 2, la unidad de trabajo. El puerto de contabilización y el de rastro siguen en su frente: no
   los necesita la monetización.
3. El paso 3 completo: outbox e inbox.
4. Del paso 4, `Organization` sin `Plan`.
5. El paso 6.

Los ADR 0032, 0034 a 0038 y 0040 a 0043 se escriben al empezar cada frente, con su fase 0. `CODEOWNERS`
espera a que haya dueños reales declarados: inventarlos sería peor que no tenerlos.

---

## 7. Definición de hecho de cada PR

Un PR de esta guía está terminado cuando:

- [ ] Hace una sola cosa: mueve, o cambia comportamiento, no las dos.
- [ ] Las líneas base de frontera no suben y, si el PR es de un frente, bajan.
- [ ] Las pruebas del nivel que corresponde (§5.8) existen y pasan.
- [ ] Las migraciones siguen expand/contract y tienen prueba de ida y vuelta.
- [ ] Toda tabla nueva tiene `tenant_id`, RLS forzada y prueba de aislamiento (si es de tenant).
- [ ] Todo endpoint nuevo declara permiso y requisito de entitlement.
- [ ] Los contratos públicos y eventos nuevos están en `contracts/` o `libs/shared/types`, versionados.
- [ ] Métricas, trazas y alertas con procedimiento, si el cambio está en un camino crítico.
- [ ] El ADR y la documentación del contexto están actualizados.
- [ ] Lo sustituido se borra en el mismo frente; no quedan dos sistemas.
- [ ] Hay plan de reversión probado (flag o despliegue anterior).

---

## 8. Antipatrones prohibidos

- Importar `entities/`, `services/`, `repositories/` o `dto/` de otro módulo.
- Registrar con `TypeOrmModule.forFeature` una entidad de otro dueño.
- Leer con SQL directo, `getRepository` o el `DataSource` global una tabla de otro dueño.
- Pasar `EntityManager` o `QueryRunner` a un servicio de otro módulo.
- `forwardRef` en `@Module` (cada uno es un ciclo sin resolver).
- Tablas de configuración que conocen varios dominios.
- Dominio en la plataforma.
- "Leer, comparar y escribir" por separado sobre un recurso limitado.
- Permitir el acceso cuando no hay información ("fail open" sin última información conocida).
- Integrar por eventos sin outbox, o consumir sin inbox.
- Cachear contadores o saldos que deciden una operación.
- Construir una proyección sobre infraestructura que no existe.
- Mezclar feature flags de despliegue con entitlements, o cuotas con rate limits.
- Mezclar telemetría con consumo facturable.
- Editar un documento emitido o una versión de plan publicada.
- Datos personales en eventos, métricas o logs.
- Desactivar o poner en cuarentena una prueba para conseguir un build verde.
- Dejar una migración a medias: dos sistemas para siempre.
- Aprobar un plan sin haber leído el código que cambia.

---

## 9. Preguntas abiertas

Hay que responderlas antes del frente correspondiente.

**Monetización (§4.5)**

- [ ] ¿Qué métodos tiene `saas.service.ts`, quién llama a cada uno y a qué módulo va cada uno?
- [ ] ¿Qué estados de suscripción reporta hoy el proveedor y cómo los usa `allow-inactive-subscription`?
- [ ] ¿Qué se hace con las suscripciones legadas sin plan?
- [ ] ¿`extensions/services/billing.service.ts` cobra plugins? ¿Con qué proveedor?
- [ ] ¿Algo de la medición de extensiones se factura o cuenta contra una cuota?
- [ ] ¿Qué features van en cada clase de fallo (`core`, `standard`, `costly`)? Lo decide producto.
- [ ] ¿Hay acuerdos con clientes que hoy se resuelven editando un plan? Se convierten en overrides.
- [ ] ¿Las cuotas se cuentan por organización, por entidad legal o por producto? Lo decide producto.

**Contabilización y Ledger (§4.2, §4.7)**

- [ ] ¿Qué operaciones toleran asiento diferido (si alguna) y cuáles exigen atomicidad?
- [ ] ¿Las cuentas de nómina son configuración del mayor o de RR. HH.?

**Fiscal (§4.8)**

- [ ] ¿Qué partes de `localization` son fiscales y cuáles son formato regional o idioma?
- [ ] ¿Qué mercados además de República Dominicana tienen emisión electrónica activa?

**Informes (§4.13)**

- [ ] ¿Qué informes necesitan datos en tiempo real y cuáles toleran retraso?

**Inventario, ventas, compras y RR. HH. (§4.17 a §4.21)**

- [ ] ¿El maestro de artículos es parte de Inventario o un contexto de datos maestros propio?
- [ ] ¿Producción es un contexto propio o un submódulo de Inventario?
- [ ] ¿Qué permisos y qué sesión tienen las cuentas del portal de clientes, y qué datos pueden ver?
- [ ] ¿Las pantallas de `contacts` y `masters` del frontend a qué contexto pertenecen?
- [ ] ¿Qué datos de nómina y de empleados requieren cifrado por campo y qué retención legal tienen?

**Auditoría, IA, país y módulos pequeños (§4.18, §4.22, §4.24, §4.25)**

- [ ] ¿Cuánto tiempo se conserva el rastro de auditoría y quién puede consultarlo?
- [ ] ¿El rastro debe ser verificable contra manipulación (encadenado por hash)?
- [ ] ¿Qué datos de negocio puede enviar la IA a su proveedor, y con qué base legal?
- [ ] ¿Qué parte de cada adaptador de emisión electrónica es genérica (firma, transporte) y qué parte es del país?
- [ ] ¿Quién es dueño de la lista de espera de mercados (`legal`) y qué consentimiento recoge?
- [ ] ¿`projects` factura horas o solo las registra?

**Organización del equipo (§5.9)**

- [ ] ¿Quién es dueño de cada contexto para `CODEOWNERS`?

---

## 10. Criterios de aceptación globales

La modularización está terminada cuando:

- [ ] La línea base de `module-boundaries` está en 0 en todas las reglas, o cada excepción restante tiene un
      ADR que la justifica.
- [ ] No hay ciclos entre carpetas ni `forwardRef`.
- [ ] Ningún módulo registra, consulta ni lee por SQL una tabla de otro dueño.
- [ ] La plataforma no importa ningún módulo de negocio ni de identidad.
- [ ] `OrganizationSettings` ya no reúne configuración de varios dominios.
- [ ] `auth` no depende de pagos, monetización ni control-plane.
- [ ] La carpeta `saas/` no existe (`entitlements/` y `usage/` son de primer nivel); `SaasModule` no existe; cada suscripción tiene versión
      de plan o una decisión documentada.
- [ ] Hay un solo motor de aprobaciones, uno de numeración y uno de notificaciones.
- [ ] Ledger y Fiscal son contextos con una sola superficie pública.
- [ ] Los informes leen de su modelo de lectura o de vistas publicadas.
- [ ] El outbox y el inbox están en producción, con la prueba de caída y la de doble entrega en verde.
- [ ] Ningún archivo de producción supera el límite de tamaño sin justificación escrita.
- [ ] Todo endpoint declara permiso y requisito de entitlement, comprobado en CI.
- [ ] La prueba de 200 consumos con límite 100 acepta exactamente 100.
- [ ] `check()` cumple p99 < 1 ms con caché caliente y < 10 ms sin ella, medido en producción.
- [ ] La conciliación de uso tiene desviación < 0,5 % durante 30 días, y la del proveedor de pago no tiene
      diferencias sin explicar.
- [ ] `CODEOWNERS` existe y cada contexto tiene dueño.
- [ ] Cada alerta tiene procedimiento de respuesta.
- [ ] No hay ciclo de entidades entre `inventory` y `supply-chain`, e inventario contabiliza por el puerto.
- [ ] `audit` no importa ningún módulo de negocio ni de identidad, y los ajustes de auditoría viven en Ledger.
- [ ] Ningún módulo de ventas, compras o RR. HH. importa internos de otro módulo.
- [ ] Las cuentas del portal de clientes son identidades externas de Identidad.
- [ ] Cada módulo valida su propia configuración de entorno.
- [ ] Fuera de `markets/` no hay código específico de un país, comprobado por `country-neutrality`.
- [ ] Las carpetas `core`, `queues`, `workflows` y `legal` (con ese nombre) no existen.
- [ ] Cada migración tiene contexto dueño y revisor por `CODEOWNERS`.
- [ ] Las 77 carpetas del mapa de destino (§4.0) están en su contexto final, y el inventario de acoplamiento (§11)
      no muestra ciclos ni violaciones.
- [ ] Los ADR 0031 a 0043 están aceptados y los documentos 03, 04 y 12 están actualizados.

---

## 11. Cómo medir de nuevo

Las cifras de esta guía se calcularon en el commit `c99e9b32`. Antes de empezar cada frente:

```bash
# Todo, sin recortar: fichas por carpeta, ciclos, pares de contextos, violaciones y relaciones por nombre
npm run architecture:coupling-inventory -- --out coupling-inventory.md

# Si alguna cuenta sube, y un resumen con 12 líneas por par de carpetas
npm run verify:boundaries
npm run verify:boundaries -- --report

# Tamaño de archivo y escrituras de suscripción
npm run verify:file-size
npm run verify:subscription-writes
```

**El inventario de acoplamiento es el [anexo 16-A](16-anexo-inventario-completo.md) con el código de ahora.** El anexo
no se regenera: es una foto del commit base, y las cifras de esta guía son las suyas. El inventario:

- **Lleva las mismas secciones,** para poder compararlos, y una más con las relaciones entre entidades declaradas por
  su nombre.
- **Usa la medición del verificador** (`tools/verify/boundaries/`), así que los dos no pueden decir cosas distintas.
- **Lo publica CI con cada cambio de `main`,** como el artefacto `coupling-inventory` de la ejecución. No se confirma en
  el repositorio: cambia con cada import y chocaría en cada fusión.

Al comparar las fichas de los dos hay que contar con cuatro diferencias. Quitándolas, las 77 del anexo salen iguales en
el commit base:

- El anexo no veía los imports al índice de otra carpeta (`from '../markets'`). De `markets` dependen 25 carpetas, no 4.
- Contaba como producción el apoyo de pruebas (ADR-0046).
- No contaba los imports de las migraciones, que las reglas sí cuentan.
- Sumaba una línea de más en cada archivo que acaba en un salto.

### Límites de este análisis

- Es un análisis estático de imports y de lectura de archivos clave; no se ejecutó la suite de pruebas.
- El acoplamiento por SQL directo se buscó en los módulos de informes, no en todo el código. Desde el 2026-12-22
  lo mide en todo el backend `foreign-table-sql` (§4.15).
- Una relación declarada por el nombre de la entidad (`@ManyToOne('Organization')`) no la ve ninguna regla: declara
  la clave foránea y no lee la tabla. Hay 72 hacia otra carpeta, y las lista la sección E del inventario.
- Las conclusiones sobre partes que no se leyeron en detalle son inferencias y la fase 0 de cada frente
  puede matizarlas.
