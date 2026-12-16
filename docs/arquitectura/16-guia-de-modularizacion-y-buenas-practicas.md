# 16 · Guía de modularización y buenas prácticas

**Estado:** Borrador para revisión · 2026-12-16
**Base del análisis:** commit `c99e9b32` (2026-12-14)
**Relacionados:** [03](03-dominios-y-contextos.md), [04](04-integracion-interna.md), [05](05-seguridad-y-cumplimiento.md),
[09](09-calidad-y-confiabilidad.md), [12](12-hoja-de-ruta.md), [14](14-registro-de-riesgos.md) y los ADR
[0003](adr/0003-monolito-modular.md), [0005](adr/0005-modelo-de-tenencia.md), [0007](adr/0007-autorizacion.md),
[0008](adr/0008-ddd-hexagonal-y-propiedad-de-datos.md), [0009](adr/0009-integracion-interna-y-outbox.md),
[0010](adr/0010-inmutabilidad-financiera.md), [0011](adr/0011-infraestructura-celdas.md) y
[0016](adr/0016-confiabilidad-y-observabilidad.md).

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

Ciclos entre grupos: `contabilidad ↔ identidad`, `configuración ↔ contabilidad`,
`configuración ↔ identidad`, `identidad ↔ plataforma` y `configuración ↔ ventas`.

Ciclos entre carpetas con más tráfico (imports en cada sentido):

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

El último ADR es el 0030. Las decisiones siguientes cambian la dirección de muchos frentes y se registran
**antes** de mover código. Cada ADR sigue la estructura habitual: estado, decide, relacionados, contexto,
decisión, consecuencias, estado en el código y cómo se verifica.

| ADR | Decisión | Por qué primero |
| --- | --- | --- |
| 0031 | División del dominio de monetización (§4.5) | Desbloquea `saas`, `auth`, `payment` y `organizations`. |
| 0032 | Contabilización por puerto síncrono con unidad de trabajo (§4.2) | Decide el destino de 96 transacciones compartidas y 199 dependencias prohibidas. |
| 0033 | Implementación del outbox transaccional y del inbox (§4.1) | Es requisito de todo lo que integra por eventos. |
| 0034 | Configuración por módulo (fin de `OrganizationSettings` monolítica) (§4.3) | Rompe dos ciclos entre grupos. |
| 0035 | Contexto Ledger (§4.7) | Cierra los ciclos internos de contabilidad. |
| 0036 | Contexto Fiscal (§4.8) | Saca lo fiscal de ventas, configuración, plataforma e identidad. |
| 0037 | Modelo de lectura propio para informes (CQRS) (§4.13) | Elimina las lecturas de tablas ajenas. |
| 0038 | Motores únicos: aprobaciones, numeración y notificaciones (§4.9 a §4.11) | Elimina fuentes de verdad duplicadas. |
| 0039 | Grupos de módulos y reglas de frontera revisados (§4.15) | El verificador debe medir lo correcto. |

La numeración es orientativa; se asigna al crear cada ADR. También hay que actualizar
`03-dominios-y-contextos.md`, `04-integracion-interna.md` y `12-hoja-de-ruta.md`.

---

## 4. Frentes de trabajo

Cada frente tiene: **problema**, **evidencia**, **destino**, **cómo hacerlo** y **criterio de salida**.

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
- Puerto `MessageBus` con adaptadores (en proceso, BullMQ y, cuando la carga lo justifique, RabbitMQ;
  ADR 0022). No se adopta Kafka por anticipación.

**Cómo hacerlo.**

1. Tabla `outbox` (particionada por fecha) e índice por `published_at IS NULL`.
2. Relay con `SELECT … FOR UPDATE SKIP LOCKED` en lotes, reintentos con espera exponencial y una cola de
   mensajes fallidos visible en el panel de jobs.
3. Tabla `inbox` con restricción única `(consumer, event_id)`.
4. Registro de esquemas de eventos en `libs/shared/types`, validados en CI. Un cambio incompatible sube
   `schemaVersion` y la versión anterior convive durante dos versiones.
5. Servicio de unidad de trabajo y un decorador `@Transactional()` que los servicios usan en lugar de
   recibir `manager`.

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

- ADR 0032 aceptado y `ALLOWED_DEPENDENCIES` actualizado: un operativo puede depender del **contrato** de
  contabilización.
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
  | Entitlements | `saas/entitlements` (nuevo) | ¿Puede esta entidad legal hacer esto ahora mismo? |
  | Usage | `saas/usage` (nuevo) | ¿Cuánto ha consumido y en qué ventana? |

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

#### 4.5.5 Fases

| Fase | Contenido | Condición de salida |
| --- | --- | --- |
| 0 | Leer el código y responder las preguntas abiertas (§9). ADR 0031 "Propuesto". | Asignación verificada contra el código. |
| 1 | Contratos definitivos (`EntitlementsPort` ampliado, `UsageRecorder`, `UsageReader`, `QuotaCounter`, `UsageSource`) sobre el código actual; todos los llamadores pasan a ellos; `entitlement-coverage.mjs` en CI. | Ningún import interno de `saas/` desde fuera. |
| 2 | Extraer usage con expand/contract (`usage_event` particionada, `usage_counter`), conservando el algoritmo atómico. | 7 días de conciliación sin diferencias; lectura de la tabla nueva. |
| 3 | Extraer entitlements con lecturas síncronas (etapa A) y la política de fallo corregida. | Modo sombra 14 días sin diferencias no esperadas; paso a `new`. |
| 4 | Catálogo y suscripciones consolidados: planes versionados, `plan-change`, historial, máquina de estados, traducción de estados del proveedor, conciliación. | `subscription-writes.mjs` encuentra un solo escritor; cada suscripción tiene versión de plan o decisión documentada. |
| 5 | Separar telemetría de extensiones y llevar lo facturable a `UsageRecorder`. | Totales por tenant y mes iguales; sin doble conteo. |
| 6 | Retirar `SaasModule`, el adaptador, las rutas antiguas, `metering_record` (si aplica) y la tabla antigua. | `saas/` solo contiene `entitlements/` y `usage/`. |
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

**Criterio de salida.** El ciclo `identidad ↔ plataforma` desaparece y la regla
`forbidden-dependency|plataforma|*` llega a 0.

### 4.7 Contexto Ledger: el libro mayor junto

**Problema.** `accounting`, `journal-entries`, `chart-of-accounts`, `dimensions`, `fixed-assets`,
`consolidation`, `intercompany` y `financial-reporting` son ocho carpetas, con ciclos
`accounting ↔ journal-entries` (28/16), `chart-of-accounts ↔ journal-entries` (9/11),
`accounting ↔ chart-of-accounts` (20/2) y `accounting ↔ fixed-assets` (2/8), y `forwardRef` entre
`JournalEntriesModule`, `ChartOfAccountsModule`, `AccountingModule` y los módulos de activos fijos. Además,
`budgets` registra `JournalEntryLine` y `Ledger`.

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
`einvoicing ↔ invoices` (19/15), `einvoicing ↔ pos` (3/13), `compliance ↔ invoices` y
`localization ↔ taxes`. `invoices` registra `TenantWithholdingRegime` de `localization`.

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
`mail ↔ users` es un ciclo.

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
  acoplado al esquema de todos.

Esto contradice la regla declarada: "Reportes no lee las tablas transaccionales de nadie".

**Destino.**

- **Informes legales** (balance, resultados, libros) dentro de Ledger.
- **Contexto de lectura** (CQRS) con proyecciones propias alimentadas por eventos del outbox: tableros,
  BI, hojas de datos y resumen.
- Mientras no haya outbox: **vistas publicadas por cada dueño** (vistas SQL versionadas o contratos de
  consulta), nunca la tabla directamente. Así el dueño puede cambiar su esquema sin romper informes.
- `dashboard` y `overview` se fusionan; `bi` y `analytical-reporting` se fusionan.
- El mapa de relaciones consume un contrato de "vínculos entre documentos" que publica cada dominio.

**Criterio de salida.** Ningún módulo de informes registra entidades ajenas ni consulta tablas ajenas, y una
regla nueva en CI lo detecta (§4.15).

### 4.14 Servicios y páginas demasiado grandes

**Problema.** Ver las tablas de §2.1 y §2.2.

**Cómo hacerlo.**

- Un caso de uso por clase: `IssueInvoice`, `VoidInvoice`, `CreateCreditNote`, `PreviewInvoice`…
- Lógica de negocio en el dominio (agregados, objetos de valor, políticas), no en el servicio de aplicación.
- El servicio de aplicación orquesta: carga, invoca el dominio, persiste y publica.
- Límite orientativo: ningún archivo de producción supera 600 líneas sin una justificación escrita. Se
  mide en CI como aviso y después como error, con línea base que solo baja.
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
2. `MODULE_OF_FOLDER` declara `jurisdictions` y `batch-processes`, que no existen. El comentario sobre la
   revaluación cambiaria apunta a una carpeta inexistente.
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

### 4.16 Frontend

- Romper los 3 ciclos: lo que `ai` y `accounting` toman de `settings` pasa a `shared` o a un servicio de
  datos de la feature dueña; `dashboard` y `overview` se fusionan como en el backend.
- `settings` se reparte: cada feature es dueña de su pantalla de configuración, enlazada desde un índice.
- Dividir las páginas grandes (§4.14).
- Alinear nombres con los contextos del backend (`purchasing`/`procurement`, `approvals`/`workflow`,
  `contacts`, `masters`) o documentar la correspondencia.
- Regla de frontera para features en CI, igual que en el backend.
- Los tipos compartidos con el backend vienen solo de `libs/shared/types`, versionados.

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
| 1 | ADR 0031 a 0039 (§3) y corrección de reglas de frontera (§4.15) | — | Sin decisiones ni medición correcta, se trabaja contra el destino equivocado. |
| 2 | Unidad de trabajo y puerto de contabilización (§4.1 parte 2, §4.2) | 1 | Resuelve la mayor familia de excepciones sin cambiar comportamiento. |
| 3 | Outbox e inbox (§4.1) | 1 | Requisito de todo lo que integra por eventos. |
| 4 | Configuración por módulo (§4.3) y `Organization` sin `Plan` | 1 | Rompe dos ciclos entre grupos. |
| 5 | Identidad y onboarding (§4.4) | 4 | Saca lo comercial de `auth`. |
| 6 | Monetización fases 0 a 6 (§4.5) | 1, 5 | Encaja con 4 y 5; la etapa B espera a 3. |
| 7 | Plataforma sin dominio (§4.6) | 4 | Cierra `identidad ↔ plataforma`. |
| 8 | Ledger (§4.7) y Fiscal (§4.8) | 2, 7 | Reorganizan los dos contextos más críticos ya con el puerto estable. |
| 9 | Motores únicos: aprobaciones, numeración y notificaciones (§4.9 a §4.11) | 3, 8 | Numeración fiscal necesita Fiscal; notificaciones fiables necesitan outbox. |
| 10 | Tesorería (§4.12) | 2, 8 | Necesita el puerto de contabilización y Ledger. |
| 11 | Modelo de lectura (§4.13) | 3 | Las proyecciones necesitan eventos fiables. |
| 12 | Servicios y páginas grandes (§4.14) | En paralelo desde el paso 2 | Se hace dentro de cada frente que toca el archivo. |
| 13 | Frontend (§4.16) | En paralelo | Sigue a cada frente del backend. |
| 14 | Monetización etapa B (§4.5, fase 7) | 3, 6 | Solo cuando el outbox está en producción. |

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
- [ ] `saas/` solo contiene `entitlements/` y `usage/`; `SaasModule` no existe; cada suscripción tiene versión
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
- [ ] Los ADR 0031 a 0039 están aceptados y los documentos 03, 04 y 12 están actualizados.

---

## 11. Cómo medir de nuevo

Las cifras de esta guía se calcularon en el commit `c99e9b32`. Antes de empezar cada frente:

```bash
# Línea base de fronteras y detalle por archivo
node tools/verify/module-boundaries.mjs
node tools/verify/module-boundaries.mjs --report

# Escrituras de suscripción
node tools/verify/subscription-writes.mjs
```

Los ciclos entre carpetas, los archivos más importados y los más grandes se obtuvieron con un análisis de
imports relativos de TypeScript, sin pruebas (`*.spec.ts`) ni migraciones. Ese análisis debería convertirse
en una regla del verificador (§4.15).

### Límites de este análisis

- Es un análisis estático de imports y de lectura de archivos clave; no se ejecutó la suite de pruebas.
- El acoplamiento por SQL directo se buscó en los módulos de informes, no en todo el código.
- Las conclusiones sobre partes que no se leyeron en detalle son inferencias y la fase 0 de cada frente
  puede matizarlas.
