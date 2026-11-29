# Glosario

El vocabulario del negocio es el de la línea base. Donde el código usa un nombre histórico distinto,
esta tabla es la correspondencia oficial y **no se renombra lo que funciona**: renombrar columnas
que llevan la política de aislamiento no aporta ninguna capacidad y arriesga la que más importa.

| Término | Definición | Nombre físico (esquema y código) |
|---|---|---|
| **Organization** | El cliente o grupo empresarial que contrata VIRTEX: firma el contrato, paga, administra miembros y productos | `control_plane.subscriber_organizations`, entidad `SubscriberOrganization`, con sus miembros en `control_plane.organization_members` (ADR-0005). Nunca `organizations`, que ya designa a la empresa legal. En pantalla, «organización» |
| **Tenant** | El límite técnico de aislamiento: dónde viven los datos (celda, región), con qué nivel de aislamiento (pool, bridge, silo) y bajo qué residencia | `control_plane.tenants`, entidad `Tenant`; cada empresa legal lo nombra en `organizations.tenant_id`. En pantalla, «espacio de datos» |
| **Legal Entity** (empresa legal) | La persona jurídica que opera: tiene identificación fiscal, libros, moneda funcional, numeración fiscal y perfil tributario | **Existente**: tabla `organizations`, entidad `Organization`, columna `organization_id` en cada tabla de negocio, cabecera `x-virtex-organization`, ajuste `app.current_organization` de la RLS. Nombre histórico; su significado es «empresa legal» |
| **Branch** (sucursal) | Unidad operativa de una empresa legal: tienda, almacén, establecimiento, punto de emisión | Existente: `branches`, `user_branch_access` |
| **Workspace** | El portal central (`app.virtex.com`) donde una persona ve sus organizaciones, empresas y productos | Aplicación nueva (ADR-0014). No confundir con `user_workspaces`, que guarda la disposición de pestañas de un usuario |
| **Producto** | Lo que se contrata: la suite VIRTEX ERP de hoy y los doce productos verticales (VIRTEX Retail, Trade, Food…) | `PRODUCT_CODES` (`@virtex/shared/types`), `control_plane.products` (ciclo de vida) y `PRODUCT_DEFINITIONS` (módulos y capacidades requeridas); entidad `CatalogProduct` (ADR-0014) |
| **Producto vertical** | Un producto que resuelve la operación completa de una industria (Retail, Trade, Food, Factory, Build, Estate, Stay, Logistics, Auto, Health, Agro, Pharma), con módulo de dominio y aplicación propios, sobre las capacidades compartidas | `VERTICAL_PRODUCT_CODES` (`@virtex/shared/types`); [15](15-productos-verticales.md), ADR-0025 |
| **Capacidad compartida** | Lo que más de un producto necesita (lotes, agenda, órdenes de trabajo…), construido una vez en su módulo dueño. Su estado (disponible, parcial, falta) decide si un vertical puede estar disponible en general | `SHARED_CAPABILITIES` (`control-plane/catalog/shared-capabilities.ts`); matriz en [15 §4](15-productos-verticales.md) |
| **Módulo** | Una capacidad de negocio dentro de la plataforma, con datos, contratos y permisos propios (Contabilidad, Inventario…) | Contexto acotado: carpeta de `apps/backend/api/src/app/` mapeada en `module-boundaries.config.mjs` |
| **Dominio** | Agrupación de contextos acotados con un mismo propósito de negocio (Finance agrupa contabilidad, tesorería y presupuestos) | [03](03-dominios-y-contextos.md) |
| **Licencia** | El derecho de una organización a usar un producto o módulo, con su plan y sus límites | La suscripción de la organización (`control_plane.subscriptions`), con el plan de su producto (`saas_plans.product_code`, `saas_plan_features`, `saas_plan_limits`) y la habilitación de cada empresa (ADR-0005) |
| **Suscripción** | Lo que una organización contrata: un producto con un plan, su estado ante el proveedor de pago, su período y su ventana de gracia. Un grupo facturado por su matriz es una suscripción, no una copia por empresa | `control_plane.subscriptions`, entidad `Subscription`; la escribe solo `SubscriptionsService`. Las columnas de suscripción de `organizations` son derivadas hasta M6 |
| **Habilitación** | Bajo qué suscripción trabaja una empresa para un producto: una por producto, siempre de su propia organización | `control_plane.product_enablements`, entidad `ProductEnablement` |
| **Celda** (deployment stamp) | Una instalación completa de VIRTEX (aplicaciones, base de datos, caché, archivos, copias) con capacidad y límites definidos | ADR-0011 |
| **Plano de control** | El servicio global que conoce organizaciones, tenants, suscripciones, regiones y dónde vive cada tenant | ADR-0011; en la etapa de monolito, el esquema `control_plane` de la misma base |
| **Paquete de país** | Las reglas de un mercado: impuestos, documentos, facturación electrónica, nómina, contabilidad, declaraciones, formatos | `apps/backend/api/src/app/markets/<cc>` |
| **Evento de dominio** | Un hecho que ocurrió dentro de un contexto, significativo para él | ADR-0009 |
| **Evento de integración** | Un hecho publicado para otros contextos o para fuera, con contrato versionado | `contracts/business-events` (hoy); outbox (destino) |
| **Puerta** (gate) | Una verificación automática que falla la integración continua | Scripts `verify:*`, `check:*`, `lint:*` de `package.json`, en `.github/workflows/ci.yml` |
