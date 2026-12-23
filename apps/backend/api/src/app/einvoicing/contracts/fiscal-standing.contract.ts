import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';

/** Anything that can run a parameterised query: a DataSource or an EntityManager. */
interface Queryable {
  query(sql: string, parameters?: unknown[]): Promise<unknown>;
}

/**
 * Where an electronic document stands with the authority, in the words published to other programs.
 *
 * Fewer than the statuses kept inside, and stable: what an integration does with a document that
 * could not be built, whose fate is unknown or whose company lacks a certificate is the same — a
 * person has to look at it.
 */
export const PUBLIC_FISCAL_STATUSES = [
  'PENDING',
  'SENT',
  'CONTINGENCY',
  'ACCEPTED',
  'ACCEPTED_WITH_OBSERVATIONS',
  'REJECTED',
  'NEEDS_ATTENTION',
  'WITHDRAWN',
] as const;
export type PublicFiscalStatus = (typeof PUBLIC_FISCAL_STATUSES)[number];

const PUBLIC: Record<FiscalSubmissionStatus, PublicFiscalStatus> = {
  [FiscalSubmissionStatus.PENDING]: 'PENDING',
  [FiscalSubmissionStatus.SENT]: 'SENT',
  [FiscalSubmissionStatus.CONTINGENCY]: 'CONTINGENCY',
  [FiscalSubmissionStatus.ACCEPTED]: 'ACCEPTED',
  [FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS]: 'ACCEPTED_WITH_OBSERVATIONS',
  [FiscalSubmissionStatus.REJECTED]: 'REJECTED',
  [FiscalSubmissionStatus.WITHDRAWN]: 'WITHDRAWN',
  [FiscalSubmissionStatus.ERROR]: 'NEEDS_ATTENTION',
  [FiscalSubmissionStatus.UNKNOWN]: 'NEEDS_ATTENTION',
  [FiscalSubmissionStatus.NOT_CONFIGURED]: 'NEEDS_ATTENTION',
};

export function publicFiscalStatus(status: FiscalSubmissionStatus): PublicFiscalStatus {
  return PUBLIC[status];
}

export interface FiscalStanding {
  status: PublicFiscalStatus;
  /** The authority's receipt of the document. */
  trackingId: string | null;
  securityCode: string | null;
  verificationUrl: string | null;
  /** What the authority said of it, verbatim. */
  authorityMessages: string[];
}

/**
 * The standing of each invoice's own electronic document; an invoice without one is not in the map.
 * The e-CF that replaces a comprobante issued on paper is not the invoice's: it goes to the
 * authority only, and the buyer's document is still the paper one.
 */
export async function fiscalStandingOf(db: Queryable, organizationId: string, invoiceIds: readonly string[]): Promise<Map<string, FiscalStanding>> {
  if (!invoiceIds.length) return new Map();
  const rows = (await db.query(
    `SELECT "invoice_id" AS "invoiceId", "status", "tracking_id" AS "trackingId", "document_key" AS "securityCode",
            "verification_url" AS "verificationUrl", "messages"
       FROM "fiscal_submissions"
      WHERE "organization_id" = $1 AND "invoice_id" = ANY($2::uuid[]) AND "replaces_fiscal_number" IS NULL`,
    [organizationId, invoiceIds],
  )) as Array<Omit<FiscalStanding, 'status' | 'authorityMessages'> & { invoiceId: string; status: FiscalSubmissionStatus; messages: string[] | null }>;
  return new Map(
    rows.map(({ invoiceId, status, messages, ...rest }) => [invoiceId, { ...rest, status: publicFiscalStatus(status), authorityMessages: messages ?? [] }]),
  );
}
