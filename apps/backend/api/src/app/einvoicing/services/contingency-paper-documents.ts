import type { EntityManager } from 'typeorm';
import type { MarketContingencyPolicy } from '../../markets/contracts/documents';
import { fiscalDocumentTypesFor } from '../../markets';
import { organizationTimeZoneOf } from '../../organizations/contracts/fiscal-today.contract';

/**
 * The pre-printed documents a company issued under a declared contingency, and where the electronic
 * document that replaces each one stands (Decreto 587-24, art. 41; Informe Técnico e-CF, §19.2.3:
 * «deberá reemplazar los comprobantes no electrónicos emitidos durante el período de contingencia»
 * — all of them, not only the invoices).
 *
 * One definition, in SQL, read by the counts a contingency shows, by the list of what is owed, and
 * by the replacement itself: three readings of the same question that used to be three queries, two
 * of which loaded every document of the period to count them.
 */

/** Where a company records a pre-printed document of its own. */
export type PaperDocumentKind = 'INVOICE' | 'POS_SALE' | 'POS_RETURN' | 'PURCHASE';

/** Where the replacement of a pre-printed document stands. */
export const REPLACEMENT_STATES = ['PENDING', 'IN_PROCESS', 'ATTENTION', 'REPLACED'] as const;
export type ReplacementState = (typeof REPLACEMENT_STATES)[number];

/** How many documents a page of the list holds at most. */
export const MAX_PAGE = 200;
/**
 * How many documents one request replaces at most. Each one draws its number and is built and
 * checked in a transaction of its own; a till's whole contingency is thousands of them, and no
 * request, nor any proxy in front of it, waits for that.
 */
export const MAX_BATCH = 100;

/** A pre-printed document, by the record that holds it: exactly one of the four. */
export interface PaperDocumentRef {
  invoiceId?: string | null;
  posSaleId?: string | null;
  posSaleReturnId?: string | null;
  vendorBillId?: string | null;
}

/** The property of a reference, and the column of a submission, each kind is named by. */
export const PAPER_DOCUMENT_COLUMNS = {
  INVOICE: { property: 'invoiceId', column: 'invoice_id' },
  POS_SALE: { property: 'posSaleId', column: 'pos_sale_id' },
  POS_RETURN: { property: 'posSaleReturnId', column: 'pos_sale_return_id' },
  PURCHASE: { property: 'vendorBillId', column: 'vendor_bill_id' },
} as const satisfies Record<PaperDocumentKind, { property: keyof PaperDocumentRef; column: string }>;

/** Which record a reference names; null unless it names exactly one. */
export function paperDocumentOf(ref: PaperDocumentRef): { kind: PaperDocumentKind; id: string } | null {
  const named = (Object.keys(PAPER_DOCUMENT_COLUMNS) as PaperDocumentKind[]).flatMap((kind) => {
    const id = ref[PAPER_DOCUMENT_COLUMNS[kind].property];
    return id ? [{ kind, id }] : [];
  });
  return named.length === 1 ? named[0] : null;
}

/** A pre-printed document of a contingency as the query reads it. */
export interface PaperDocumentRow {
  contingency_id: string;
  contingency_ended_at: Date | null;
  kind: PaperDocumentKind;
  id: string;
  fiscal_number: string;
  document_type: string;
  /** `YYYY-MM-DD`: the date printed on it, which its replacement cites. */
  issued_on: string;
  party: string | null;
  total: string;
  /** Null for a till's, which sells in the company's own currency. */
  currency_code: string | null;
  state: ReplacementState;
  submission_id: string | null;
  /** Its place in the period, fixed width and to the microsecond: a page never repeats a document. */
  position: string;
}

export type PaperDocumentCounts = Record<ReplacementState, number>;

export const NO_PAPER_DOCUMENTS: Readonly<PaperDocumentCounts> = Object.freeze({ PENDING: 0, IN_PROCESS: 0, ATTENTION: 0, REPLACED: 0 });

/** What narrows a reading: a contingency, a state, one document, or what comes after a position. */
export interface PaperDocumentFilter {
  contingencyId?: string | null;
  state?: ReplacementState | null;
  document?: { kind: PaperDocumentKind; id: string } | null;
  after?: string | null;
  limit?: number;
  offset?: number;
}

/**
 * The state of a replacement, from its submission (alias `s`). Accepted, it is done; rejected, or
 * left for a person, it needs one; anything else is on its way. No submission: nobody replaced it.
 */
const STATE = `CASE
  WHEN s.id IS NULL THEN 'PENDING'
  WHEN s.status IN ('ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS') THEN 'REPLACED'
  WHEN s.status IN ('REJECTED', 'WITHDRAWN') OR s.review_required_at IS NOT NULL THEN 'ATTENTION'
  ELSE 'IN_PROCESS'
END`;

/**
 * Every pre-printed document of the contingency aliased `c`: issued between its start and its end
 * (or now), at a branch it covers, of a type the market replaces.
 *
 * Left out: one voided — it is not a comprobante anymore; it is declared in the annulled-documents
 * return and there is nothing to replace. One a credit note reversed is not voided in that sense: it
 * was issued, its note was too, and both are replaced.
 *
 * A purchase records its date and not its moment, so it belongs to the contingency by its day; on a
 * day one ended and another began, to the one it was replaced under, or else to the later.
 *
 * Parameters: $1 the company, $2 the replaced types, $3 those the company issues as the buyer,
 * $4 the company's time zone.
 */
const UNDER_CONTINGENCY = `
  SELECT 'INVOICE'::text AS kind, d.id, d.fiscal_number::text, d.fiscal_document_type::text AS document_type, d.issued_at,
         to_char(d."issueDate", 'YYYY-MM-DD') AS issued_on, d."customerName"::text AS party, d.total, d.currency_code::text,
         s.id AS submission_id, ${STATE} AS state
    FROM invoices d
    LEFT JOIN fiscal_submissions s ON s.invoice_id = d.id
   WHERE d.organization_id = $1 AND d.fiscal_document_type = ANY($2::text[]) AND d.fiscal_number IS NOT NULL
     AND d.issued_at >= c.started_at AND d.issued_at <= COALESCE(c.ended_at, now())
     AND (c.scope = 'TOTAL' OR d.branch_id = ANY(c.branch_ids))
     AND NOT (d.status = 'Void' AND d.cancellation_mode IS DISTINCT FROM 'CREDIT_NOTE')
  UNION ALL
  SELECT 'POS_SALE', d.id, d.fiscal_number, d.fiscal_document_type, d."createdAt",
         to_char(d."createdAt" AT TIME ZONE $4, 'YYYY-MM-DD'), d."customerName", d.total, NULL, s.id, ${STATE}
    FROM pos_sales d
    LEFT JOIN fiscal_submissions s ON s.pos_sale_id = d.id
   WHERE d.organization_id = $1 AND d.fiscal_document_type = ANY($2::text[]) AND d.fiscal_number IS NOT NULL
     AND d."createdAt" >= c.started_at AND d."createdAt" <= COALESCE(c.ended_at, now())
     AND (c.scope = 'TOTAL' OR d.branch_id = ANY(c.branch_ids))
     AND d.status = 'PAID'
  UNION ALL
  SELECT 'POS_RETURN', d.id, d.fiscal_number, d.fiscal_document_type, d.created_at,
         to_char(d.created_at AT TIME ZONE $4, 'YYYY-MM-DD'), sale."customerName", d.total, NULL, s.id, ${STATE}
    FROM pos_sale_returns d
    JOIN pos_sales sale ON sale.id = d.pos_sale_id AND sale.organization_id = d.organization_id
    LEFT JOIN fiscal_submissions s ON s.pos_sale_return_id = d.id
   WHERE d.organization_id = $1 AND d.fiscal_document_type = ANY($2::text[]) AND d.fiscal_number IS NOT NULL
     AND d.created_at >= c.started_at AND d.created_at <= COALESCE(c.ended_at, now())
     AND (c.scope = 'TOTAL' OR d.branch_id = ANY(c.branch_ids))
  UNION ALL
  SELECT 'PURCHASE', d.id, d.supplier_fiscal_number, t.code, d.date::timestamp AT TIME ZONE $4,
         to_char(d.date, 'YYYY-MM-DD'), supplier.name, d.total, d.currency_code, s.id, ${STATE}
    FROM vendor_bills d
    JOIN unnest($3::text[]) AS t(code) ON starts_with(upper(d.supplier_fiscal_number), t.code)
    JOIN suppliers supplier ON supplier.id = d.vendor_id
    LEFT JOIN fiscal_submissions s ON s.vendor_bill_id = d.id
   WHERE d.organization_id = $1 AND d.self_issued_document_type IS NULL
     AND d.date >= (c.started_at AT TIME ZONE $4)::date AND d.date <= (COALESCE(c.ended_at, now()) AT TIME ZONE $4)::date
     AND (c.scope = 'TOTAL' OR d.branch_id = ANY(c.branch_ids))
     AND d.status IN ('OPEN', 'PARTIALLY_PAID', 'PAID')
     AND CASE WHEN s.contingency_id IS NOT NULL THEN s.contingency_id = c.id
              ELSE NOT EXISTS (SELECT 1 FROM fiscal_contingencies later
                                WHERE later.organization_id = $1 AND later.started_at > c.started_at
                                  AND (later.started_at AT TIME ZONE $4)::date <= d.date
                                  AND (later.scope = 'TOTAL' OR d.branch_id = ANY(later.branch_ids))) END`;

/** A document's place in its period as text: UTC, to the microsecond, then its id. */
const POSITION = `to_char(p.issued_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US') || '|' || p.id::text`;

/** The first four parameters of every reading, from the market's policy and the company's clock. */
async function scopeParameters(
  manager: EntityManager,
  organizationId: string,
  countryCode: string,
  policy: MarketContingencyPolicy,
): Promise<unknown[]> {
  const replaced = Object.keys(policy.electronicEquivalent);
  const asBuyer = new Set(
    fiscalDocumentTypesFor(countryCode)
      .filter((type) => type.side === 'purchase')
      .map((type) => type.code),
  );
  return [
    organizationId,
    replaced.filter((type) => !asBuyer.has(type)),
    replaced.filter((type) => asBuyer.has(type)),
    await organizationTimeZoneOf(manager, organizationId),
  ];
}

/** The documents of the company's contingencies, in the order they were issued. */
export async function readPaperDocuments(
  manager: EntityManager,
  organizationId: string,
  countryCode: string,
  policy: MarketContingencyPolicy,
  filter: PaperDocumentFilter = {},
): Promise<PaperDocumentRow[]> {
  const scope = await scopeParameters(manager, organizationId, countryCode, policy);
  return manager.query(
    `SELECT c.id AS contingency_id, c.ended_at AS contingency_ended_at, p.kind, p.id, p.fiscal_number, p.document_type,
            p.issued_on, p.party, p.total, p.currency_code, p.state, p.submission_id, ${POSITION} AS position
       FROM fiscal_contingencies c CROSS JOIN LATERAL (${UNDER_CONTINGENCY}) p
      WHERE c.organization_id = $1
        AND ($5::uuid IS NULL OR c.id = $5)
        AND ($6::text IS NULL OR p.state = $6)
        AND ($7::text IS NULL OR (p.kind = $7 AND p.id = $8::uuid))
        AND ($9::text IS NULL OR ${POSITION} > $9)
      ORDER BY c.started_at DESC, position
      LIMIT $10 OFFSET $11`,
    [
      ...scope,
      filter.contingencyId ?? null,
      filter.state ?? null,
      filter.document?.kind ?? null,
      filter.document?.id ?? null,
      filter.after ?? null,
      filter.limit ?? 100,
      filter.offset ?? 0,
    ],
  );
}

/** How many documents of each contingency are in each state; a contingency with none is absent. */
export async function countPaperDocuments(
  manager: EntityManager,
  organizationId: string,
  countryCode: string,
  policy: MarketContingencyPolicy,
  contingencyIds?: readonly string[],
): Promise<Map<string, PaperDocumentCounts>> {
  const counts = new Map<string, PaperDocumentCounts>();
  if (contingencyIds && contingencyIds.length === 0) return counts;
  const scope = await scopeParameters(manager, organizationId, countryCode, policy);
  const rows: Array<{ contingency_id: string; state: ReplacementState; n: number }> = await manager.query(
    `SELECT c.id AS contingency_id, p.state, count(*)::int AS n
       FROM fiscal_contingencies c CROSS JOIN LATERAL (${UNDER_CONTINGENCY}) p
      WHERE c.organization_id = $1 AND ($5::uuid[] IS NULL OR c.id = ANY($5))
      GROUP BY c.id, p.state`,
    [...scope, contingencyIds ? [...contingencyIds] : null],
  );
  for (const row of rows) {
    const entry = counts.get(row.contingency_id) ?? { ...NO_PAPER_DOCUMENTS };
    entry[row.state] = row.n;
    counts.set(row.contingency_id, entry);
  }
  return counts;
}

