/**
 * The shared capabilities — of the business layer (2) and, where an industry needs more of it, the
 * platform (1) — that the vertical products are built on, and where each one stands today
 * (docs/arquitectura/15 §4, ADR-0025).
 *
 * A vertical is a product over shared capabilities, never a copy of them: lots and expiry dates are
 * the inventory's whether Pharma, Food or Retail asks for them, a calendar of resources is one
 * thing whether it books a doctor, a room or a service bay. So what a vertical needs and the
 * platform lacks is built in the module that owns it, once, and the vertical consumes it.
 *
 * The status is a statement with evidence, like a market's coverage (`markets/<cc>/coverage`): the
 * matrix of docs/arquitectura/15 is generated from this file, and a product cannot be generally
 * available while something it requires is not (`ProductCatalogService`). Promoting a capability to
 * `available` is a change to this file, reviewed with the code that makes it true.
 *
 * - `available`: works end to end today, with its tests;
 * - `partial`: a base exists, and docs/arquitectura/15 says what it lacks;
 * - `missing`: nothing of it exists — a field that nothing reads is not a capability.
 */
export const SHARED_CAPABILITY_CODES = [
  'point-of-sale',
  'cash-sessions',
  'offline-sales',
  'store-devices',
  'promotions',
  'price-lists',
  'electronic-invoicing',
  'recurring-billing',
  'customer-portal',
  'party-roles',
  'inventory-traceability',
  'warehouse-management',
  'bills-of-materials',
  'production-planning',
  'quality-control',
  'scheduling',
  'work-orders',
  'operational-assets',
  'project-costing',
  'field-mobility',
  'sensitive-data-protection',
  'delegated-access',
  'document-management',
  'electronic-signature',
  'review-signoff',
  'obligations-calendar',
] as const;

export type SharedCapabilityCode = (typeof SHARED_CAPABILITY_CODES)[number];

export const CAPABILITY_STATUSES = ['available', 'partial', 'missing'] as const;

export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];

export interface SharedCapability {
  readonly code: SharedCapabilityCode;
  /** The module of `tools/verify/module-boundaries.config.mjs` that owns it: where it is built. */
  readonly owner: string;
  readonly status: CapabilityStatus;
  /** Paths, from the repository root, of what exists. Required unless the capability is missing. */
  readonly evidence: readonly string[];
}

const API = 'apps/backend/api/src/app';

export const SHARED_CAPABILITIES: Readonly<Record<SharedCapabilityCode, SharedCapability>> = {
  'point-of-sale': {
    code: 'point-of-sale',
    owner: 'ventas',
    status: 'available',
    evidence: [`${API}/pos/pos.service.ts`, `${API}/pos/pos-posting.service.ts`, 'apps/pos/src/app/pages/terminal'],
  },
  // The drawer is counted, a difference explained and posted to cash over and short in the close's
  // own transaction, a supervisor's past the company's threshold (audit 2026-11-07, INV-03). The
  // float and the cash-up are counted note by note, kept with the shift, and required where the
  // company says so; a cashier sees their own shift only (V5).
  'cash-sessions': {
    code: 'cash-sessions',
    owner: 'ventas',
    status: 'available',
    evidence: [
      `${API}/pos/entities/pos-shift.entity.ts`,
      `${API}/pos/pos-posting.service.ts`,
      `${API}/pos/pos-cash-counts.ts`,
      'libs/shared/types/src/lib/money/cash-denominations.contract.ts',
      'apps/pos/src/app/pages/terminal/components/cash-count.component.ts',
    ],
  },
  // The till shows whether it is online; it cannot sell when it is not.
  'offline-sales': { code: 'offline-sales', owner: 'ventas', status: 'missing', evidence: [] },
  // The receipt printer (ESC/POS, serial or network), the drawer, the scale and its labels, the
  // 1D/2D reader with GS1 and the customer display (doc 15, V6). Payment terminals are V6b.
  'store-devices': {
    code: 'store-devices',
    owner: 'ventas',
    status: 'available',
    evidence: [
      'docs/arquitectura/dispositivos-de-tienda.md',
      'apps/pos/src/app/devices/devices.service.ts',
      'apps/pos/src/app/domain/scan.ts',
      'apps/desktop/src/device-policy.js',
      'tools/verify/pos-till.ts',
    ],
  },
  // A discount granted by hand at the till, on a line or on the ticket, within the cashier's limit
  // or by a supervisor, booked to sales discounts and carried by the receipt, the credit note and
  // the e-CF (audit 2026-11-07, INV-04). No rules engine yet: validity, priority, exclusivity,
  // bundles, coupons and volume prices.
  promotions: {
    code: 'promotions',
    owner: 'ventas',
    status: 'partial',
    evidence: [`${API}/pos/till-discounts.ts`, `${API}/pos/pos-posting.service.ts`, 'apps/pos/src/app/domain/cart.ts'],
  },
  'price-lists': { code: 'price-lists', owner: 'ventas', status: 'available', evidence: [`${API}/price-lists`] },
  // Built for every market package that has a regime; its transmission is a market's credential,
  // and its certification an authority's (docs/arquitectura/07).
  'electronic-invoicing': {
    code: 'electronic-invoicing',
    owner: 'ventas',
    status: 'available',
    evidence: [`${API}/einvoicing`, `${API}/markets`],
  },
  // Recurring JOURNAL ENTRIES exist; contracts that invoice a customer on a schedule do not.
  'recurring-billing': { code: 'recurring-billing', owner: 'ventas', status: 'missing', evidence: [] },
  'customer-portal': {
    code: 'customer-portal',
    owner: 'ventas',
    status: 'available',
    evidence: [`${API}/customer-service/customer-portal.controller.ts`],
  },
  // A patient, a guest, a tenant or a driver is a party with a role and its own data; today there
  // are customers, suppliers and employees.
  'party-roles': { code: 'party-roles', owner: 'ventas', status: 'missing', evidence: [] },
  // Balances and movements by lot and serial number (V4): every movement of a tracked product
  // carries its lot, FEFO, quarantine, recall and date corrections with their reason, and the lot's
  // trace back to its supplier and forward to the customers who hold it. Every document that moves
  // stock names or receives its lots, the till asks for each unit's serial, and the reconciliation
  // lot = warehouse = product = movements runs in CI (`verify:stock-lots`).
  'inventory-traceability': {
    code: 'inventory-traceability',
    owner: 'inventario',
    status: 'available',
    evidence: [
      `${API}/inventory/stock-lot-allocation.ts`,
      `${API}/inventory/stock-lots.service.ts`,
      'apps/core/client-web/src/app/features/inventory/lots',
      'tools/verify/stock-lots.ts',
    ],
  },
  // Warehouses with their own stock, kardex, counts and transfers; goods set aside for accepted
  // quotes and the invoices they become, which no other sale can take, and the till selling what
  // its terminal's warehouse has free (audit 2026-11-07, INV-07). Bin locations inside a warehouse
  // and landed costs spread onto the goods are fields nothing reads yet (INV-23).
  'warehouse-management': {
    code: 'warehouse-management',
    owner: 'inventario',
    status: 'partial',
    evidence: [
      `${API}/supply-chain`,
      `${API}/inventory/stock-ledger.service.ts`,
      `${API}/inventory/stock-reservations.service.ts`,
      'tools/verify/stock-reservations.ts',
    ],
  },
  // Bills of materials and orders that are released, report output, complete or cancel; each
  // report issues the components and receives the finished good at their cost, with its entry
  // (audit 2026-11-07, INV-20). No screen yet, no work in process or materials issued ahead of
  // output, no routing or labour cost, no consumption at sale (V15). A line can be stated in any
  // unit that converts to the component's stock unit — grams of flour kept in kilos (INV-14).
  'bills-of-materials': {
    code: 'bills-of-materials',
    owner: 'inventario',
    status: 'partial',
    evidence: [`${API}/manufacturing`, `${API}/inventory/production-stock.service.ts`],
  },
  'production-planning': { code: 'production-planning', owner: 'inventario', status: 'missing', evidence: [] },
  'quality-control': { code: 'quality-control', owner: 'inventario', status: 'missing', evidence: [] },
  scheduling: { code: 'scheduling', owner: 'configuracion', status: 'missing', evidence: [] },
  'work-orders': { code: 'work-orders', owner: 'configuracion', status: 'missing', evidence: [] },
  // The accounting register of an asset; nothing of its operation (meters, maintenance, location).
  'operational-assets': {
    code: 'operational-assets',
    owner: 'contabilidad',
    status: 'partial',
    evidence: [`${API}/fixed-assets`],
  },
  // Projects, tasks and timesheets; no cost rolled up by project.
  'project-costing': {
    code: 'project-costing',
    owner: 'configuracion',
    status: 'partial',
    evidence: [`${API}/projects`],
  },
  'field-mobility': { code: 'field-mobility', owner: 'ventas', status: 'missing', evidence: [] },
  // Health data is a special category: encrypted by field under keys of the tenant, every read
  // audited, emergency access recorded. Row-level isolation exists; none of this does.
  'sensitive-data-protection': { code: 'sensitive-data-protection', owner: 'plataforma', status: 'missing', evidence: [] },
  // A firm acting in the company of a client by an explicit grant: scoped by module and action,
  // with a validity, revocable by either side, every access audited in the client's company, and
  // only for the members assigned to that client (ADR-0029). Membership is all there is today, and
  // it grants everything or nothing.
  'delegated-access': { code: 'delegated-access', owner: 'identidad', status: 'missing', evidence: [] },
  // Folders and files per company, and documents that arrive by e-mail. Missing: versions,
  // retention by document type and country, and asking a client for a document and tracking it.
  'document-management': {
    code: 'document-management',
    owner: 'configuracion',
    status: 'partial',
    evidence: [`${API}/documents/documents.service.ts`, `${API}/inbound-mail/inbound-mail.service.ts`],
  },
  'electronic-signature': { code: 'electronic-signature', owner: 'plataforma', status: 'missing', evidence: [] },
  // Approval policies with their steps exist. Missing: a deliverable prepared, reviewed and approved
  // by three different people as a rule the system keeps, its checklist, and the trail of each review.
  'review-signoff': { code: 'review-signoff', owner: 'configuracion', status: 'partial', evidence: [`${API}/workflows/workflows.service.ts`] },
  // A return filed with the authority keeps its acknowledgement. Missing: the due date of every
  // obligation by market and by company, and the calendar that brings them together.
  'obligations-calendar': {
    code: 'obligations-calendar',
    owner: 'ventas',
    status: 'partial',
    evidence: [`${API}/compliance/fiscal-report-filings.service.ts`],
  },
};
