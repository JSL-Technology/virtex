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
 * Carpeta de `apps/backend/api/src/app/` → módulo de producto (ADR-0025).
 *
 * Es el módulo que declara cada controlador con `@InModule` (`verify:product-scope`) y sobre el que
 * corren las definiciones de producto: responde a «¿qué producto ejecuta el código de esta
 * carpeta?». Hasta el paso 3 del ADR-0039 §6 es también el grupo del DAG de abajo; desde entonces,
 * la frontera se mide por contexto y este mapa solo dice el producto.
 *
 * El mapa es exacto: `module-boundaries.mjs` falla si una carpeta de primer nivel no aparece, para
 * que ninguna entre sin dueño declarado, y si una entrada nombra una carpeta que no existe, para
 * que el mapa no describa un árbol que ya no es.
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

/** Módulos cuyo interior se puede importar por ruta: solo la infraestructura. */
export const PUBLIC_SURFACE_EXEMPT_TARGETS = ['plataforma'];

/**
 * Fronteras entre **carpetas** que el grafo por módulo no ve.
 *
 * Las reglas de arriba solo miran imports entre módulos distintos: dos carpetas del mismo módulo se
 * importan por dentro sin que nada lo cuente. Así, la monetización quedaba fuera de la medición:
 * `saas`, `control-plane` y `payment` son de `identidad`, igual que `auth`, `users` y
 * `organizations`, y los imports del interior de `saas` desde todas ellas —o el control-plane
 * importando la celda— daban cero (docs/arquitectura/16 §4.5 y §4.15).
 *
 * El módulo de `PRODUCT_MODULE_OF_FOLDER` no se puede partir para medir mejor: es el módulo de
 * producto que declara cada ruta (`@InModule`, `verify:product-scope`) y el que leen las
 * definiciones de producto. Esta tabla mide sin cambiar qué producto entra dónde.
 *
 * - `strict`: la carpeta se trata como módulo propio. Quien la importa desde otra carpeta usa su
 *   superficie pública (`PUBLIC_SURFACE`), y ella usa la de las demás, aunque compartan módulo.
 * - `notImportedBy`: carpetas que no pueden importarla por ninguna ruta, ni siquiera sus contratos.
 *   El plano de control es global y la monetización evalúa en la celda (ADR-0011): el control-plane
 *   publica, no consulta a la celda.
 */
export const FOLDER_BOUNDARIES = {
  saas: { strict: true, notImportedBy: ['control-plane', 'payment'] },
  'control-plane': { strict: true, notImportedBy: [] },
  payment: { strict: true, notImportedBy: [] },
};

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
   * Import del interior de una carpeta `strict` de `FOLDER_BOUNDARIES` desde otra carpeta del mismo
   * módulo, o del interior de otra carpeta desde una `strict`. Entre módulos distintos ya lo cuenta
   * `private-import`. El par es de carpetas, no de módulos.
   */
  FOLDER_PRIVATE_IMPORT: 'folder-private-import',
  /** Import, por cualquier ruta, desde una carpeta que `FOLDER_BOUNDARIES[x].notImportedBy` excluye. */
  FOLDER_FORBIDDEN_DEPENDENCY: 'folder-forbidden-dependency',
};
