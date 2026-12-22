/**
 * Quién es dueño de qué, y quién puede depender de quién.
 *
 * ## Por qué este archivo existe
 *
 * La auditoría de septiembre de 2026 (`docs/auditorias/2026-09-SEPARACION-MODULAR-BACKEND-FRONTEND.md`)
 * midió 514 aristas de import entre las carpetas de dominio del backend, 56 ciclos de dos nodos y
 * 57 registros `TypeOrmModule.forFeature` sobre entidades de otro dueño. Ninguna de esas cifras es
 * un accidente: `@nx/enforce-module-boundaries` está instalado y configurado como no-op
 * (`'*' -> ['*']`), y las carpetas viven dentro de una sola aplicación Nx, así que la herramienta
 * no podría verlas aunque estuviera configurada.
 *
 * Una frontera que no se puede verificar no es una frontera. Este archivo la declara y
 * `module-boundaries.mjs` la comprueba.
 *
 * ## Dos mapas, dos preguntas (ADR-0039 §1)
 *
 * - `PRODUCT_MODULE_OF_FOLDER`: qué producto ejecuta el código de una carpeta. Es lo que declara cada
 *   controlador con `@InModule`. No interviene en ninguna regla de frontera.
 * - `CONTEXT_OF_FOLDER`: a qué contexto acotado pertenece. Es lo que miden las reglas de grupo.
 *
 * Los dos son exactos: el verificador falla si una carpeta de primer nivel falta en alguno, para que
 * ninguna entre sin dueño declarado, y si una entrada nombra una carpeta que no existe, para que el
 * mapa no describa un árbol que ya no es.
 *
 * ## El grafo es un DAG, y describe el destino
 *
 * `CONTEXT_DEPENDENCIES` no describe el código de hoy, sino el de llegada: lo que hoy no cabe en él está
 * en el baseline, y solo baja. Un ciclo en el destino es un error de configuración, no una violación. Las
 * carpetas de la plataforma tienen su propio grafo, `PLATFORM_DEPENDENCIES`, con las mismas reglas.
 *
 * La dirección que más importa es la del libro mayor. `ledger` no depende de ningún contexto operativo.
 * Los operativos contabilizan por su puerto síncrono, dentro de la misma unidad de trabajo: el
 * documento y su asiento se confirman juntos o no se confirma ninguno (guía 16 §4.2, ADR-0033).
 *
 * ## `currencies` es datos de referencia, no tesorería
 *
 * El maestro de monedas y tasas de cambio lo leen el libro mayor, ventas, compras, inventario y los
 * informes por igual. Si fuera de `tesoreria`, `ledger` tendría que depender de ella y ella de `ledger`:
 * un ciclo creado por una decisión de catálogo. Es `plataforma`. La *revaluación* por diferencia
 * cambiaria sí es del libro mayor, y está en `accounting/services/currency-revaluation.service.ts`.
 */

/**
 * Carpeta de `apps/backend/api/src/app/` → módulo de producto (ADR-0025).
 *
 * Es el módulo que declara cada controlador con `@InModule` (`verify:product-scope`) y sobre el que
 * corren las definiciones de producto (`PRODUCT_DEFINITIONS`).
 */
export const PRODUCT_MODULE_OF_FOLDER = {
  // ── Registro / Login / Usuarios ───────────────────────────────────────────────────────────────
  auth: 'identidad',
  users: 'identidad',
  roles: 'identidad',
  organizations: 'identidad',
  // El plano de control: el cliente que contrata, sus tenants y su celda (ADR-0005, ADR-0011).
  'control-plane': 'identidad',
  saas: 'identidad',
  payment: 'identidad',
  geo: 'identidad',
  legal: 'identidad',

  // ── Contabilidad ──────────────────────────────────────────────────────────────────────────────
  accounting: 'contabilidad',
  'journal-entries': 'contabilidad',
  'chart-of-accounts': 'contabilidad',
  'financial-reporting': 'contabilidad',
  consolidation: 'contabilidad',
  intercompany: 'contabilidad',
  'fixed-assets': 'contabilidad',
  dimensions: 'contabilidad',

  // ── Finanzas y Tesorería ──────────────────────────────────────────────────────────────────────
  treasury: 'finanzas',
  reconciliation: 'finanzas',
  budgets: 'finanzas',

  // ── Ventas / Facturación ──────────────────────────────────────────────────────────────────────
  invoices: 'ventas',
  sales: 'ventas',
  customers: 'ventas',
  collections: 'ventas',
  pos: 'ventas',
  'price-lists': 'ventas',
  einvoicing: 'ventas',
  compliance: 'ventas',
  'customer-service': 'ventas',

  // ── Compras / Proveedores ─────────────────────────────────────────────────────────────────────
  procurement: 'compras',
  'accounts-payable': 'compras',
  suppliers: 'compras',

  // ── Inventario ────────────────────────────────────────────────────────────────────────────────
  inventory: 'inventario',
  'supply-chain': 'inventario',
  'units-of-measure': 'inventario',
  manufacturing: 'inventario',

  // ── RR.HH. / Nómina ───────────────────────────────────────────────────────────────────────────
  payroll: 'rrhh',
  hcm: 'rrhh',

  // ── Reportes ──────────────────────────────────────────────────────────────────────────────────
  reports: 'reportes',
  'analytical-reporting': 'reportes',
  bi: 'reportes',
  dashboard: 'reportes',
  overview: 'reportes',
  datasheets: 'reportes',
  'my-work': 'reportes',
  // SAP's «Mapa de relaciones»: a cross-module read of the document chain. Owns no tables and
  // imports no domain — reaches document links through the global DataSource and TypeORM metadata.
  'relationship-map': 'reportes',

  ai: 'inteligencia',

  // ── Configuración / Administración ────────────────────────────────────────────────────────────
  localization: 'configuracion',
  taxes: 'configuracion',
  extensions: 'configuracion',
  workflows: 'configuracion',
  // The SAP-style Business Workflow engine (process designer + runtime). Owns its own tables and
  // reaches operational modules only through its action registry and trigger service — never by import.
  'workflow-engine': 'configuracion',
  audit: 'configuracion',
  documents: 'configuracion',
  notifications: 'configuracion',
  'push-notifications': 'configuracion',
  projects: 'configuracion',
  // Moves files in and out; each domain offers its datasets through `contracts/data-transfer`, so
  // this module depends on none of them.
  'data-transfer': 'configuracion',
  // Receives mail at each company's addresses and hands it to the module registered for its purpose
  // (contracts/inbound-mail); it imports no domain.
  'inbound-mail': 'configuracion',

  // ── Plataforma (infraestructura; no depende de ningún módulo de negocio) ───────────────────────
  common: 'plataforma',
  shared: 'plataforma',
  contracts: 'plataforma',
  security: 'plataforma',
  i18n: 'plataforma',
  core: 'plataforma',
  cache: 'plataforma',
  queues: 'plataforma',
  websockets: 'plataforma',
  mail: 'plataforma',
  search: 'plataforma',
  health: 'plataforma',
  metrics: 'plataforma',
  storage: 'plataforma',
  config: 'plataforma',
  database: 'plataforma',
  currencies: 'plataforma',
  // Los paquetes de mercado (docs/ARQUITECTURA_MERCADOS.md): lo que distingue a cada país, con la
  // misma estructura en todos. Son datos de referencia que lee todo el mundo —incluidas las
  // migraciones y el seed de aprovisionamiento—, así que son plataforma y no dependen de ningún
  // módulo de negocio. Que nadie fuera de `markets/` importe un paquete concreto lo comprueba
  // `verify:country-neutrality`.
  markets: 'plataforma',
};

/**
 * Carpeta de `apps/backend/api/src/app/` → contexto acotado (ADR-0039 §2).
 *
 * Es la columna «Contexto destino» de la guía 16 §4.0 para cada carpeta tal como existe hoy. Una
 * carpeta que se va a dividir está en el contexto de su parte principal hasta que su frente la divida
 * (`localization`, `audit`), y una que desaparece, en el de quien la absorbe (`workflows`, `core`). Quien
 * decide otro contexto para una carpeta cambia este mapa y el DAG en el mismo commit.
 */
export const CONTEXT_OF_FOLDER = {
  // ── Plataforma: no depende de ningún otro contexto ────────────────────────────────────────────
  common: 'plataforma',
  shared: 'plataforma',
  contracts: 'plataforma',
  // Se elimina: su único archivo es del libro mayor (guía 16 §4.7).
  core: 'plataforma',
  security: 'plataforma',
  i18n: 'plataforma',
  config: 'plataforma',
  currencies: 'plataforma',
  // Los paquetes de mercado (docs/ARQUITECTURA_MERCADOS.md): datos de referencia por país que leen
  // todos, incluidas las migraciones y el aprovisionamiento. Que nadie fuera de `markets/` importe un
  // paquete concreto lo comprueba `verify:country-neutrality`.
  markets: 'plataforma',
  geo: 'plataforma',
  cache: 'plataforma',
  queues: 'plataforma',
  websockets: 'plataforma',
  mail: 'plataforma',
  search: 'plataforma',
  health: 'plataforma',
  metrics: 'plataforma',
  storage: 'plataforma',
  database: 'plataforma',
  // El rastro de auditoría. Los ajustes propuestos por auditores (`audit/adjustments`) van a `ledger`
  // cuando su frente los separe (guía 16 §4.18).
  audit: 'plataforma',

  // ── Quién contrata, qué puede usar y quién es ─────────────────────────────────────────────────
  'control-plane': 'control-plane',
  payment: 'control-plane',
  legal: 'control-plane',
  // Se disuelve en `entitlements` y `usage`, del mismo contexto (ADR-0031 §2).
  saas: 'monetizacion',
  auth: 'identidad',
  users: 'identidad',
  roles: 'identidad',
  organizations: 'identidad',

  // ── Colaboración y extensiones ────────────────────────────────────────────────────────────────
  'workflow-engine': 'colaboracion',
  workflows: 'colaboracion',
  documents: 'colaboracion',
  notifications: 'colaboracion',
  'push-notifications': 'colaboracion',
  'my-work': 'colaboracion',
  extensions: 'extensiones',

  // ── El libro mayor y sus vecinos ──────────────────────────────────────────────────────────────
  accounting: 'ledger',
  'journal-entries': 'ledger',
  'chart-of-accounts': 'ledger',
  dimensions: 'ledger',
  'financial-reporting': 'ledger',
  budgets: 'presupuestos',
  consolidation: 'consolidacion',
  intercompany: 'intercompania',
  'fixed-assets': 'activos-fijos',
  treasury: 'tesoreria',
  reconciliation: 'tesoreria',

  // ── Fiscal ────────────────────────────────────────────────────────────────────────────────────
  einvoicing: 'fiscal',
  compliance: 'fiscal',
  taxes: 'fiscal',
  // Lo regional (formato e idioma) va a la plataforma cuando su frente lo separe (guía 16 §4.8).
  localization: 'fiscal',

  // ── Operación ─────────────────────────────────────────────────────────────────────────────────
  invoices: 'ventas',
  sales: 'ventas',
  customers: 'ventas',
  collections: 'ventas',
  pos: 'ventas',
  'price-lists': 'ventas',
  'customer-service': 'ventas',
  procurement: 'compras',
  suppliers: 'compras',
  'accounts-payable': 'compras',
  inventory: 'inventario',
  'supply-chain': 'inventario',
  'units-of-measure': 'inventario',
  manufacturing: 'produccion',
  hcm: 'rrhh',
  payroll: 'rrhh',
  projects: 'proyectos',

  // ── Lectura, inteligencia e integración ───────────────────────────────────────────────────────
  reports: 'lectura',
  'analytical-reporting': 'lectura',
  bi: 'lectura',
  dashboard: 'lectura',
  overview: 'lectura',
  datasheets: 'lectura',
  'relationship-map': 'lectura',
  ai: 'inteligencia',
  'data-transfer': 'integracion-de-datos',
  'inbound-mail': 'integracion-de-datos',
};

/** De lo que puede depender cualquier contexto de negocio: la «base» de ADR-0039 §2. */
const BASE = ['plataforma', 'identidad', 'monetizacion', 'colaboracion'];

/**
 * De qué contextos puede depender cada uno (ADR-0039 §2), y solo de lo que publican. **No es
 * transitivo**: lo que no está en la lista no se permite, aunque se alcance por otra vía.
 */
export const CONTEXT_DEPENDENCIES = {
  /** Infraestructura y datos de referencia. No conoce ningún otro contexto: esa es su definición. */
  plataforma: [],

  /** Global. Publica hechos (planes, suscripciones) y nunca consulta a la celda (ADR-0011, ADR-0031 §3). */
  'control-plane': ['plataforma'],

  /** Evalúa en la celda con lo que publica el control-plane. */
  monetizacion: ['plataforma', 'control-plane'],

  /** Los asientos de usuario se consumen contra el contrato de monetización, nunca contra el control-plane. */
  identidad: ['plataforma', 'monetizacion'],

  colaboracion: ['plataforma', 'identidad', 'monetizacion'],
  extensiones: BASE,

  /**
   * El libro mayor. Si esta lista crece con `ventas`, `compras` o `inventario`, la inversión de
   * dependencia se rompió.
   */
  ledger: BASE,

  /** Aplica el plan de cuentas de cada país llamando a `ledger`, no al revés (guía 16 §4.7). */
  fiscal: [...BASE, 'ledger'],

  presupuestos: [...BASE, 'ledger'],
  consolidacion: [...BASE, 'ledger'],
  intercompania: [...BASE, 'ledger'],
  'activos-fijos': [...BASE, 'ledger', 'fiscal'],

  /** Conciliar un extracto contra el mayor es una lectura legítima del mayor. */
  tesoreria: [...BASE, 'ledger'],

  ventas: [...BASE, 'ledger', 'fiscal', 'tesoreria', 'inventario'],
  compras: [...BASE, 'ledger', 'fiscal', 'tesoreria', 'inventario', 'presupuestos'],
  inventario: [...BASE, 'ledger'],
  produccion: [...BASE, 'ledger', 'inventario'],
  rrhh: [...BASE, 'ledger', 'fiscal', 'tesoreria'],
  proyectos: [...BASE, 'ledger', 'ventas', 'rrhh'],

  /**
   * Los informes tienen su propio modelo de lectura, alimentado por eventos (guía 16 §4.13). No leen
   * las tablas transaccionales de nadie: es la única forma de extraerlos sin arrastrar el resto.
   */
  lectura: BASE,

  /**
   * La plataforma de IA (docs/IA_PLAN_MAESTRO.md). Propone productos al catálogo por su puerto y escribe
   * tablas propias (`ai_*`). Lo que sugiere lo guarda una persona, por el módulo dueño.
   */
  inteligencia: [...BASE, 'inventario'],

  'integracion-de-datos': [...BASE, 'ledger', 'tesoreria', 'inventario', 'ventas', 'compras', 'rrhh'],
};

/**
 * Las piezas de construcción (ADR-0044 §1): código sin dueño de negocio, que se importa por ruta y corre
 * en el proceso y en la base de quien lo usa (`common/pipes/uuid-param.pipe`, `i18n/localized.exception`).
 *
 * `except` son las rutas de esas carpetas que sí son dominio, y salen de la plataforma (guía 16 §4.6).
 * Hasta entonces cuentan como el interior de cualquier carpeta. Quien encuentre otra la añade con su ADR.
 */
export const BUILDING_BLOCKS = {
  folders: ['common', 'config', 'contracts', 'i18n', 'security', 'shared'],
  except: ['shared/document-sequences', 'shared/fiscal-clock', 'shared/statements'],
};

/** El contexto que ordena sus carpetas por capas. */
export const PLATFORM_CONTEXT = 'plataforma';

/**
 * Las capas de la plataforma (ADR-0045 §2): de qué otras carpetas de ese contexto puede depender cada una.
 *
 * Es el contexto del que dependen todos, así que un ciclo entre sus carpetas los ata a todos, y las reglas de
 * grupo no lo ven. Como `CONTEXT_DEPENDENCIES`, describe el destino, es exacta y no es transitiva.
 *
 * Abajo, las piezas de construcción, cada una sobre las anteriores. Un contrato no conoce a quien lo
 * implementa: por eso `contracts` va debajo de `security` y de `shared`. Encima, los módulos, que usan las
 * piezas y, como mucho, otro módulo. `currencies` es uno de ellos, con su API y sus tareas programadas; el
 * catálogo de monedas que hoy usa `common` baja a `common`.
 */
export const PLATFORM_DEPENDENCIES = {
  config: [],
  i18n: [],
  common: ['config', 'i18n'],
  contracts: ['i18n', 'common'],
  // Datos de cada país: los leen los módulos, no las piezas de construcción.
  markets: ['config', 'i18n', 'common'],
  security: ['config', 'i18n', 'common', 'contracts'],
  shared: ['config', 'i18n', 'common', 'contracts', 'security'],

  cache: BUILDING_BLOCKS.folders,
  geo: BUILDING_BLOCKS.folders,
  health: BUILDING_BLOCKS.folders,
  mail: BUILDING_BLOCKS.folders,
  metrics: BUILDING_BLOCKS.folders,
  search: BUILDING_BLOCKS.folders,
  storage: BUILDING_BLOCKS.folders,
  currencies: [...BUILDING_BLOCKS.folders, 'markets'],
  // Las migraciones y las semillas leen los paquetes de mercado.
  database: [...BUILDING_BLOCKS.folders, 'markets'],
  audit: [...BUILDING_BLOCKS.folders, 'storage'],
  queues: [...BUILDING_BLOCKS.folders, 'cache'],
  websockets: [...BUILDING_BLOCKS.folders, 'cache'],
  // Desaparece cuando su único archivo pase al libro mayor (guía 16 §4.7).
  core: ['common'],
};

/**
 * Lo que una carpeta publica para todos (ADR-0044 §1). Todo lo demás es su interior: acoplarse a él es
 * acoplarse a algo que su dueño tiene derecho a cambiar sin avisar.
 *
 * Las expresiones se comparan con la ruta del import, que no lleva extensión (`auth/auth.module`).
 */
export const PUBLIC_SURFACE = [
  /** El índice raíz: el `exports` de la carpeta. */
  /^[^/]+(\/index)?$/,
  /** Su módulo de Nest. */
  /^[^/]+\/[^/]+\.module(\.ts)?$/,
  /** Lo que publica a propósito, por archivo o por el índice de la carpeta. */
  /^[^/]+\/(contracts|ports|events)(\/|$)/,
];

/**
 * El código de prueba (ADR-0046): lo que no se despliega. Sus violaciones van a claves aparte, con el sufijo
 * `:spec`, porque no cambian si un módulo se puede extraer. Producción no puede importarlo, y el verificador lo
 * comprueba: si no, bastaría mover un archivo a `testing/` para bajar la cuenta.
 */
export const TEST_FILES = [/\.spec\.ts$/, /\.testing\.ts$/, /(^|\/)testing\//];

/** Lo que una carpeta publica solo para el código de prueba: los dobles de su dueño, como `@nestjs/testing`. */
export const TESTING_SURFACE = [/^[^/]+\/([^/]+\.testing(\.ts)?$|testing(\/|$))/];

/**
 * La carpeta que crea y siembra el esquema: las migraciones y las semillas nombran las tablas de todos, porque ese
 * es su oficio (ADR-0045 §3).
 */
export const SCHEMA_FOLDER = 'database';

/**
 * Las tablas y las vistas que ninguna entidad declara: de quién son y por qué no la tienen (ADR-0045 §3). Las demás
 * son de la carpeta que las declara con `@Entity`, `@ViewEntity` o `@JoinTable`.
 *
 * `npm run verify:table-owners` compara el catálogo con una base recién migrada: aquí no falta ni sobra ninguna.
 * `requires` es la extensión de PostgreSQL sin la que su migración no la crea.
 */
export const TABLES_WITHOUT_ENTITY = [
  {
    owner: 'ai',
    reason: 'El contrato de lectura del motor de IA: vistas que él lee desde Python y que nadie escribe.',
    tables: [
      'ai_src_customer_payments', 'ai_src_customer_receipts', 'ai_src_daily_demand', 'ai_src_daily_prices',
      'ai_src_document_changes', 'ai_src_invoice_lines', 'ai_src_issued_invoices', 'ai_src_lead_times',
      'ai_src_organizations', 'ai_src_payroll_outflows', 'ai_src_pos_sales', 'ai_src_posted_bills',
      'ai_src_price_changes', 'ai_src_products', 'ai_src_purchase_order_lines', 'ai_src_purchase_orders',
      'ai_src_stock_daily_net', 'ai_src_stock_movements', 'ai_src_stock_on_hand', 'ai_src_vendor_settlements',
      'ai_src_warehouses',
    ],
  },
  {
    owner: 'ai',
    reason: 'Los vectores de las fotos de producto, que `ai/embeddings` lee y escribe por SQL donde la base los admite.',
    tables: ['product_embeddings'],
    requires: 'vector',
  },
  {
    owner: 'compliance',
    reason: 'Los años que cada país obliga a conservar un registro fiscal. La lee el disparador que impide borrarlo.',
    tables: ['fiscal_retention_policies'],
  },
  {
    owner: 'taxes',
    reason: 'Vienen del esquema inicial y ningún código las usa.',
    tables: ['tax_categories', 'tax_configurations', 'tax_rules'],
  },
  {
    owner: 'database',
    reason: 'El registro de TypeORM: qué migraciones ha aplicado y qué vistas conoce.',
    tables: ['migrations', 'typeorm_metadata'],
  },
];

/** Las entidades cuya tabla no crea ninguna migración: un fallo conocido, con quién lo resuelve. */
export const ENTITIES_WITHOUT_TABLE = {
  sales_cube_view: '`GET /bi/sales` falla siempre (IA-B05, auditoría del 2026-11-07). La resuelve el frente de lectura (guía 16 §4.13).',
};

/**
 * Las funciones que reciben el nombre de una tabla y arman el SQL con él (ADR-0045 §3). Quien las llama nombra la
 * tabla igual que si escribiera la consulta, así que cuentan sus llamadas y no el SQL que arman.
 *
 * Una función nueva aparece en `(tabla interpolada)` hasta que se declara aquí. Se declara por el argumento que
 * recibe el nombre, o por la propiedad del objeto que lo lleva.
 */
export const TABLE_NAME_RECEIVERS = [
  { module: 'shared/tenancy/tenant-ownership', function: 'assertTenantOwns', argument: 1 },
  { module: 'common/database/dependents', function: 'assertNotInUse', argument: 1 },
  { module: 'common/database/dependents', function: 'discoverReferences', argument: 1 },
  { module: 'common/database/dependents', property: 'table' },
];

/**
 * Fronteras entre **carpetas** (ADR-0039 §4): la transición hasta que cada contexto sea una librería Nx.
 *
 * Dos carpetas del mismo contexto se importan por dentro sin que las reglas de grupo lo cuenten. Esta
 * tabla lo mide:
 *
 * - `strict`: quien importa la carpeta desde otra usa su superficie pública, y ella usa la de las demás,
 *   aunque compartan contexto. Entre contextos distintos ya lo exige `private-import`.
 * - `notImportedBy`: carpetas que no pueden importarla por ninguna ruta, ni siquiera sus contratos.
 *
 * Cada frente añade las suyas al empezar. El objetivo es que todas sean `strict`.
 */
export const FOLDER_BOUNDARIES = {
  saas: { strict: true, notImportedBy: ['control-plane', 'payment'] },
  'control-plane': { strict: true, notImportedBy: [] },
  payment: { strict: true, notImportedBy: [] },
};
