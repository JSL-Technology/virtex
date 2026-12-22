import { PRODUCT_CODES, ProductCode } from '@virtex/shared/types';
import { PLATFORM_MODULES, type PlatformModule } from '@virtex/shared/types';
import type { SharedCapabilityCode } from './shared-capabilities';

/**
 * What each product runs on, as the server knows it (docs/arquitectura/08 §3 and 15, ADR-0025).
 *
 * - `modules` are the platform modules (`PRODUCT_MODULE_OF_FOLDER` in
 *   `tools/verify/module-boundaries.config.mjs`) that the product needs to work. A product is enabled
 *   for a company together with what it depends on, never without it. They are not the contexts the
 *   boundaries gate measures (`CONTEXT_OF_FOLDER`, ADR-0039): which product runs a folder and which
 *   folders may depend on it are different questions.
 * - `requires` are the shared capabilities (`SHARED_CAPABILITIES`) it cannot be generally available
 *   without: what its industry takes for granted. A product in `ga` with one of them not yet
 *   available is refused at boot (`ProductCatalogService`), so a vertical is never sold ahead of what
 *   it needs.
 *
 * The vertical's own domain — tables and kitchens, rooms and bookings, patients — is its module,
 * added here when it is built; what it shares with others is never built inside it.
 */
export interface ProductDefinition {
  readonly code: ProductCode;
  readonly modules: readonly PlatformModule[];
  readonly requires: readonly SharedCapabilityCode[];
}

const ALL_BUSINESS_MODULES = PLATFORM_MODULES;

/** What every vertical runs on: identity, configuration, the books, treasury and reporting. */
const FOUNDATION: readonly PlatformModule[] = ['plataforma', 'identidad', 'configuracion', 'contabilidad', 'finanzas'];

export const PRODUCT_DEFINITIONS: Readonly<Record<ProductCode, ProductDefinition>> = {
  // The suite as it is sold today: every module, the point of sale included.
  erp: { code: 'erp', modules: ALL_BUSINESS_MODULES, requires: [] },
  // Stores and chains (fase 3, ADR-0027): a fast till that keeps selling offline, promotions, stock per branch.
  retail: {
    code: 'retail',
    modules: [...FOUNDATION, 'ventas', 'inventario', 'reportes'],
    requires: [
      'point-of-sale',
      'cash-sessions',
      'offline-sales',
      'store-devices',
      'promotions',
      'price-lists',
      'electronic-invoicing',
      'inventory-traceability',
      'warehouse-management',
    ],
  },
  // Distributors and wholesalers (placeholder, ADR-0027): routes, sellers in the field, volume prices, credit.
  trade: {
    code: 'trade',
    modules: [...FOUNDATION, 'ventas', 'compras', 'inventario', 'reportes'],
    requires: ['price-lists', 'promotions', 'warehouse-management', 'inventory-traceability', 'electronic-invoicing', 'field-mobility'],
  },
  // Restaurants (fase 5, ADR-0027): tables, orders to the kitchen, recipes and their cost, delivery.
  food: {
    code: 'food',
    modules: [...FOUNDATION, 'ventas', 'compras', 'inventario', 'reportes'],
    requires: [
      'point-of-sale',
      'cash-sessions',
      'offline-sales',
      'store-devices',
      'bills-of-materials',
      'inventory-traceability',
      'scheduling',
      'electronic-invoicing',
    ],
  },
  // Manufacturing (placeholder): planning, the floor, quality and the cost of what is in process.
  factory: {
    code: 'factory',
    modules: [...FOUNDATION, 'ventas', 'compras', 'inventario', 'reportes'],
    requires: [
      'bills-of-materials',
      'production-planning',
      'quality-control',
      'inventory-traceability',
      'warehouse-management',
      'operational-assets',
    ],
  },
  // Construction (placeholder): works, budgets by item, progress certificates, subcontracts, equipment.
  build: {
    code: 'build',
    modules: [...FOUNDATION, 'ventas', 'compras', 'inventario', 'rrhh', 'reportes'],
    requires: ['project-costing', 'operational-assets', 'warehouse-management', 'electronic-invoicing'],
  },
  // Real estate (fase 6, ADR-0027): properties and units, leases and their recurring billing, maintenance.
  estate: {
    code: 'estate',
    modules: [...FOUNDATION, 'ventas', 'reportes'],
    requires: ['recurring-billing', 'customer-portal', 'work-orders', 'scheduling', 'party-roles', 'electronic-invoicing'],
  },
  // Hospitality (placeholder): rooms, rates and availability, reservations, the guest's folio.
  stay: {
    code: 'stay',
    modules: [...FOUNDATION, 'ventas', 'inventario', 'reportes'],
    requires: ['scheduling', 'point-of-sale', 'party-roles', 'customer-portal', 'electronic-invoicing'],
  },
  // Transport and logistics (placeholder): shipments, dispatch, the fleet and its drivers, proof of delivery.
  logistics: {
    code: 'logistics',
    modules: [...FOUNDATION, 'ventas', 'inventario', 'rrhh', 'reportes'],
    requires: ['warehouse-management', 'operational-assets', 'scheduling', 'field-mobility', 'electronic-invoicing'],
  },
  // Workshops and dealers (placeholder): vehicles by VIN, appointments, repair orders, parts, warranties.
  auto: {
    code: 'auto',
    modules: [...FOUNDATION, 'ventas', 'compras', 'inventario', 'reportes'],
    requires: ['work-orders', 'scheduling', 'inventory-traceability', 'customer-portal', 'electronic-invoicing'],
  },
  // Clinics and practices (placeholder): patients, appointments, the clinical record, insurers' billing.
  health: {
    code: 'health',
    modules: [...FOUNDATION, 'ventas', 'inventario', 'reportes'],
    requires: [
      'scheduling',
      'party-roles',
      'inventory-traceability',
      'customer-portal',
      'electronic-invoicing',
      'sensitive-data-protection',
    ],
  },
  // Agriculture (placeholder): farms and plots, campaigns and harvests, traceable inputs, day labour.
  agro: {
    code: 'agro',
    modules: [...FOUNDATION, 'ventas', 'compras', 'inventario', 'rrhh', 'reportes'],
    requires: ['inventory-traceability', 'project-costing', 'operational-assets', 'field-mobility', 'warehouse-management'],
  },
  // Pharmacies and pharmaceutical distribution (fase 4, ADR-0027): lots and expiry by law, controlled
  // substances, prescriptions, recalls.
  pharma: {
    code: 'pharma',
    modules: [...FOUNDATION, 'ventas', 'compras', 'inventario', 'reportes'],
    requires: [
      'inventory-traceability',
      'point-of-sale',
      'cash-sessions',
      'offline-sales',
      'store-devices',
      'quality-control',
      'electronic-invoicing',
      // A prescription is health data about the person it names.
      'sensitive-data-protection',
    ],
  },
  // Accounting firms (ADR-0029): their own practice — clients, engagements, work, fees — and the
  // books, taxes and payroll of the companies their clients authorize them to keep.
  accounting: {
    code: 'accounting',
    modules: [...FOUNDATION, 'ventas', 'compras', 'rrhh', 'reportes', 'inteligencia'],
    requires: [
      'delegated-access',
      'document-management',
      'electronic-signature',
      'review-signoff',
      'obligations-calendar',
      'recurring-billing',
      'project-costing',
      'customer-portal',
      'electronic-invoicing',
    ],
  },
};

/** Every product, in catalogue order. */
export const PRODUCT_CATALOGUE: readonly ProductDefinition[] = PRODUCT_CODES.map((code) => PRODUCT_DEFINITIONS[code]);

/**
 * The products that run on a platform module, in catalogue order: who a route of that module serves
 * (`@InModule`, `ProductAccessGuard`).
 */
export function productsRunningOn(module: PlatformModule): ProductCode[] {
  return PRODUCT_CATALOGUE.filter((definition) => definition.modules.includes(module)).map((definition) => definition.code);
}

/**
 * The platform modules a company working under `products` may use, in platform order: what the
 * session offers the client, the same reading `ProductAccessGuard` decides each route with.
 */
export function modulesOf(products: readonly ProductCode[]): PlatformModule[] {
  const reachable = new Set(products.flatMap((product) => PRODUCT_DEFINITIONS[product].modules));
  return PLATFORM_MODULES.filter((module) => reachable.has(module));
}
