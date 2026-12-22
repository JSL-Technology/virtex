# 01 · Contexto y contenedores (modelo C4)

Tres niveles del modelo C4: contexto del sistema, contenedores y componentes del backend. Cada nivel
se muestra **hoy** (medido en el repositorio) y en su **destino**. Los diagramas son Mermaid y se
mantienen en este archivo: un diagrama que vive fuera del repositorio deja de coincidir con el código.

## Nivel 1 — Contexto del sistema

```mermaid
flowchart LR
  subgraph Personas
    U1["Personal de la empresa cliente<br/>(cajero, vendedor, contador,<br/>administrador, auditor)"]
    U2["Administrador de la organización<br/>(contrato, miembros, productos)"]
    U3["Operador y soporte de VIRTEX<br/>(acceso con consentimiento)"]
    U4["Desarrollador de integraciones<br/>y extensiones"]
  end
  V(["VIRTEX<br/>plataforma SaaS multiempresa,<br/>multipaís y multiproducto"])
  subgraph Sistemas externos
    A["Autoridades fiscales<br/>DGII, SAT, DIAN, SUNAT, SII, AFIP, SEFAZ…"]
    B["Bancos y adquirentes<br/>(extractos, pagos, tarjetas)"]
    P["Proveedor de cobro SaaS"]
    I["Proveedores de identidad<br/>de los clientes (OIDC, SAML)"]
    M["Correo, SMS y notificaciones"]
    R["Publicadores de tasas oficiales<br/>e índices de precios"]
    E["Extensiones e integraciones<br/>de terceros"]
  end
  U1 --> V
  U2 --> V
  U3 --> V
  U4 --> V
  V <--> A
  V <--> B
  V <--> P
  V <--> I
  V --> M
  R --> V
  V <--> E
```

En este entorno todo efecto externo está apagado (`EXTERNAL_EFFECTS=none`): la transmisión fiscal,
los cobros y la lectura de tasas oficiales se ejercitan con dobles de prueba.

## Nivel 2 — Contenedores

### Hoy

```mermaid
flowchart TB
  subgraph Navegador y escritorio
    CW["client-web<br/>Angular · ERP completo<br/>apps/core/client-web"]
    POS["pos<br/>Angular · punto de venta en /pos/<br/>apps/pos"]
    DSK["desktop<br/>Electron · empaqueta el POS<br/>apps/desktop"]
  end
  API["api<br/>NestJS (Fastify) · un proceso<br/>79 carpetas de dominio · REST /api/v1 · OpenAPI<br/>colas y tareas programadas en el mismo despliegue"]
  AIE["ai-engine<br/>Python · rol de base propio<br/>apps/ai-engine"]
  PG[("PostgreSQL 16<br/>242 tablas · FORCE RLS<br/>rol virtex_app")]
  RD[("Redis<br/>caché, BullMQ,<br/>bloqueos de tareas")]
  OBJ[("Almacenamiento de objetos<br/>estrategia S3")]
  CW -->|"mismo origen, cookies de host"| API
  POS -->|"mismo origen"| API
  DSK --> API
  API --> PG
  API --> RD
  API --> OBJ
  AIE --> PG
  API --> AIE
```

Un solo origen sirve la API y los clientes (`docs/DEPLOYMENT.md` §4): la sesión es una cookie de host
y el POS la comparte porque vive en `/pos/`. No hay infraestructura como código, ni CD, ni
observabilidad distribuida.

### Destino

```mermaid
flowchart TB
  subgraph Global["Plano de control global"]
    CP["control-plane<br/>organizaciones, tenants, suscripciones,<br/>licencias, catálogo de productos y regiones,<br/>ubicación de cada tenant"]
    IDP["Identity Provider OIDC<br/>auth.virtex.com<br/>(proveedor por decidir, detrás del puerto)"]
    EDGE["Borde global<br/>DNS, CDN, WAF,<br/>enrutamiento a la celda del tenant"]
    CPDB[("Base del plano de control")]
    CP --> CPDB
  end
  subgraph Apps["Aplicaciones (sitios estáticos)"]
    WS["app.virtex.com<br/>Workspace"]
    RT["retail.virtex.com<br/>VIRTEX Retail + POS"]
    TR["trade.virtex.com · food.virtex.com · …"]
    DEV["developers.virtex.com<br/>portal de integradores"]
  end
  subgraph Cell["Celda (una por región y capacidad; pool, bridge o silo)"]
    CAPI["api<br/>monolito modular NestJS"]
    WRK["workers<br/>la misma imagen: colas,<br/>relay del outbox, tareas"]
    CPG[("PostgreSQL<br/>RLS por empresa legal<br/>réplicas y recuperación puntual")]
    CRD[("Redis")]
    COBJ[("Objetos")]
    CBK[("Copias inmutables<br/>en otra región")]
    CAPI --> CPG
    WRK --> CPG
    CAPI --> CRD
    WRK --> CRD
    CAPI --> COBJ
    CPG --> CBK
  end
  subgraph Data["Plataforma de datos"]
    DWH[("Almacén analítico<br/>fuera de la transaccional")]
  end
  OBS["Observabilidad<br/>OpenTelemetry: trazas, métricas, registros,<br/>SLO y alertas"]
  WS --> EDGE
  RT --> EDGE
  TR --> EDGE
  DEV --> EDGE
  EDGE --> IDP
  EDGE --> CAPI
  CAPI -->|"ubicación, licencias"| CP
  IDP --> CP
  CPG -->|"captura de cambios"| DWH
  CAPI -.-> OBS
  WRK -.-> OBS
  CP -.-> OBS
```

Reglas del destino:

- **Las aplicaciones no comparten cookies entre subdominios.** Cada una es cliente OIDC del IdP y
  tiene su sesión de host; el SSO lo da el IdP, no una cookie de dominio padre (ADR-0006).
- **La celda es la unidad de falla.** Una incidencia en una celda no alcanza a los tenants de otra.
  El plano de control no está en el camino de cada petición: la celda guarda en caché la ubicación
  y las licencias y sigue operando si el plano de control cae (ADR-0011).
- **Una imagen, varios procesos.** La API y los workers son el mismo artefacto con distinto punto de
  entrada; se escalan por separado sin dejar de ser un monolito modular (ADR-0003).

## Nivel 3 — Componentes del backend

Los dominios del monolito y las relaciones permitidas. El detalle de cada contexto y su propiedad
de datos está en [03](03-dominios-y-contextos.md).

```mermaid
flowchart TB
  subgraph PLAT["Platform"]
    IDN["Identity<br/>auth, users, roles"]
    TEN["Tenancy<br/>organizations, branches,<br/>control_plane (nuevo)"]
    SUB["Subscriptions y Licensing<br/>saas, payment"]
    AUD["Audit"]
    MKT["Marketplace<br/>extensions"]
    WFL["Workflow, documents,<br/>notifications, data-transfer"]
  end
  subgraph FIN["Finance"]
    ACC["Accounting<br/>journal-entries, chart-of-accounts,<br/>financial-reporting, fixed-assets,<br/>consolidation, intercompany, dimensions"]
    TRS["Treasury<br/>treasury, reconciliation"]
    BUD["Budgets"]
  end
  subgraph OPS["Operaciones"]
    SAL["Sales<br/>invoices, customers, collections,<br/>price-lists, einvoicing"]
    PRC["Procurement<br/>procurement, accounts-payable, suppliers"]
    INV["Inventory<br/>inventory, supply-chain,<br/>units-of-measure, manufacturing"]
    HR["People<br/>payroll, hcm"]
  end
  RET["Retail (vertical)<br/>pos y lo que se construye en la fase 3"]
  LOC["Localization<br/>markets/&lt;cc&gt;, taxes, localization"]
  RPT["Analytics y Reporting"]
  AI["Intelligence (ai)"]
  CTR{{"contracts/<br/>registros, puertos, eventos"}}
  INF["Infrastructure y adapters<br/>database, cache, queues, storage,<br/>mail, metrics, search, currencies"]
  RET --> SAL
  RET --> INV
  SAL --> INV
  PRC --> INV
  SAL --> CTR
  PRC --> CTR
  INV --> CTR
  HR --> CTR
  ACC --> CTR
  CTR -.->|"implementan"| ACC
  FIN --> LOC
  OPS --> LOC
  RPT --> CTR
  AI --> CTR
  PLAT --> INF
  FIN --> INF
  OPS --> INF
```

La dirección es la que fija `CONTEXT_DEPENDENCIES` en `tools/verify/module-boundaries.config.mjs`, contexto
por contexto ([03 §3](03-dominios-y-contextos.md)): **el libro mayor no depende de ningún módulo operativo**.
Los operativos contabilizan llamando a un contrato de `contracts/` que Contabilidad implementa (por ejemplo
`LedgerPostingRegistry` o `PeriodGateRegistry`), dentro de la misma unidad de trabajo, y nunca a su interior.
