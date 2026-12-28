import type { RecordDestinationType } from './destinations.contract';

/** What the assistant's work, and what it finds, can be. */

/** How far a job of the AI engine got. */
export const AI_RUN_STATUSES = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED'] as const;
export type AiRunStatus = (typeof AI_RUN_STATUSES)[number];

/** What started a job of the AI engine. */
export const AI_RUN_TRIGGERS = ['SCHEDULED', 'MANUAL', 'EVENT'] as const;
export type AiRunTrigger = (typeof AI_RUN_TRIGGERS)[number];

/**
 * Where a series stands, and what to do about it.
 *
 *   - `STOCKOUT_RISK`: projected to run out before a reorder placed today would arrive.
 *   - `REORDER`: at or below its reorder point, with time to act.
 *   - `OVERSTOCK`: holding more than the cover target at the P90 of demand.
 *   - `DEAD_STOCK`: stock on hand and no demand in the history or the forecast.
 *   - `OK`: none of the above.
 */
export const AI_INVENTORY_STATUSES = ['STOCKOUT_RISK', 'REORDER', 'OVERSTOCK', 'DEAD_STOCK', 'OK'] as const;
export type AiInventoryStatus = (typeof AI_INVENTORY_STATUSES)[number];

/** What the list of what is running out is ordered by. */
export const INVENTORY_INSIGHT_SORTS = ['risk', 'top_sellers'] as const;
export type InventoryInsightSort = (typeof INVENTORY_INSIGHT_SORTS)[number];

/** How much something unusual deserves somebody's attention, least first. */
export const ANOMALY_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type AnomalySeverity = (typeof ANOMALY_SEVERITIES)[number];

/** What was decided about something unusual. */
export const ANOMALY_STATUSES = ['OPEN', 'CONFIRMED', 'DISMISSED'] as const;
export type AnomalyStatus = (typeof ANOMALY_STATUSES)[number];

/** The part of the company something unusual was seen in. */
export const ANOMALY_CATEGORIES = ['sales', 'purchases', 'inventory', 'cash', 'security'] as const;
export type AnomalyCategory = (typeof ANOMALY_CATEGORIES)[number];

/** What a person says of an alert, which is what the next ones learn from. */
export const ANOMALY_VERDICTS = ['USEFUL', 'FALSE_POSITIVE'] as const;
export type AnomalyVerdict = (typeof ANOMALY_VERDICTS)[number];

/** Which way the money of a forecast line goes. */
export const CASHFLOW_ITEM_KINDS = ['RECEIVABLE', 'PAYABLE'] as const;
export type CashflowItemKind = (typeof CASHFLOW_ITEM_KINDS)[number];

/** What the documents of a forecast are ordered by. */
export const CASHFLOW_ITEM_SORTS = ['amount', 'risk', 'expected'] as const;
export type CashflowItemSort = (typeof CASHFLOW_ITEM_SORTS)[number];

/** What a person says of an answer of the copilot. */
export const COPILOT_VERDICTS = ['UP', 'DOWN', 'REPORT'] as const;
export type CopilotVerdict = (typeof COPILOT_VERDICTS)[number];

/**
 * What became of an action the copilot proposed. `COMMITTING` is confirmed and still being carried
 * out.
 */
export const COPILOT_PROPOSAL_STATUSES = ['PROPOSED', 'COMMITTING', 'CONFIRMED', 'REJECTED', 'FAILED', 'EXPIRED'] as const;
export type CopilotProposalStatus = (typeof COPILOT_PROPOSAL_STATUSES)[number];

/** Where a proposal was made: talking to the copilot, or by a connected agent. */
export const COPILOT_PROPOSAL_CHANNELS = ['COPILOT', 'MCP'] as const;
export type CopilotProposalChannel = (typeof COPILOT_PROPOSAL_CHANNELS)[number];

/** Who says it. */
export const COPILOT_ROLES = ['user', 'assistant'] as const;
export type CopilotRole = (typeof COPILOT_ROLES)[number];

/** Why a figure the copilot used cannot be shown again. */
export const COPILOT_SOURCE_UNAVAILABLE = ['not_allowed', 'failed'] as const;
export type CopilotSourceUnavailable = (typeof COPILOT_SOURCE_UNAVAILABLE)[number];

/** How the copilot may draw figures. */
export const COPILOT_CHART_TYPES = ['line', 'area', 'column', 'bar', 'pie'] as const;
export type CopilotChartType = (typeof COPILOT_CHART_TYPES)[number];

/**
 * The master records data-quality checks for duplicates, offered by the modules that own them.
 *
 * Customers belong to sales, suppliers to purchasing, products to inventory; the duplicate check
 * reads all three without importing any — each registers a source here, with the permissions that
 * guard reading and editing its records, exactly as datasets register for import and export.
 */
export const DUPLICATE_ENTITY_TYPES = ['CUSTOMER', 'SUPPLIER', 'PRODUCT'] as const;
export type DuplicateEntityType = (typeof DUPLICATE_ENTITY_TYPES)[number];

/** What was decided about two records that look like one. `STALE`: one of them changed since. */
export const DUPLICATE_STATUSES = ['OPEN', 'SAME', 'NOT_DUPLICATE', 'STALE'] as const;
export type DuplicateStatus = (typeof DUPLICATE_STATUSES)[number];

/** What a person answers about two records that look like one. */
export const DUPLICATE_DECISIONS = ['SAME', 'NOT_DUPLICATE', 'OPEN'] as const;
export type DuplicateDecision = (typeof DUPLICATE_DECISIONS)[number];

/**
 * Which records are probably the same thing, and why. Pure, so the rules can be read and tested.
 *
 * ## Blocking, then scoring
 *
 * Comparing every record with every other is n² — a million pairs for a thousand customers.
 * Instead records are grouped by what duplicates share: the same tax id, e-mail, phone, code or
 * barcode, or a distinctive word of the name (one that few records use: «Comercial» joins half the
 * book and proves nothing). Only records that share a group are compared, and a group too large to
 * mean anything is skipped.
 *
 * ## The score
 *
 * - The same tax id or the same barcode is all but conclusive (0.98).
 * - Otherwise the names' trigram similarity carries it, raised by the same e-mail, phone or code.
 * - Two different tax ids are two different taxpayers, however alike the names: the score drops.
 *
 * Names are compared without accents, punctuation or legal suffixes (SRL, S.A., EIRL, Inc…), so
 * «Distribuidora Peña, S.R.L.» and «DISTRIBUIDORA PENA SRL» are the same name.
 */
export const DUPLICATE_REASONS = [
  'same_tax_id',
  'same_barcode',
  'same_email',
  'same_phone',
  'same_code',
  'similar_name',
  'different_tax_id',
] as const;
export type DuplicateReason = (typeof DUPLICATE_REASONS)[number];

/** What started an agent. */
export const AGENT_RUN_TRIGGERS = ['SCHEDULED', 'MANUAL', 'WORKFLOW'] as const;
export type AgentRunTrigger = (typeof AGENT_RUN_TRIGGERS)[number];

/** How an agent's run ended. */
export const AGENT_RUN_STATUSES = ['SUCCEEDED', 'FAILED', 'NOTHING_TO_DO'] as const;
export type AgentRunStatus = (typeof AGENT_RUN_STATUSES)[number];

/**
 * Whether a barcode read from a photo is a well-formed GTIN (EAN-8, UPC-A, EAN-13, GTIN-14).
 *
 * The last digit of every GTIN is a check digit over the others, so a single misread digit — the
 * commonest way a photo reading goes wrong — is caught arithmetically, with no model involved.
 * Codes of other lengths (internal labels, Code-128 with letters) cannot be checked this way and
 * are reported as `unchecked` rather than as wrong.
 */
export const GTIN_CHECKS = ['valid', 'invalid', 'unchecked'] as const;
export type GtinCheck = (typeof GTIN_CHECKS)[number];

/**
 * Where a record came from, when the AI had a hand in it (H-M7).
 *
 * An auditor looking at an invoice, a purchase order or a supplier bill can tell whether a person
 * typed it, the assistant drafted it, an agent raised it or it was read from a document — and, for
 * a read document, which fields were kept as the AI read them and which a person corrected. That
 * last list is also the honest measure of how well the reading works.
 *
 * Any module that creates a record with the AI's help writes here; the AI module owns the table
 * (`ai_record_provenance`) and serves it. A plain function over the caller's `EntityManager`, so the
 * row commits with the record it describes or rolls back with it.
 */
export const AI_PROVENANCE_SOURCES = ['AI_COPILOT', 'AI_CAPTURE', 'AI_AGENT', 'AI_RECONCILIATION', 'AI_MAIL', 'AI_MCP'] as const;
export type AiProvenanceSource = (typeof AI_PROVENANCE_SOURCES)[number];

/** What a job of the AI engine works out. */
export const AI_RUN_KINDS = ['FORECAST', 'ANOMALY', 'CASHFLOW', 'SCENARIO'] as const;
export type AiRunKind = (typeof AI_RUN_KINDS)[number];

/** A kind of record a tool returns, so an answer can link to the records it rests on. */
export type CopilotRecordType = Extract<RecordDestinationType, 'invoice' | 'quote' | 'purchase_order' | 'customer' | 'supplier' | 'product' | 'vendor_bill'>;

/** What a document the assistant proposes comes to: what the person reads before confirming it. Each kind adds its own. */
export interface DraftFigures extends Record<string, unknown> {
  currency: string;
  subtotal: number;
  tax: number;
  total: number;
  lines: Array<{ description: string; quantity: number; subtotal: number } & Record<string, unknown>>;
}
