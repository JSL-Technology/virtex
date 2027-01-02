import { Injectable } from '@nestjs/common';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { fiscalAuthorityOf, knownMarket } from '../../markets';
import { FiscalSubmissionService, owedFromOutageSql } from './fiscal-submission.service';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

const HOUR_MS = 60 * 60 * 1000;
/** How many of the oldest documents waiting are named; the count says how many there are. */
const NAMED = 10;

/** A document the authority has not received yet, as a screen names it. */
export interface WaitingDocument {
  submissionId: string;
  fiscalNumber: string | null;
  documentType: string | null;
  invoiceId: string | null;
  posSaleId: string | null;
  posSaleReturnId: string | null;
  vendorBillId: string | null;
  status: FiscalSubmissionStatus;
  issuedAt: Date;
  /** Since when it is owed because the authority could not be reached; null where that is not why it waits. */
  owedSince: Date | null;
  nextAttemptAt: Date | null;
}

/** Where the company stands with its authority, whatever its documents: what the settings card shows. */
export interface AuthorityStatusView {
  authority: string;
  /** Whether the authority answers, as the company's own exchanges found it. */
  exchange: {
    /** When the current outage was first found; null while the authority answers. */
    unreachableSince: Date | null;
    /** The latest exchange that found it unreachable, while the outage stands. */
    unreachableAt: Date | null;
    /** When the last outage ended: the authority decided on a document sent after it. */
    recoveredAt: Date | null;
    /** What the authority says of its own services: up, down, or null where it does not say. */
    announcedAvailable: boolean | null;
  };
  documents: {
    /** Not received by the authority yet, and still to be sent on their own. */
    waiting: number;
    /** Of them, those the outage kept from it: the ones the market's term counts for. */
    owedFromOutage: number;
    oldestOwedSince: Date | null;
    /** Hours the market gives to send them once the connection is back; null where it states none. */
    termHours: number | null;
    /**
     * The last moment to send them: the market's term from when the connection was back — the
     * authority's, or that of the till that issued the document cut off from here. Null while the
     * authority does not answer — the term has not started — and where nothing is owed.
     */
    deadline: Date | null;
    overdue: boolean;
    /** Received, with no verdict yet. */
    awaitingVerdict: number;
    /** No longer tried on their own: they wait for a person. */
    needsReview: number;
    /** The oldest of those waiting. */
    oldest: WaitingDocument[];
  };
  declarations: {
    /** Numbers declared void, and answers to received documents, the authority has not taken yet. */
    waiting: number;
    oldestWaitingSince: Date | null;
  };
}

/**
 * The state of the exchange with the authority, in one reading (QA-18).
 *
 * During an outage no screen said there was one, how many documents waited or how long was left to
 * send them: the product knew all three — it sends what is owed in order, once the authority
 * answers — and told nobody. The term is the market's (Decreto 587-24, art. 40.1: seventy-two hours,
 * counted from when the connection is restored), so there is no deadline during the outage, and
 * saying «seventy-two hours from now» then would be false.
 */
@Injectable()
export class AuthorityStatusService {
  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly submissions: FiscalSubmissionService,
  ) {}

  async status(organizationId: string, countryCode: string): Promise<AuthorityStatusView> {
    const country = countryCode.toUpperCase();
    const [reachability, documents, oldest, declarations, announcedAvailable] = await Promise.all([
      this.reachability(organizationId, country),
      this.documents(organizationId, country),
      this.oldestWaiting(organizationId, country),
      this.declarations(organizationId, country),
      this.submissions.authorityAvailability(organizationId, country),
    ]);
    const termHours = knownMarket(country)?.documents.contingency?.offlineTransmissionHours ?? null;
    const { connectionRestoredAt, ...owed } = documents;
    const deadline = termHours !== null && connectionRestoredAt ? new Date(connectionRestoredAt.getTime() + termHours * HOUR_MS) : null;
    return {
      authority: fiscalAuthorityOf(country),
      exchange: { ...reachability, announcedAvailable },
      documents: { ...owed, termHours, deadline, overdue: deadline !== null && Date.now() > deadline.getTime(), oldest },
      declarations,
    };
  }

  private async reachability(organizationId: string, country: string) {
    const [row]: Array<{ since: Date | null; latest: Date | null; recovered: Date | null }> = await this.db.query(
      `SELECT "unreachable_since" AS since, "unreachable_at" AS latest, "recovered_at" AS recovered
         FROM "fiscal_authority_reachability" WHERE "organization_id" = $1 AND "country_code" = $2`,
      [organizationId, country],
    );
    return { unreachableSince: dateOf(row?.since), unreachableAt: dateOf(row?.latest), recoveredAt: dateOf(row?.recovered) };
  }

  /**
   * The term of each document owed runs from when ITS connection came back: the authority's, for one
   * issued while it did not answer; the till's, for one signed at a till cut off from here (R-05),
   * which was issued before this server received it. The deadline shown is the first of them.
   */
  private async documents(organizationId: string, country: string) {
    const [row]: Array<{
      waiting: number;
      owed: number;
      oldest: Date | null;
      restored: Date | null;
      awaiting: number;
      review: number;
    }> = await this.db.query(
      `SELECT count(*) FILTER (WHERE ${WAITING})::int AS waiting,
              count(*) FILTER (WHERE ${owedFromOutageSql('s')})::int AS owed,
              min(s.contingency_since) FILTER (WHERE ${owedFromOutageSql('s')}) AS oldest,
              min(GREATEST(r.recovered_at, CASE WHEN s.contingency_since < s.created_at THEN s.created_at END))
                FILTER (WHERE ${owedFromOutageSql('s')} AND r.unreachable_since IS NULL) AS restored,
              count(*) FILTER (WHERE s.status IN ('SENT', 'UNKNOWN') AND s.review_required_at IS NULL)::int AS awaiting,
              count(*) FILTER (WHERE s.review_required_at IS NOT NULL)::int AS review
         FROM fiscal_submissions s
         LEFT JOIN fiscal_authority_reachability r ON r.organization_id = s.organization_id AND r.country_code = s.country_code
        WHERE s.organization_id = $1 AND s.country_code = $2 AND ${OPEN}`,
      [organizationId, country],
    );
    return {
      waiting: row.waiting,
      owedFromOutage: row.owed,
      oldestOwedSince: dateOf(row.oldest),
      connectionRestoredAt: dateOf(row.restored),
      awaitingVerdict: row.awaiting,
      needsReview: row.review,
    };
  }

  private oldestWaiting(organizationId: string, country: string): Promise<WaitingDocument[]> {
    return this.db.query(
      `SELECT s.id AS "submissionId", s.fiscal_number AS "fiscalNumber", s.document_type AS "documentType",
              s.invoice_id AS "invoiceId", s.pos_sale_id AS "posSaleId", s.pos_sale_return_id AS "posSaleReturnId",
              s.vendor_bill_id AS "vendorBillId", s.status, s.created_at AS "issuedAt",
              CASE WHEN ${owedFromOutageSql('s')} THEN s.contingency_since END AS "owedSince",
              s.next_attempt_at AS "nextAttemptAt"
         FROM fiscal_submissions s
        WHERE s.organization_id = $1 AND s.country_code = $2 AND ${OPEN} AND ${WAITING}
        ORDER BY s.created_at, s.id
        LIMIT $3`,
      [organizationId, country, NAMED],
    );
  }

  private async declarations(organizationId: string, country: string) {
    const [row]: Array<{ waiting: number; oldest: Date | null }> = await this.db.query(
      `SELECT count(*)::int AS waiting, min(e.created_at) AS oldest
         FROM fiscal_document_events e
        WHERE e.organization_id = $1 AND e.country_code = $2 AND e.status IN ('PENDING', 'CONTINGENCY')
          AND (e.stretch_closed_at IS NOT NULL OR e.received_document_id IS NOT NULL)`,
      [organizationId, country],
    );
    return { waiting: row.waiting, oldestWaitingSince: dateOf(row.oldest) };
  }
}

/** Every status that is not the authority's last word: what the counts read, by `IDX_fiscal_submissions_due`. */
const OPEN = `s.status IN ('PENDING', 'ERROR', 'NOT_CONFIGURED', 'CONTINGENCY', 'SENT', 'UNKNOWN')`;
/** Not received by the authority, and still sent by the outbox on its own. */
const WAITING = `(s.status IN ('PENDING', 'ERROR', 'NOT_CONFIGURED', 'CONTINGENCY') AND s.review_required_at IS NULL)`;

function dateOf(value: Date | string | null | undefined): Date | null {
  return value ? new Date(value) : null;
}
