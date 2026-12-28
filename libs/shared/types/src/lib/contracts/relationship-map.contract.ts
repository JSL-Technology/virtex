/** How the relationship map names documents, their state and what links them. */

/** The kinds of document the map can show. Each maps to one entity in `document-flow.specs.ts`. */
export enum FlowDocumentType {
  // Ventas
  SALES_OPPORTUNITY = 'SALES_OPPORTUNITY',
  SALES_QUOTE = 'SALES_QUOTE',
  SALES_INVOICE = 'SALES_INVOICE',
  CUSTOMER_PAYMENT = 'CUSTOMER_PAYMENT',
  POS_SALE = 'POS_SALE',
  FISCAL_SUBMISSION = 'FISCAL_SUBMISSION',
  // Compras
  PURCHASE_REQUISITION = 'PURCHASE_REQUISITION',
  PURCHASE_ORDER = 'PURCHASE_ORDER',
  GOODS_RECEIPT = 'GOODS_RECEIPT',
  VENDOR_BILL = 'VENDOR_BILL',
  VENDOR_DEBIT_NOTE = 'VENDOR_DEBIT_NOTE',
  VENDOR_PAYMENT = 'VENDOR_PAYMENT',
  // Finanzas
  JOURNAL_ENTRY = 'JOURNAL_ENTRY',
  BANK_TRANSFER = 'BANK_TRANSFER',
  INTERCOMPANY_TRANSACTION = 'INTERCOMPANY_TRANSACTION',
  // Inventario
  INVENTORY_ADJUSTMENT = 'INVENTORY_ADJUSTMENT',
  // RR.HH.
  PAYROLL_RUN = 'PAYROLL_RUN',
  // Activos
  FIXED_ASSET = 'FIXED_ASSET',
}
export type FlowDocumentTypeValue = `${FlowDocumentType}`;

/**
 * The functional area a document belongs to. The diagram tints a node's stripe by it, the way SAP
 * tells sales, purchasing and finance documents apart, and the picker groups by it.
 */
export const FLOW_MODULES = ['sales', 'purchasing', 'finance', 'inventory', 'hr', 'assets'] as const;
export type FlowModule = (typeof FLOW_MODULES)[number];

/**
 * A document's lifecycle state, normalised across every type so the diagram colours one legend.
 *
 * The underlying tables each carry their own status enum in their own words — `Pending`,
 * `PARTIALLY_RECEIVED`, `Posted`, `DRAFT`. Each spec maps its enum into these kinds explicitly;
 * nothing is guessed from the wording (a guess once painted a half-received order as finished,
 * because `PARTIALLY_RECEIVED` contains «received»). The raw value travels too, for a tooltip.
 */
export const FLOW_STATUS_KINDS = ['draft', 'pending', 'open', 'closed', 'cancelled', 'unknown'] as const;
export type FlowStatusKind = (typeof FLOW_STATUS_KINDS)[number];

/**
 * What kind of business link an edge is. The diagram draws each differently, and the client can
 * hide whole categories — journal entries clutter a sales chain for someone who only wants the
 * commercial flow.
 */
export const FLOW_RELATION_CATEGORIES = [
  'flow',
  'settlement',
  'posting',
  'reversal',
  'correction',
  'fiscal',
] as const;
export type FlowRelationCategory = (typeof FLOW_RELATION_CATEGORIES)[number];
