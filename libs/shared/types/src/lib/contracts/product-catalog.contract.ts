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
 * - `retail` is VIRTEX Retail, the first vertical (ADR-0019). It is in preview until its own
 *   application exists; the point of sale moves to it then.
 * - The rest are planned: they are named so plans and contracts can refer to them, and no screen
 *   shows them.
 */
export const PRODUCT_CODES = ['erp', 'retail', 'trade', 'food', 'factory', 'health'] as const;

export type ProductCode = (typeof PRODUCT_CODES)[number];

export function isProductCode(value: unknown): value is ProductCode {
  return typeof value === 'string' && (PRODUCT_CODES as readonly string[]).includes(value);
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
