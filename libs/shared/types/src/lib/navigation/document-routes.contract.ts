/**
 * Where each document of the product is read in the client, once.
 *
 * The server sends addresses in many places — the approval inbox, a notification, the workflow
 * engine, a closing blocker, the origin of a journal entry — and the client opens documents from its
 * own lists and from the relationship map. Each used to write its own copy. They drifted: the inbox
 * sent the approver to `/accounting/journal-entries/:id`, a route that did not exist, and the
 * workflow engine to `/journal-entries/:id/edit`, which did not either, while the relationship map
 * had the right one. An address is written here and nowhere else, and `verify:server-routes` checks
 * every one of them — and every address the server still composes for a list — against the routes
 * the client really declares.
 *
 * Addresses are relative to the company (`/accounting/…`): the client prefixes the active one.
 * `null` is a document the product has no page for on its own; it is named, without a link.
 */
type Route = (id: string) => string;

export const DOCUMENT_ROUTES = {
  // ── Ventas ──
  SALES_OPPORTUNITY: null,
  SALES_QUOTE: (id) => `/quotes/${id}/edit`,
  SALES_INVOICE: (id) => `/invoices/${id}`,
  CUSTOMER_PAYMENT: null,
  POS_SALE: null,
  POS_RETURN: null,
  POS_SHIFT: null,
  FISCAL_SUBMISSION: null,

  // ── Compras ──
  PURCHASE_REQUISITION: (id) => `/purchasing/requisitions/${id}/edit`,
  PURCHASE_ORDER: (id) => `/purchasing/orders/${id}/edit`,
  GOODS_RECEIPT: (id) => `/purchasing/receipts/${id}`,
  LANDED_COST: null,
  VENDOR_BILL: (id) => `/accounts-payable/${id}`,
  PURCHASE_RETURN: null,
  VENDOR_DEBIT_NOTE: (id) => `/accounts-payable/debit-notes/${id}`,
  VENDOR_PAYMENT: (id) => `/accounts-payable/payments/${id}`,

  // ── Inventario ──
  PRODUCT: (id) => `/inventory/products/${id}/edit`,
  INVENTORY_ADJUSTMENT: (id) => `/inventory/adjustments/${id}`,
  PRODUCTION_REPORT: null,

  // ── Recursos humanos ──
  PAYROLL_RUN: (id) => `/payroll/runs/${id}`,

  // ── Tesorería ──
  BANK_ACCOUNT: (id) => `/accounting/treasury/bank-accounts/${id}/edit`,
  BANK_TRANSFER: null,
  BANK_STATEMENT: (id) => `/accounting/reconciliation?statementId=${id}`,

  // ── Contabilidad ──
  ACCOUNT: (id) => `/accounting/chart-of-accounts/${id}/edit`,
  JOURNAL_ENTRY: (id) => `/accounting/journal-entries/${id}/edit`,
  JOURNAL_ENTRY_IMPORT: null,
  RECURRING_ENTRY: (id) => `/accounting/recurring-entries/${id}`,
  AUDIT_ADJUSTMENT: (id) => `/accounting/audit-adjustments/${id}`,
  OPENING_BALANCES: null,
  ACCOUNTING_PERIOD: (id) => `/accounting/closing/checklist?periodId=${id}`,
  FISCAL_YEAR: () => '/accounting/closing/annual-close',
  INFLATION_ADJUSTMENT: () => '/accounting/inflation-adjustment',
  FIXED_ASSET: (id) => `/accounting/fixed-assets/${id}`,
  DEPRECIATION_RUN: (id) => `/accounting/fixed-assets/depreciation-runs/${id}`,
  INTERCOMPANY_TRANSACTION: null,
} as const satisfies Record<string, Route | null>;

/** A document the product can name — and, where it has a page, open. */
export type DocumentType = keyof typeof DOCUMENT_ROUTES;

/** A document by type and id: what a journal entry records as its origin. */
export interface DocumentRef {
  type: DocumentType;
  id: string;
}

export function isDocumentType(value: string): value is DocumentType {
  return Object.prototype.hasOwnProperty.call(DOCUMENT_ROUTES, value);
}

/** The document's address, or null when it has no page of its own. */
export function documentRoute(type: string, id: string): string | null {
  if (!isDocumentType(type)) return null;
  const route: Route | null = DOCUMENT_ROUTES[type];
  return route ? route(id) : null;
}
