import { composeKey } from '../i18n/key.contract';

/**
 * The products VIRTEX sells, as every application and the API name them (ADR-0014, docs/arquitectura/08 §3).
 *
 * A product is what an organization contracts: a vertical application with its own navigation and
 * flows over the shared platform modules. The catalogue is the only source of what a screen may
 * advertise — the launcher that offered six products that did not exist (PLAT-01) is what happens
 * without one — so the codes live here, where the client and the server share them, and a code
 * either side does not know is a compile error.
 *
 * - `erp` is the general-purpose suite customers use today: the books, sales, purchasing, inventory,
 *   payroll, reports, and the point of sale that ships with it.
 * - The other thirteen are the vertical products (docs/arquitectura/15, ADR-0025).
 *   - Retail, Pharma, Food and Estate are built first, in that order (ADR-0027). Retail stays in
 *     preview until its own application exists, when the point of sale moves to it.
 *   - Accounting, for accounting firms, comes next (ADR-0029).
 *   - The other eight are placeholders.
 *
 *   A planned product is named so plans and contracts can refer to it, and no screen shows it.
 *   New codes go at the end: the order is the catalogue's.
 */
export const PRODUCT_CODES = [
  'erp',
  'retail',
  'trade',
  'food',
  'factory',
  'build',
  'estate',
  'stay',
  'logistics',
  'auto',
  'health',
  'agro',
  'pharma',
  'accounting',
] as const;

export type ProductCode = (typeof PRODUCT_CODES)[number];

export function isProductCode(value: unknown): value is ProductCode {
  return typeof value === 'string' && (PRODUCT_CODES as readonly string[]).includes(value);
}

/** The vertical products: every product but the general-purpose suite, in catalogue order. */
export const VERTICAL_PRODUCT_CODES = PRODUCT_CODES.filter(
  (code): code is Exclude<ProductCode, 'erp'> => code !== 'erp',
);

export type VerticalProductCode = Exclude<ProductCode, 'erp'>;

/**
 * The modules of the platform: which one each server folder belongs to is `PRODUCT_MODULE_OF_FOLDER`,
 * in `tools/verify/module-boundaries.config.mjs`.
 *
 * A product runs on some of them, and a route belongs to exactly one: on the server, a controller
 * declares it with `@InModule`; on the client, a module manifest declares it. The session lists
 * the ones a company may use now (`OrganizationContract.modules`), so the client offers what the
 * server serves, from the same list.
 */
export const PLATFORM_MODULES = [
  'plataforma',
  'identidad',
  'configuracion',
  'contabilidad',
  'finanzas',
  'ventas',
  'compras',
  'inventario',
  'rrhh',
  'reportes',
  'inteligencia',
] as const;

export type PlatformModule = (typeof PLATFORM_MODULES)[number];

export function isPlatformModule(value: unknown): value is PlatformModule {
  return typeof value === 'string' && (PLATFORM_MODULES as readonly string[]).includes(value);
}

/**
 * Where a product is in its life, as the control plane records it (`control_plane.products`).
 *
 * - `planned`: announced nowhere;
 * - `preview`: only for the organizations invited to it;
 * - `ga`: generally available;
 * - `retired`: no new subscriptions; the ones that stand keep working until they end.
 */
export const PRODUCT_LIFECYCLES = ['planned', 'preview', 'ga', 'retired'] as const;

export type ProductLifecycle = (typeof PRODUCT_LIFECYCLES)[number];

/** The catalogue key of a product's name («VIRTEX Retail»). */
export function productNameKey(code: ProductCode): string {
  return composeKey('catalog.products', code, 'name');
}

/** The catalogue key of the line that says what a product is for. */
export function productDescriptionKey(code: ProductCode): string {
  return composeKey('catalog.products', code, 'description');
}
