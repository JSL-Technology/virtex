/**
 * The document relationship map: SAP Business One's «Mapa de relaciones», rebuilt here.
 *
 * SAP shows, for any commercial document, the whole chain it belongs to — a quotation that became
 * an invoice that was paid and posted — as a graph the user can read at a glance and click through.
 * This module answers the same question for Virtex: given one document, return every document
 * reachable from it along a known business link, as nodes and edges a diagram can draw.
 *
 * ## Why this lives in `reportes` and imports nothing
 *
 * The map spans Ventas, Compras, Tesorería, Inventario, RR.HH. and Contabilidad at once, so by the
 * module boundary it is a cross-module *read*, which is exactly what the `reportes` layer is for.
 * It imports no other domain's code: the links between documents are read from the columns that
 * already record them (`quotes.invoice_id`, `invoices.journal_entry_id`,
 * `vendor_payment.vendor_bill_id`…) through raw, tenant-scoped SQL driven by the declarative
 * registry in `document-flow.specs.ts`, resolved against TypeORM's runtime metadata by
 * `DocumentFlowCatalog`. A central module reaching into a dozen others' entities would be a
 * `private-import` and `foreign-entity-registration` boundary violation; this reaches into none.
 *
 * Everything in this file is the wire contract the client mirrors in
 * `features/relationship-map/data/relationship-map.models.ts`. Change both together.
 */

import { FlowDocumentType, FlowModule, FlowRelationCategory, FlowStatusKind, isOneOf } from '@virtex/shared/types';

/**
 * Type guard for an untrusted string (a route parameter).
 *
 * A membership test against the enum's values — never `value in SOME_RECORD`, which a request for a prototype key
 * (such as `__proto__`) satisfies through the prototype chain.
 */
export function isFlowDocumentType(value: unknown): value is FlowDocumentType {
  return isOneOf(Object.values(FlowDocumentType), value);
}

/** One document in the map. */
export interface FlowNode {
  /** Stable key `${type}:${id}`, used as the node id by the diagram and as the edge endpoints. */
  key: string;
  type: FlowDocumentType;
  id: string;
  module: FlowModule;
  /** i18n key for the type label, e.g. `relationship_map.doc.sales_invoice`. */
  typeKey: string;
  /** The human document number (`FAC-00128`, `OC-0007`). Null when the type has none, or restricted. */
  number: string | null;
  /** i18n key for a subtype badge (credit note, debit note). Null for the ordinary case. */
  subtypeKey: string | null;
  /** Free text (a journal entry's memo, an asset's name). Null when none, or restricted. */
  description: string | null;
  /** ISO date (`YYYY-MM-DD`) of the document, or null. */
  date: string | null;
  statusKind: FlowStatusKind;
  /** The raw status as stored, for a tooltip. */
  statusRaw: string | null;
  /**
   * The document's own status as a catalogue key («Cobrada»), when its type has one. The kind says
   * which colour; this says what the document is — «Cerrado» for a paid invoice read as if it had
   * been closed off (QA R3-M13).
   */
  statusKey?: string | null;
  /** Document total in `currencyCode` (null currency = the tenant's base currency), or null. */
  amount: number | null;
  currencyCode: string | null;
  /** Counterparty name (customer / supplier). Null when none, or restricted. */
  party: string | null;
  /** True for the single document the map was requested for. */
  root: boolean;
  /** Hops from the root along the graph (root = 0). */
  depth: number;
  /**
   * The caller may not read this document — no permission for its module, or it belongs to a branch
   * outside their scope. The node stays so the chain keeps its true shape, but every identifying
   * field (number, party, amount, date, status, description) is withheld.
   */
  restricted: boolean;
}

/** One business link between two documents. The arrow runs base → derived (source → target). */
export interface FlowEdge {
  /** Stable key `${from}|${to}|${relation}`. */
  key: string;
  /** `${type}:${id}` of the base (earlier) document. */
  from: string;
  /** `${type}:${id}` of the derived (later) document. */
  to: string;
  /** Machine name of the relation (`invoiced`, `posted`…). */
  relation: string;
  /** i18n key for the edge label, e.g. `relationship_map.rel.posted`. */
  relationKey: string;
  category: FlowRelationCategory;
}

/** Why the drawn graph is a subset of the real chain. All false means the map is complete. */
export interface FlowTruncation {
  /** The node cap was reached. */
  nodes: boolean;
  /** Documents exist beyond the depth limit. */
  depth: boolean;
  /** One document had more links of one kind than the map draws (an asset's 120 depreciations). */
  fanOut: boolean;
}

/** The full map returned to the client. */
export interface DocumentFlowMap {
  /** `${type}:${id}` of the document the map was requested for. */
  root: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  /** True when any of `truncation` is. */
  truncated: boolean;
  truncation: FlowTruncation;
  /** The limits this map was built under, after clamping the request's. */
  limits: { maxNodes: number; maxDepth: number };
  /** The furthest hop actually reached. */
  depthReached: number;
  /** ISO timestamp of the snapshot the map was read from. */
  generatedAt: string;
}

/** A document type the caller can open a map from, for the picker on the empty page. */
export interface FlowDocumentTypeInfo {
  type: FlowDocumentType;
  module: FlowModule;
  typeKey: string;
  /** The type has a document number the search can match. */
  searchable: boolean;
}

/** One search result: enough to recognise the document and open its map. */
export interface FlowDocumentSearchHit {
  key: string;
  type: FlowDocumentType;
  id: string;
  module: FlowModule;
  typeKey: string;
  number: string | null;
  description: string | null;
  date: string | null;
  party: string | null;
  amount: number | null;
  currencyCode: string | null;
  statusKind: FlowStatusKind;
  statusKey?: string | null;
}
