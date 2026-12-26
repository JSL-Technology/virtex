/**
 * Quién es dueño de qué, y quién puede depender de quién.
 *
 * ## Por qué este archivo existe
 *
 * La auditoría de septiembre de 2026 (`docs/auditorias/2026-09-SEPARACION-MODULAR-BACKEND-FRONTEND.md`)
 * midió 514 aristas de import entre las carpetas de dominio del backend, 56 ciclos de dos nodos y
 * 57 registros `TypeOrmModule.forFeature` sobre entidades de otro dueño. Ninguna de esas cifras es
 * un accidente: `@nx/enforce-module-boundaries` está instalado y configurado como no-op
 * (`'*' -> ['*']`), y los 68 módulos viven dentro de una sola aplicación Nx, así que la herramienta
 * no podría verlos aunque estuviera configurada.
 *
 * Una frontera que no se puede verificar no es una frontera. Este archivo la declara y
 * `module-boundaries.mjs` la comprueba.
 *
 * ## El grafo es un DAG, y esa es la parte importante
 *
 * `ALLOWED_DEPENDENCIES` no describe el código de hoy: describe el destino. Un módulo operativo
 * (Ventas, Compras, Inventario, RR.HH.) **no depende de Contabilidad**. Publica un hecho de
 * negocio —una factura emitida, un ajuste de existencias, una nómina cerrada— y Contabilidad lo
 * traduce a un asiento. La dirección de la dependencia es Contabilidad → contrato, no operativo →
 * Contabilidad, porque es la única forma en que un módulo operativo se puede extraer a su propio
 * servicio sin llevarse el libro mayor.
 *
 * Los contratos de esos hechos viven en `plataforma`, que por definición no depende de ningún
 * módulo de negocio. Así ni el emisor conoce al consumidor ni el consumidor al emisor.
 *
 * ## `currencies` es datos de referencia, no Finanzas
 *
 * El maestro de monedas y tasas de cambio lo leen Contabilidad, Ventas, Compras, Inventario y
 * Reportes por igual. Si perteneciera a Finanzas, Contabilidad tendría que depender de Finanzas y
 * Finanzas de Contabilidad — un ciclo creado por una decisión de catálogo. Es `plataforma`. La
 * *revaluación* por diferencia cambiaria sí es Contabilidad, y está en
 * `accounting/services/currency-revaluation.service.ts`.
 */

/**
 * Carpeta de `apps/backend/api/src/app/` → módulo de negocio dueño.
 *
 * Toda carpeta de primer nivel debe aparecer aquí. `module-boundaries.mjs` falla si encuentra una
 * que no esté mapeada, para que una carpeta nueva no entre sin dueño declarado.
 */
export const MODULE_OF_FOLDER = {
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
  // Los ajustes que propone una auditoría externa: se aprueban por workflow y se contabilizan como
  // asientos de ajuste, así que son Contabilidad. Vivían dentro de `audit/`, y arrastraban a la
  // bitácora —que todo módulo escribe, identidad incluida— a depender del libro mayor (ARQ-01).
  'audit-adjustments': 'contabilidad',
  'financial-reporting': 'contabilidad',
  consolidation: 'contabilidad',
  intercompany: 'contabilidad',
  'fixed-assets': 'contabilidad',
  dimensions: 'contabilidad',

  // ── Finanzas y Tesorería ──────────────────────────────────────────────────────────────────────
  treasury: 'finanzas',
  reconciliation: 'finanzas',
  budgets: 'finanzas',
  // When a document falls due (ARQ-11, ADR-0035). Sales and purchasing ask through
  // `contracts/payment-terms`, never by importing the service.
  'payment-terms': 'finanzas',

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
  // API keys and webhooks (ADR-0017). Asks no domain for anything: each publishes its own events and
  // its own public API routes through `contracts/`.
  integrations: 'configuracion',

  // ── Plataforma (infraestructura; no depende de ningún módulo de negocio) ───────────────────────
  common: 'plataforma',
  // La bitácora de auditoría: quién hizo qué a qué registro. Es la pieza de infraestructura que
  // escriben todos los módulos —el inicio de sesión, los usuarios y los pagos de la suscripción
  // incluidos—, y no conoce ningún dominio: guarda filas con entidad, id y valores (ARQ-01). Cuando
  // era Configuración, identidad dependía de configuración por 26 imports y cerraba un ciclo.
  audit: 'plataforma',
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
 * A qué módulos puede depender cada módulo. **Transitivo no**: lo que no está listado, no se
 * permite, aunque sea alcanzable por otra vía.
 *
 * Leer de arriba abajo es leer el orden de extracción: `plataforma` sale primero, `reportes` es el
 * único que no tiene a nadie encima.
 */
export const ALLOWED_DEPENDENCIES = {
  /** Infraestructura. No conoce ningún dominio — esa es toda su definición. */
  plataforma: [],

  /** Quién es el usuario y a qué organización pertenece. Lo necesita todo el mundo. */
  identidad: ['plataforma'],

  /** Parámetros del tenant: régimen fiscal, impuestos, flujos de aprobación, bitácora. */
  configuracion: ['plataforma', 'identidad'],

  /**
   * El libro mayor. No depende de ningún módulo operativo: **consume sus eventos**, declarados en
   * `plataforma/contracts`. Si esta lista crece con `ventas`, `compras` o `inventario`, la
   * inversión de dependencia se rompió.
   */
  contabilidad: ['plataforma', 'identidad', 'configuracion'],

  /** Conciliar un extracto contra el mayor es una lectura legítima de Contabilidad. */
  finanzas: ['plataforma', 'identidad', 'configuracion', 'contabilidad'],

  inventario: ['plataforma', 'identidad', 'configuracion'],

  /** Ventas descuenta existencias y cobra; contabiliza por evento, no por llamada. */
  ventas: ['plataforma', 'identidad', 'configuracion', 'inventario', 'finanzas'],

  compras: ['plataforma', 'identidad', 'configuracion', 'inventario', 'finanzas'],

  rrhh: ['plataforma', 'identidad', 'configuracion'],

  /**
   * Reportes es dueño de su propio modelo de lectura, alimentado por eventos. No lee las tablas
   * transaccionales de nadie. Es la única forma en que se extrae sin arrastrar el resto.
   */
  reportes: ['plataforma', 'identidad', 'configuracion'],

  /**
   * La plataforma de IA (docs/IA_PLAN_MAESTRO.md). Propone productos al catálogo a través de su
   * puerto y lee los resultados del motor de pronóstico, que escribe tablas propias (`ai_*`). No
   * escribe en las tablas de nadie: lo que sugiere lo guarda una persona, por el módulo dueño.
   */
  inteligencia: ['plataforma', 'identidad', 'configuracion', 'inventario'],
};

/**
 * Rutas dentro de una carpeta de **dominio** que otro módulo puede importar: la superficie pública.
 *
 * Todo lo demás es interno. `entities/`, `dto/`, `services/`, `strategies/`, `parsers/`,
 * `adapters/` y `repositories/` no son públicos nunca: acoplarse al interior de otro módulo es
 * acoplarse a algo que su dueño tiene derecho a cambiar sin avisar.
 *
 * La regla vive aquí y no en un `index.ts` por carpeta porque los módulos todavía no son paquetes
 * con `exports`; cuando lo sean (fase Nx), este mapa se reemplaza por el `exports` de cada uno.
 *
 * `plataforma` está exenta a propósito: es infraestructura consumida por ruta —
 * `common/pipes/uuid-param.pipe`, `i18n/localized.exception`— y esa es su forma correcta de uso.
 * Lo que sí está mal dentro de `plataforma` (dominio filtrado a `shared/`) lo cubren las reglas de
 * dependencia, no esta.
 */
export const PUBLIC_SURFACE = [
  // Matched against the IMPORT path, which carries no extension (`auth/auth.module`). This read
  // `\.module\.ts$` and so never matched: importing another domain's Nest module — the one sanctioned
  // way to integrate with it — was counted as a private import on every edge.
  /^[^/]+\/[^/]+\.module(\.ts)?$/,
  /^[^/]+\/contracts\//,
  /^[^/]+\/ports\//,
  /^[^/]+\/events\//,
];

/**
 * Ayudantes de acceso a datos de la plataforma que reciben el `EntityManager` del llamador para
 * escribir una entidad **que el propio llamador les da al construirlos**: son a esa tabla lo que el
 * `Repository` de TypeORM es a la suya, no un servicio de otro módulo.
 *
 * `cross-module-transaction` resuelve el destino de `this.x.metodo(…, manager)` por el import del
 * tipo de `x`, así que `this.store.write(manager, …)` sobre un `EntitySettingsStore` —que vive en
 * `shared/`— se contaba como una transacción entregada a la plataforma aunque la fila escrita fuera
 * del mismo módulo (la política de acceso de `auth`, ARQ-03). La puerta lee la entidad del
 * `new EntitySettingsStore(…, { entity: X })` del mismo archivo: si `X` es del módulo que lo
 * construye, no sale ninguna transacción; si es de otro, la transacción se reporta **contra el dueño
 * de `X`**, que es a quien de verdad se entrega; si no se puede leer, cuenta como antes, contra la
 * plataforma.
 */
export const ENTITY_SCOPED_HELPERS = [
  { path: 'shared/settings/entity-settings.store', className: 'EntitySettingsStore' },
];

/**
 * La raíz de composición: los archivos sueltos de `apps/backend/api/src/app/` —`app.module.ts`, que
 * importa todos los módulos, y las pruebas de la aplicación compuesta (`module-graph.spec.ts`, la
 * pantalla de configuración con la configuración real de todos los dominios)—.
 *
 * Puede depender de todo: componer es eso, y por eso ninguna regla mira lo que importa. Lo que no
 * puede pasar es lo contrario: un módulo que importe de la raíz depende de la aplicación entera, y
 * un ayudante puesto allí lavaría cualquier dependencia prohibida. Ese import se reporta como
 * `forbidden-dependency` hacia este nombre, que ningún módulo tiene en `ALLOWED_DEPENDENCIES`.
 */
export const COMPOSITION_ROOT = 'aplicacion';

/** Módulos cuyo interior se puede importar por ruta: solo la infraestructura. */
export const PUBLIC_SURFACE_EXEMPT_TARGETS = ['plataforma'];

/**
 * Familias de reglas que el verificador aplica. El nombre es la clave del baseline, así que
 * cambiarlo invalida el baseline a propósito.
 */
export const RULES = {
  /** Una arista de import hacia un módulo que `ALLOWED_DEPENDENCIES` no permite. */
  FORBIDDEN_DEPENDENCY: 'forbidden-dependency',
  /** A ↔ B: ninguno se extrae sin el otro. */
  MODULE_CYCLE: 'module-cycle',
  /** Import de una ruta interna de otra carpeta (no `PUBLIC_SURFACE`). */
  PRIVATE_IMPORT: 'private-import',
  /** `TypeOrmModule.forFeature([X])` donde `X` pertenece a otro módulo: escribir la tabla ajena. */
  FOREIGN_ENTITY_REGISTRATION: 'foreign-entity-registration',
  /** Pasar un `EntityManager`/`QueryRunner` a un servicio de otro módulo: transacción compartida. */
  CROSS_MODULE_TRANSACTION: 'cross-module-transaction',
  /** `forwardRef` en un `@Module`: un ciclo que el equipo ya reconoció. */
  FORWARD_REF: 'forward-ref',
  /**
   * SQL crudo que escribe (`INSERT INTO`, `UPDATE`, `DELETE FROM`) en una tabla de otro dueño.
   * Es `foreign-entity-registration` por la puerta de atrás: el mismo «escribo tu tabla» sin pasar
   * por `forFeature`, y por eso invisible a esa regla (doc 03 §4, ARQ-18).
   */
  FOREIGN_RAW_WRITE: 'foreign-raw-write',
  /**
   * La superficie HTTP de un módulo maneja una entidad de otro: la devuelve (la tabla ajena se
   * publica como contrato y su dueño ya no puede cambiarla sin romper a un cliente que no conoce) o
   * la recibe — el caso más común, `@CurrentUser() user: User`, ata cada controlador a la tabla de
   * Identidad en lugar de a un contrato del principal de la sesión (doc 03 §4, ARQ-18, ARQ-07).
   */
  FOREIGN_ENTITY_IN_CONTROLLER: 'foreign-entity-in-controller',
  /**
   * El SDK de un proveedor importado fuera de su adaptador declarado en `VENDOR_SDKS`: cambiar de
   * proveedor deja de ser cambiar un adaptador y pasa a ser buscarlo por todo el código (doc 03 §4).
   */
  VENDOR_SDK_OUTSIDE_ADAPTER: 'vendor-sdk-outside-adapter',
  /**
   * Un archivo de producción importa andamiaje de pruebas (`testing/`, `*.testing.ts`). Ese andamiaje
   * se cuenta como prueba en todas las reglas; esta regla es la que impide que eso esconda una
   * dependencia real (ARQ-01).
   */
  TESTING_HELPER_IN_PRODUCTION: 'testing-helper-in-production',
};

/**
 * Los SDK de proveedores externos y el único lugar donde cada uno puede importarse: su adaptador.
 * Las rutas son relativas a `apps/backend/api/src/app`. Un SDK nuevo en `package.json` que no esté
 * aquí no se comprueba — añadirlo es parte de integrar al proveedor.
 */
export const VENDOR_SDKS = [
  { sdk: /^@anthropic-ai\/sdk(\/|$)/, adapters: [/^ai\/gateway\//] },
  // Before the general `@aws-sdk/` entry: the first match decides. The vault's data keys (A-06).
  { sdk: /^@aws-sdk\/client-kms$/, adapters: [/^einvoicing\/adapters\/aws-kms-signing-data-keys\.adapter\.ts$/] },
  { sdk: /^@aws-sdk\//, adapters: [/^storage\/strategies\//] },
  { sdk: /^stripe$/, adapters: [/^payment\/stripe\//, /^payment\/adapters\//] },
  { sdk: /^twilio$/, adapters: [/^auth\/services\/sms\.provider\.ts$/] },
  { sdk: /^(nodemailer|@nestjs-modules\/mailer)(\/|$)/, adapters: [/^mail\//] },
  // El módulo raíz configura el proveedor; el resto del código usa la superficie propia.
  { sdk: /^@nestlab\/google-recaptcha(\/|$)/, adapters: [/^app\.module\.ts$/, /^auth\/captcha\//] },
];

