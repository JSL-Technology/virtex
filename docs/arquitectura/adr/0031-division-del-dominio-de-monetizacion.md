# ADR-0031 · División del dominio de monetización: catálogo y suscripción en el control-plane; entitlements y usage como contextos propios de la celda

**Estado:** Aceptada · 2026-12-18
**Decide:** dirección técnica ([ADR-0026](0026-delegacion-de-decisiones-tecnicas.md)). Los puntos con efecto comercial (§8) los decide también la dirección técnica, por delegación expresa del responsable del producto del 2026-12-18; se revisan con un ADR nuevo (ADR-0026, punto 5).
**Relacionados:** [ADR-0003](0003-monolito-modular.md), [ADR-0005](0005-modelo-de-tenencia.md), [ADR-0007](0007-autorizacion.md), [ADR-0008](0008-ddd-hexagonal-y-propiedad-de-datos.md), [ADR-0009](0009-integracion-interna-y-outbox.md), [ADR-0010](0010-inmutabilidad-financiera.md), [ADR-0011](0011-infraestructura-celdas.md), [ADR-0016](0016-confiabilidad-y-observabilidad.md), [ADR-0025](0025-marco-de-producto-vertical.md), [ADR-0033](0033-outbox-inbox-y-unidad-de-trabajo.md), [ADR-0039](0039-reglas-de-frontera-revisadas.md); [guía 16 §4.5](../16-guia-de-modularizacion-y-buenas-practicas.md#45-monetización-división-del-módulo-saas) y [anexo 16-A](../16-anexo-inventario-completo.md)

Este ADR cierra la fase 0 de la guía 16 §4.5. Incorpora, ya verificada contra el código, la asignación
archivo por archivo de la *Propuesta de división del módulo saas* (2026-12-15), para que el repositorio no
dependa de un documento externo.

## Contexto

La monetización vive hoy en seis lugares. Cada afirmación de esta sección se comprobó en el código del
2026-12-18.

| Lugar | Qué hace | Problema |
| --- | --- | --- |
| `saas/` (33 archivos, 3.312 líneas) | Catálogo y precios (`saas.config.ts`, siembra en cada arranque), cuotas y contadores, features, tres guards, ventanas de cuota, reglas de estado de la suscripción (`plan-change.ts`) y notificaciones de facturación | Cuatro responsabilidades en un `@Global()` que además registra `Organization` y `User`, de otros dueños. |
| `control-plane/` | `Subscription` y su único escritor (`SubscriptionsService`); `ProductEntitlementsReader`; `CompanyPlacementReader` | Segundo lugar que calcula derechos; importa `Plan`, `plan-change` y la fábrica de claves de caché de `saas`. |
| `auth/plan-features.interceptor.ts` | Pone en la sesión las features, los productos en servicio y la disponibilidad | Tercer lector: combina `EntitlementsPort` con tres lectores del control-plane. |
| `organizations/` | `Organization` lleva siete columnas de suscripción derivadas por la base de datos y la relación `plan`; el historial de suscripción vive aquí | El historial está fuera del dueño de la suscripción; la organización conoce el plan. |
| `payment/` | `billing-state.service.ts` aplica la ventana de impago y la regla «el plan solo cambia en vigor» antes de escribir por `SubscriptionsService` | La **regla de estado** de la suscripción vive en payment, aunque la escritura vaya por su dueño. |
| `extensions/` | `metering.service.ts` registra tiempo, memoria y salidas por ejecución; `billing.service.ts` los agrega | Se llama *billing*, pero no cobra nada: es telemetría. |

### Respuestas de la fase 0 (guía 16 §9)

1. **Métodos de `SaasService` y sus llamadores.** Están en §10, con el destino de cada uno.
2. **Estados de la suscripción.** `control_plane.subscriptions.status` guarda el texto del proveedor tal
   cual: `active`, `trialing`, `past_due`, `incomplete`, `incomplete_expired`, `unpaid`, `paused` y
   `canceled`. Lo escriben el adaptador de Stripe (`stripe-payment.adapter.ts`), el simulado (`active` o
   `trialing`) y el alta sin pago (`active`, `registration.service.ts`).
   - `SubscriptionStanding.IN_FORCE` son `active`, `trialing` y `past_due`.
   - `UNSETTLED` son `incomplete`, `unpaid` y `paused`.
   - `inService` es «en vigor, o con una ventana de gracia que no ha terminado».
   - `@AllowInactiveSubscription()` solo hace que `ProductAccessGuard` omita la comprobación de servicio,
     después de exigir el ámbito de producto (`@InModule`/`@ForProducts`).
   - Lo usan 12 controladores fuera de `saas`: ocho de `auth`, `catalog`, `organizations`, `payment` e
     invitaciones.
3. **Suscripciones sin plan.** La entidad las documenta: empresas que tenían estado y no plan cuando se
   llenó la tabla.
   - Hoy `enforceLimit` les niega toda operación medida (`SaasNoPlanException`, 402) y `features()` no
     les concede ninguna.
   - Pueden usar lo no medido si su estado está en vigor. Decisión en §8.2.
4. **`extensions/services/billing.service.ts` no cobra nada.** No llama a ningún proveedor. Agrega
   `metering_record` de los últimos 30 días por plugin y lo sirve en `GET /extensions/billing/reconciliation`.
5. **Ninguna medición de extensiones cuenta contra una cuota ni se factura.** No hay `SaasResource` de
   plugins y nadie fuera de `extensions` lee `metering_record`. Es telemetría (guía 16 §4.5.2, corrección 7).
6. **Clases de fallo.** Decididas en §8.3.
7. **Acuerdos resueltos editando un plan.** No pueden persistir sobre los tres planes del catálogo:
   `seedPlans` reescribe sus límites y features en cada arranque. Una fila de `saas_plans` con un slug que
   no está en `SAAS_PLANS` sí sobreviviría; se comprueba en producción. Decisión en §8.4.
8. **Ámbito de las cuotas.** Hoy se cuentan **por empresa** (`organizations.id`, la entidad legal), no por
   organización cliente ni por producto. Lo confirman `saas_usage_metrics(organization_id, resource,
   period)`, los conteos de por vida por `organization_id` y las filiales por `parent_organization_id`.
   Decisión en §8.1.

### Otros hechos que deciden el diseño

- `Plan` existe solo en la tabla de celda `saas_plans`. Ningún esquema del control-plane tiene planes.
- Las referencias a `saas_plans` son dos:
  - `control_plane.subscriptions`, por la clave compuesta `(plan_id, product_code)`;
  - `organizations.plan_id`, copia derivada.
- Los tres planes sembrados son de `erp`, por el valor por defecto de `product_code`.
- La generación de caché `org_limit_version:<empresa>` versiona cuatro cachés:
  - dos de `saas`: comprobación de límites y features;
  - dos del control-plane: derechos por producto y colocación.

  `clearOrganizationCache` la sube y además borra el principal en caché de cada miembro. Lo llaman después
  del commit `organizations.service.ts:308`, `simulated-payment.adapter.ts:191` y
  `stripe-payment.adapter.ts:941`. Es un deber de cada llamador: el que lo olvida deja la caché vieja
  hasta el TTL.
- `usage-sources.ts` lee por SQL tablas de siete dueños: `user_organizations`, `customers`, `suppliers`,
  `organization_subsidiaries`, `invoices`, `journal_entries` y `ai_requests`.
- `BillingNotificationsListener` mezcla dos responsabilidades: los eventos de pago
  (`billing.payment_failed`/`succeeded`) y los de cuota (`saas.limit_warning`/`limit_reached`).
- El orden global de guards (`app.module.ts`) es: JWT → CSRF → empresa activa → limitación de
  peticiones → colocación → permisos → alcance de extensión → MFA → `ProductAccessGuard`. Los guards de
  feature y de cuota se declaran por ruta y corren después de todos los globales.
- Lo que hoy está bien y se conserva:
  - el consumo atómico que no aborta la transacción del llamador (FAC-INV-01);
  - el fallo cerrado sin plan o sin límite;
  - las ventanas ancladas al día de facturación en UTC;
  - `EntitlementsPort`;
  - un solo escritor de la suscripción.

## Decisión

### 1. Cuatro responsabilidades, un dueño cada una

| Responsabilidad | Dueño | Pregunta que responde | Tablas que escribe (destino) |
| --- | --- | --- | --- |
| Catálogo comercial | `control-plane/catalog` | ¿Qué se vende y qué incluye cada versión de plan? | `plan`, `plan_version`, `plan_feature`, `plan_limit`, precios por versión |
| Suscripción | `control-plane/subscriptions` | ¿Qué contrató la organización y en qué estado está? | `subscriptions`, `subscription_history`, `entitlement_overrides` |
| Entitlements | `entitlements/` (carpeta de primer nivel) | ¿Puede esta entidad legal hacer esto ahora mismo? | Ninguna en la etapa A; `entitlement_snapshot` (proyección) en la etapa B |
| Usage | `usage/` (carpeta de primer nivel) | ¿Cuánto ha consumido y en qué ventana? | `usage_event`, `usage_counter` |

`payment/` pasa a ser `control-plane/billing` (facturación SaaS de VIRTEX). Registra hechos de pago y no
decide el estado de la suscripción.

### 2. La carpeta `saas` se disuelve

No queda carpeta paraguas. Las razones están en la guía 16 §4.5.2, corrección 13:
- «SaaS» es el modelo de negocio, no una responsabilidad.
- La propuesta ya descartaba «un módulo con subcarpetas» (su alternativa B) porque las subcarpetas no
  impiden dependencias cruzadas.
- El verificador solo reconoce `<carpeta>/contracts/` como superficie pública de una carpeta de primer
  nivel.

`entitlements` y `usage` conservan el módulo de producto `identidad` en `PRODUCT_MODULE_OF_FOLDER` (antes
`MODULE_OF_FOLDER`). Cambiarlo cambiaría `@InModule` y `verify:product-scope`, y eso no se decide aquí. Su
contexto de frontera es `monetizacion` (ADR-0039 §2).

### 3. Reglas de dependencia

| Desde ↓ / Hacia → | catalog | subscriptions | entitlements | usage | Módulos de negocio |
| --- | --- | --- | --- | --- | --- |
| catalog | — | No | No | No | No |
| subscriptions | Contrato | — | No | No | No |
| billing (`payment`) | Contrato | Contrato | No | No | No |
| entitlements | Contrato (etapa A) · eventos (B) | Contrato (A) · eventos (B) | — | Contrato | No |
| usage | No | No | No | — | No: los módulos de negocio le registran su `UsageSource` |
| Módulos de negocio | No | No | Contrato y decoradores | Contrato (`UsageSource`) | — |
| auth | No | No | Contrato (`snapshot`) | No | — |

- Fuera de cada carpeta solo se importa su superficie pública: `contracts/`, `ports/`, `events/` o el
  `*.module.ts`. Lo comprueban `folder-private-import` y `folder-forbidden-dependency` (ADR-0039).
- El control-plane **nunca** importa módulos de celda. Publica hechos; no conoce a quien los consume.
- Los tipos compartidos con el cliente viven en `libs/shared/types`, versionados: `FeatureKey`,
  `ResourceKey`, `QuotaPeriod`, `EntitlementSnapshotView`, los códigos de error y los esquemas de eventos.

### 4. Contratos definitivos

Se diseñan para el destino final desde la fase 1. Hasta que cada módulo se extrae, la implementación es
un adaptador sobre el código actual (principio 10 de la guía).

```ts
// entitlements/contracts/tenant-context.ts
/** Quién actúa: lo construye TenantContextResolver a partir de la petición o del job; nunca del cuerpo. */
export interface TenantContext {
  /** La organización cliente (ADR-0005), `control_plane.subscriber_organizations.id`. */
  readonly organizationId: SubscriberOrganizationId;
  /** La empresa: `organizations.id`, lo que el código llama `organizationId` en otros módulos. */
  readonly legalEntityId: LegalEntityId;
  /** El producto en el que actúa la petición, resuelto del ámbito de la ruta y de las habilitaciones. */
  readonly productCode: ProductCode;
}

// entitlements/contracts/entitlements.port.ts
export abstract class EntitlementsPort {
  /** ¿Incluye el contrato esta feature? Sin efectos. */
  abstract check(ctx: TenantContext, feature: FeatureKey): Promise<Decision>;
  /** Límite efectivo (plan, overrides) y consumo actual de un recurso. */
  abstract limit(ctx: TenantContext, resource: ResourceKey): Promise<LimitView>;
  /**
   * Consume dentro de la unidad de trabajo en curso (ADR-0033). Se resuelve con la decisión si se
   * permite y **rechaza con `EntitlementDeniedError`** (que lleva la decisión) si no: un llamador
   * que olvida comprobar el resultado no puede consumir sin cuota.
   */
  abstract consume(ctx: TenantContext, resource: ResourceKey, amount: number, idempotencyKey?: string): Promise<Decision>;
  /** Vista completa para la sesión y el cliente: features, límites, productos y disponibilidad. */
  abstract snapshot(ctx: TenantContext): Promise<EntitlementSnapshotView>;
}

export interface Decision {
  readonly allowed: boolean;
  readonly reason: 'granted' | 'not_in_plan' | 'product_not_enabled' | 'limit_reached' | 'subscription_inactive' | 'snapshot_unavailable';
  /** Etapa A: la generación de caché de la empresa. Etapa B: la versión de la instantánea. */
  readonly snapshotVersion: number;
  readonly upgradeHint?: { feature?: FeatureKey; resource?: ResourceKey };
}

// usage/contracts/*.ts
export abstract class QuotaCounter {
  /**
   * Suma `amount` solo si no supera `limit`, en una sentencia atómica y dentro de la unidad de trabajo.
   * Conserva el algoritmo de FAC-INV-01: INSERT … ON CONFLICT DO NOTHING, después
   * UPDATE … WHERE used + amount <= limit RETURNING. Nunca lanza un error de base de datos dentro de la
   * transacción del llamador. Una métrica de estado (gauge) se cuenta en su fuente, bajo
   * pg_advisory_xact_lock, en la misma transacción.
   */
  abstract tryConsume(ctx: TenantContext, metric: ResourceKey, amount: number, limit: QuotaLimitSpec, idempotencyKey?: string): Promise<{ accepted: boolean; used: number }>;
}
export abstract class UsageRecorder {
  /** Idempotente por (tenant, idempotencyKey). */
  abstract record(event: UsageEvent): Promise<void>;
}
export abstract class UsageReader {
  abstract consumed(ctx: TenantContext, metric: ResourceKey, window: QuotaWindow): Promise<number>;
}
/** Cada dueño cuenta lo suyo; usage no lee tablas ajenas. Sustituye a `usage-sources.ts`. */
export interface UsageSource {
  readonly metric: ResourceKey;
  readonly kind: 'gauge' | 'windowed';
  count(ctx: TenantContext, window?: QuotaWindow): Promise<number>;
}
```

- **Entitlements orquesta y usage ejecuta.** `consume()` obtiene el límite efectivo y llama a
  `QuotaCounter.tryConsume()`. Usage no conoce planes. La ventana anclada al ciclo de facturación la
  calcula usage con el ancla que le pasa entitlements, en cada llamada.
- **Por qué `consume` rechaza en lugar de devolver `allowed: false`.** La propuesta devolvía la decisión.
  Para una operación que consume, el fallo cerrado por defecto (principio 7) exige que olvidar comprobar
  el resultado no permita consumir. `check()` sí devuelve la decisión, porque no tiene efectos.
- **Identificadores con marca de tipo** (`LegalEntityId`, `SubscriberOrganizationId`). El código llama
  `organizationId` a la empresa. Sin la marca, pasar la empresa donde va la organización cliente
  compilaría.
- **La idempotencia de `consume` y de `record`** queda garantizada desde la fase 2, por la restricción
  única `(tenant_id, idempotency_key)` de `usage_event`. Hasta entonces, el consumo dentro de la unidad de
  trabajo se revierte con ella. La documentación del contrato no promete lo que su implementación no
  cumple.
- **Contratos del control-plane, en `control-plane/contracts/`:**
  - `PlanCatalog`: consulta de planes, precios por moneda, el precio del proveedor de un periodo y su
    traducción inversa (`planForPrice`).
  - `SubscriptionReader`: la suscripción de una empresa por producto, con plan, estado, periodo y gracia.
  - `SubscriptionStanding` e `inService`.
  - `PlanChangeReason`, `PlanChange`, `BillingPeriod` y `BILLING_PERIODS`.

  Nadie fuera del dueño importa las entidades `Plan`, `Subscription` ni el historial.

### 5. Transacción: la unidad de trabajo, no un `EntityManager` por parámetro

- La cuota se consume dentro de la transacción de la operación de negocio, para que se revierta si esta
  falla.
- La transacción viaja en la unidad de trabajo implícita del [ADR-0033](0033-outbox-inbox-y-unidad-de-trabajo.md):
  `AsyncLocalStorage`, enlazada al contexto de tenant que ya fija la conexión de RLS.
- Ningún contrato de este ADR recibe `manager`.
- Una cuota de por vida, consumida fuera de una unidad de trabajo, se rechaza como hoy. Fuera de una
  transacción, dos altas podrían tomar la última unidad a la vez.

Por eso la unidad de trabajo se construye **antes** que la fase 1 (§11). Construir el contrato con
`manager` y cambiarlo después obligaría a tocar dos veces a cada llamador. Eso es un parche, y ADR-0026
lo prohíbe.

### 6. Caché e invalidación en la etapa A

- **Cada contexto es dueño de su caché y de su generación.**
  - La fábrica de claves de `saas` pasa a ser interna de entitlements.
  - Los lectores del control-plane tienen sus propias claves.
  - Nadie importa la fábrica de otro.
- **La invalidación es una propiedad de la escritura, no un deber del llamador.** Cada escritura
  confirmada del control-plane publica `CommercialStateChanged` (`commercial-state.changed`, ADR-0033
  §2.2) para cada empresa afectada: suscripción, habilitación, plan, estado y colocación. La publican
  `SubscriptionsService` y `ControlPlaneService` por el outbox, en la misma unidad de trabajo que el
  cambio. Hay un evento por empresa porque el outbox lleva la RLS de cada una (ADR-0033 §2.1).
  - Entitlements la consume y sube su generación.
  - El control-plane sube la de sus lectores.
  - `auth` borra el principal en caché de los miembros mientras el principal lleve la copia derivada de
    la suscripción. Cuando esa copia desaparezca (M6), se borra el consumidor.
- **Doble camino, idempotente.** Hay dos caminos para entregar, y son la misma entrega (ADR-0033 §3):
  - **Rápido:** los consumidores de invalidación son de fase `after-commit`. Corren en el despacho
    inmediato, antes de que termine la petición que escribió. Así, un pago se nota en la petición
    siguiente, como hoy.
  - **Duradero:** el outbox entrega el mismo evento al menos una vez, aunque el proceso caiga entre el
    commit y la publicación.

  El inbox deduplica, y repetir una invalidación tampoco tendría efecto: la doble entrega es inocua.
- **El esquema del evento vive en `libs/shared/types`.** `auth` no depende del control-plane (guía 16 §4.4).
- El TTL (60 s; 15 s en la colocación) es solo una red de seguridad (guía 16 §5.6).
- Nunca se cachea un contador de cuota.

### 7. Política de fallo

| Clase | Instantánea desactualizada | Ninguna instantánea |
| --- | --- | --- |
| `core` | Última conocida, sin límite de antigüedad | **Deniega** y alerta |
| `standard` | Última conocida hasta 72 h | **Deniega** y alerta |
| `costly` | Última conocida hasta 1 h | **Deniega** con `snapshot_unavailable` |

- En la etapa A las lecturas son síncronas y no hay instantánea. Una lectura que falla deniega
  (`snapshot_unavailable`) y alerta, como hoy.
- La clase solo cambia decisiones en la etapa B. Es un dato del catálogo de cada feature y de cada límite.

### 8. Decisiones con efecto comercial

Ninguna cambia lo que un cliente tiene hoy. Cada una hace explícito como dato lo que hoy está implícito
en el código, para que un cambio futuro se publique como una versión de plan nueva y no como un cambio de
código.

1. **Ámbito de cada cuota: un dato de cada límite de la versión de plan**, `scope = legal_entity | subscription`.
   - La versión 1 de los planes actuales usa `legal_entity`: es lo que se cobra y se aplica hoy.
   - Las claves de usage incluyen además el producto (corrección 5).
   - Pasar a `subscription` es publicar una versión nueva. Por la inmutabilidad de las versiones, solo
     afecta a quien se suscriba a ella.
2. **Suscripciones sin plan.** Se resuelven antes de exigir `planVersionId NOT NULL`, en una migración
   que se niega a añadir la restricción mientras quede alguna:
   - **Si tienen suscripción del proveedor**, el plan es el del precio que se le cobra. Es la misma regla
     que ya aplica el webhook: decide el precio, no el nombre que llevaba el checkout.
   - **Las que no se pueden resolver** siguen denegadas, como hoy. Aparecen en el informe de
     conciliación, y un operador les asigna plan con una acción auditada, con permiso propio y step-up.
   - Nadie gana derechos que no pagó, ni pierde los que pagó.
3. **Clases de fallo.**
   - `costly`: las nueve features de IA y el límite `ai_credits` (guía 16 §4.22).
   - `core`: `group_consolidation`, `enterprise_sso` y los demás límites (`invoices`, `users`,
     `customers`, `suppliers`, `journal_entries` y `subsidiaries`). Detener la facturación, el cierre
     consolidado o el inicio de sesión de una empresa por una instantánea vieja es peor que concederlos
     unas horas de más.
   - `standard` queda disponible para features futuras.
4. **Acuerdos y overrides.**
   - Cada fila existente de `saas_plans` se publica como versión 1 de su plan, incluidas las que no están
     en `SAAS_PLANS`.
   - Una suscripción en un plan fuera del catálogo aparece en el informe de conciliación y se convierte en
     plan del catálogo más override.
   - Desde entonces, un acuerdo con un cliente solo se registra como override: con caducidad, motivo,
     autor, permiso `subscriptions.override` y step-up. Nunca editando una versión.
5. **Medición de extensiones.** Es telemetría y se queda en `extensions`, con su retención. Si un plugin
   llega a cobrarse, lo facturable entra por `UsageRecorder` con una métrica nueva.

### 9. Asignación archivo por archivo

Rutas relativas a `saas/`. «Fase» es la fase de la guía 16 §4.5.5 en la que el archivo deja `saas/`.

| Archivo | Destino | Fase | Nota verificada |
| --- | --- | --- | --- |
| `contracts/entitlements.contract.ts` | `entitlements/contracts/entitlements.port.ts` | 1 | Se amplía con `TenantContext`, `Decision`, `limit` y `snapshot`; deja de reexportar internos. |
| `decorators/allow-inactive-subscription.decorator.ts` | `entitlements/contracts/` | 1 | Decorador público de solo metadatos; lo aplica el guard global (guía 16 §4.4, paso 3). |
| `decorators/plan-limit.decorator.ts` | `entitlements/contracts/requires-quota.decorator.ts` | 1 | `@RequiresQuota`. Lo usa `invoices.controller.ts` dos veces. |
| `guards/feature-flag.guard.ts` | `entitlements/guards/feature-entitlement.guard.ts` | 1 (decorador) · 3 (guard) | `@RequiresFeature` público y de solo metadatos (25 usos). El guard pasa a ser global, tras `ProductAccessGuard`: mismo orden efectivo que hoy. |
| `guards/plan-limit-check.guard.ts` | `entitlements/guards/quota.guard.ts` | 3 | Comprobación anticipada, global, tras el guard de features. No consume: el consumo atómico ocurre en la unidad de trabajo del negocio, que lo revierte si la operación falla (§4.5.3). |
| `guards/product-access.guard.ts` y su prueba | `entitlements/guards/` | 3 | Lee `SubscriptionReader` y las habilitaciones por contrato del control-plane. |
| `dto/plan-response.dto.ts` | `control-plane/catalog/dto/` | 4 | Catálogo público. |
| `entities/plan.entity.ts`, `plan-feature.entity.ts`, `plan-limit.entity.ts` | `control-plane/catalog/entities/` | 4 | Se convierten en plan y versión de plan inmutable; la tabla pasa al esquema del control-plane con expand/contract. |
| `entities/usage-metric.entity.ts` | `usage/` | 2 | Se divide en `usage_event` (solo inserción, particionada por mes, RLS por `tenant_id`) y `usage_counter`. |
| `enums/billing-period.enum.ts` | `control-plane/contracts/` | 1 | Lo importan ocho archivos de `auth` y `payment`. |
| `enums/quota-period.enum.ts` | `libs/shared/types` | 1 | Compartido con el cliente. |
| `enums/saas-resource.enum.ts` | `libs/shared/types` (`ResourceKey`) | 1 | Mismos valores. |
| `exceptions/saas-exception.ts` y su prueba | `EntitlementDeniedError` (entitlements) y `UsageError` (usage) | 1 (clases) · 3 (códigos) | Cambiar los códigos es un cambio de contrato de API (§7 de este ADR); se publica aparte. |
| `listeners/billing-notifications.listener.ts` | Contexto de notificaciones (guía 16 §4.11), en dos consumidores | 2 (cuota) · 4 (pago) | Se verificó que mezcla eventos de pago y de cuota. Lee destinatarios por `UserDirectory`, sin registrar `User` ni `Organization`. |
| `repositories/usage-metric.repository.ts` y su prueba | `usage/` (implementa `QuotaCounter`) | 2 | Mismo algoritmo atómico. |
| `utils/saas-cache-key.factory.ts` | `entitlements/` (interna) | 1 | El control-plane pasa a tener sus propias claves (§6). |
| `lifetime-quota.integration.spec.ts` | `usage/` | 2 | — |
| `plan-change.ts` | `control-plane/contracts/` (estado, motivos) y `control-plane/subscriptions/domain/` (ventana de impago) | 1 · 4 | La regla de impago la aplica el escritor (`SubscriptionsService`), no payment. |
| `plan-features.spec.ts`, `saas-entitlements.spec.ts` | `entitlements/` | 3 | La segunda pasa a ser la suite de contrato de `EntitlementsPort`. |
| `quota-window.ts` y su prueba | `usage/domain/` | 2 | Se añaden pruebas de propiedades (`fast-check`): bordes de mes, días 29 a 31 y bisiestos. |
| `saas.config.ts` | Catálogo (planes, precios, pruebas gratuitas) → `control-plane/catalog`; `GRACE_PERIOD_DAYS` → `control-plane/subscriptions`; `minorUnitFactor` → datos de referencia de moneda | 1 (lectores) · 4 (archivo) | Cada módulo valida su configuración al arrancar (guía 16 §4.23). Los nombres de las variables de entorno no cambian. |
| `saas.controller.ts` | `/plans` (catalog, fase 4), `/usage` (usage, fase 2), `/entitlements/me` (fase 3) | 2 a 4 | `/saas/*` siguen como alias con `Deprecation` y `Sunset` durante dos versiones y con métrica de uso. |
| `saas.module.ts` | Fachada; se elimina | 6 | Deja de ser `@Global()` y de registrar entidades ajenas. |
| `saas.service.ts` | Por método (§10) | 1 a 4 | — |
| `usage-report.spec.ts` | `usage/` | 2 | — |
| `usage-sources.ts` | Un `UsageSource` en cada dueño (`users`, `customers`, `suppliers`, `organizations`, `invoices`, `journal-entries`, `ai`) | 1 | Elimina el SQL sobre tablas ajenas. |

**Fuera de `saas/`:**

| Archivo | Destino | Fase |
| --- | --- | --- |
| `auth/plan-features.interceptor.ts` | Solo llama a `EntitlementsPort.snapshot()`; no lee el control-plane. | 3 |
| `control-plane/subscriptions/product-entitlements.reader.ts` | Implementa `SubscriptionReader`; con sus propias claves de caché. | 1 |
| `control-plane/placement/company-placement.reader.ts` | Con sus propias claves de caché. | 1 |
| `control-plane/entities/subscription.entity.ts` | `control-plane/subscriptions/entities/`; sin relación TypeORM hacia `Plan` (la clave foránea sigue en la base de datos). | 1 (relación) · 4 (archivo) |
| `organizations/entities/organization-subscription-history.entity.ts` | `control-plane/subscriptions/entities/subscription-history.entity.ts` | 4 |
| `organizations/entities/organization.entity.ts` | Pierde la relación `plan`: `Organization` deja de conocer `Plan` (guía 16 §4.4, paso 4). | 1 |
| `payment/billing-state.service.ts`, `billing-overview.ts` | Billing conserva los hechos de pago; la regla de estado va al escritor de la suscripción. | 1 (regla) · 4 |
| `payment/` (todo) | `control-plane/billing` | 4 |
| `extensions/services/billing.service.ts` | Se renombra como informe de telemetría (`metering-report`). | 5 |
| `common/database/testing/subscriptions.ts` | `control-plane/subscriptions/testing/` | 4 |
| `docs/.../suscripcion-saas.md`, `saas-payment.md` | Se actualizan. | 6 |

### 10. Asignación de `SaasService` por método

| Método | Llamadores fuera de `saas/` | Destino | Contrato |
| --- | --- | --- | --- |
| `onModuleInit`, `seedPlans` | — (arranque) | Catálogo | — (fase 4: publicación de versiones) |
| `getPlans` | `auth-registration.controller.ts:162`, `:312`; `payment.controller.ts:70` | Catálogo | `PlanCatalog.activePlans` |
| `getPlansForCountry` | `saas.controller.ts` | Catálogo | `PlanCatalog.quote` |
| `annualPriceFor`, `priceFor`, `baseCurrency`, `currencyForCountry`, `priceIdFor` (estáticos) | `billing-overview.ts:18`, `:24`; `stripe-payment.adapter.ts:63`, `:328`; `auth-registration.controller.ts:206` | Catálogo | `PlanCatalog` (precios por moneda y precio del proveedor) |
| `getPlanBySlug` | `simulated-payment.adapter.ts:165` | Catálogo | `PlanCatalog.planBySlug` |
| `planForPrice` | `stripe-payment.adapter.ts:310`, `:971`, `:990` | Catálogo | `PlanCatalog.planForPrice` |
| `clearOrganizationCache` | `organizations.service.ts:308`, `simulated-payment.adapter.ts:191`, `stripe-payment.adapter.ts:941` | Desaparece | `CommercialStateChanged` al confirmar (§6) |
| `consume` | `ai/gateway/ai-gateway.service.ts` (por el puerto) | Entitlements + usage | `EntitlementsPort.consume` |
| `enforceLimit(manager, …)` | `customers.service.ts:140`, `invoices.service.ts:556`, `journal-entries.service.ts:147`, `organizations.service.ts:287`, `:353`, `suppliers.service.ts:113`, `organization-invitations.service.ts:207`, `users.service.ts:966` | Entitlements + usage | `EntitlementsPort.consume`, en la unidad de trabajo |
| `checkFeature` | 15 archivos de `ai`, `collections`, `accounts-payable`, `procurement` y `reconciliation` (por el puerto) | Entitlements | `EntitlementsPort.check` |
| `features` | `auth/plan-features.interceptor.ts` | Entitlements | `EntitlementsPort.snapshot` |
| `quota` | `ai/ai.controller.ts` | Entitlements | `EntitlementsPort.limit` |
| `checkLimit` | `plan-limit-check.guard.ts` | Entitlements | Interno del guard de cuota |
| `getUsage` | `saas.controller.ts` | Usage (consumo) + entitlements (límites) | `UsageReader` y `EntitlementsPort.limit` |
| `getPeriodKey`, `quotaWindow`, `effectiveEnd` | — | Usage (`domain/`) | Interno |
| `enforceLifetimeLimit`, `countExisting`, `countedUsage` | — | Usage | `UsageSource` de cada dueño |
| `emitLimitReachedEvent`, `emitLimitWarningEvent` | — | Entitlements | Evento `QuotaThresholdReached` (`quota.threshold-reached`; 80 % y 100 %), por el outbox |

### 11. Orden de ejecución

La guía 16 §6 ponía la monetización (paso 6) después de los pasos 1 a 5. El responsable del producto
pidió empezar por `saas`. Se empieza por `saas`, sin saltarse ninguna dependencia real:

1. **Este ADR, [ADR-0033](0033-outbox-inbox-y-unidad-de-trabajo.md) y [ADR-0039](0039-reglas-de-frontera-revisadas.md).**
   Son las decisiones de las que depende el frente.
2. **Unidad de trabajo, outbox e inbox** (guía 16 §4.1). Sin ellos, el contrato de cuota llevaría
   `manager` y la invalidación sería un deber de cada llamador.
3. **`Organization` sin `Plan`** (guía 16 §4.4, paso 4). Entitlements lee el plan y el periodo de la
   suscripción del control-plane, no de la copia derivada.
4. **Fases 1 a 6 de la guía 16 §4.5.5**, en orden. La etapa B (fase 7) espera a que el outbox esté en
   producción.

Las condiciones de salida que piden tiempo en producción no se acortan: siete días de conciliación en la
fase 2 y catorce en modo sombra en la fase 3. Cada fase se despliega sola y se revierte cambiando
`ENTITLEMENTS_ENGINE` o desplegando la versión anterior.

## Alternativas descartadas

| Alternativa | Por qué no |
| --- | --- |
| Tres módulos dentro de `saas/` (propuesta original) | Duplica `control-plane/subscriptions` y deja fuera a auth, payment y extensions. |
| Un módulo `saas` con subcarpetas `entitlements/` y `usage/` | Las subcarpetas no impiden dependencias cruzadas, y el verificador no ve sus contratos como públicos. |
| Servicios desplegados aparte | Contradice el ADR-0003 y pone la red en el camino crítico sin una necesidad medida. |
| Proveedor externo de entitlements | Dependencia crítica externa en cada petición, y datos duplicados con el proveedor de pago y el control-plane. |
| Contrato de cuota con `manager` mientras no hay unidad de trabajo | Cada llamador se tocaría dos veces y la forma del contrato cambiaría (ADR-0026, punto 3). |
| Invalidación en el mismo proceso, sin outbox | Si el proceso cae entre el commit y la publicación, la caché queda vieja hasta el TTL. El doble camino de §6 cubre ese caso sin perder inmediatez. |
| Reagrupar `MODULE_OF_FOLDER` (hoy `PRODUCT_MODULE_OF_FOLDER`) para separar las carpetas | Esos valores son también los módulos de producto (`@InModule`). La frontera por carpeta y el mapa de contextos (ADR-0039) separan las dos cosas. |

## Consecuencias

- **Habrá más módulos y más contratos.** Cada uno responde a una sola pregunta, y su frontera se
  comprueba en CI.
- **Es un cambio de API, y se publica aparte (fase 3).** Los códigos de error estables que lo forman son:
  - `ENTITLEMENT_REQUIRED` (403);
  - `PRODUCT_NOT_ENABLED` (403);
  - `QUOTA_EXCEEDED` (403);
  - `SUBSCRIPTION_INACTIVE` (402).

  El cliente se adapta en el mismo frente. Hoy se responden `SAAS_LIMIT_REACHED`,
  `SAAS_FEATURE_NOT_ENABLED`, `SAAS_PLAN_NOT_FOUND`, `saas.subscription_suspended` (403) y
  `saas.subscription_required`.
- **Diferencias esperadas en el modo sombra:**
  - el código y el estado HTTP de una suscripción inactiva;
  - las decisiones que cambie la máquina de estados de la fase 4.

  El criterio es «cero diferencias **no esperadas** durante 14 días».
- **Todo endpoint declara `@RequiresFeature`, `@RequiresQuota` o `@AvailableOnAllPlans`.** Lo comprueba
  `entitlement-coverage.mjs`, desde la fase 1.

## Estado en el código

- **Hecho:**
  - la frontera por carpeta para `saas`, `control-plane` y `payment` (`FOLDER_BOUNDARIES` en
    `tools/verify/module-boundaries.config.mjs`, ADR-0039);
  - la línea base inicial de esas reglas: 115 imports internos (88 en código y 27 en pruebas) y 35
    dependencias prohibidas (26 y 9).
- **Pendiente:** todo lo demás, en el orden de §11.

## Cómo se verifica

- **`npm run verify:boundaries`:**
  - ningún import interno de `saas/`, `entitlements/`, `usage/` ni `control-plane/` desde fuera;
  - el control-plane y payment no importan módulos de celda.
- **`verify:subscription-writes`:** un solo escritor de suscripciones, overrides e historial.
- **`verify:product-scope`**, y desde la fase 1 **`entitlement-coverage.mjs`**.
- **Pruebas (guía 16 §5.8):**
  - contrato de cada puerto contra la implementación real y contra su fake;
  - concurrencia: 200 consumos con límite 100 aceptan exactamente 100;
  - propiedades de las ventanas;
  - invalidación: una suscripción que cambia se nota en la petición siguiente, también si el proceso cae
    entre el commit y la publicación (ADR-0033).
