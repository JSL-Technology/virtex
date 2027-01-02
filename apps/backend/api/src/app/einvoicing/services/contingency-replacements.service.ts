import { Injectable, Logger } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { FiscalSubmission, FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalContingency } from '../entities/fiscal-contingency.entity';
import { UnreceivedCause } from '../entities/fiscal-submission-rejection.entity';
import { FiscalRangeService } from './fiscal-range.service';
import { FiscalRejectionService, RejectedDocumentRef } from './fiscal-rejection.service';
import { FiscalSubmissionService, visibleSubmission, VisibleSubmission } from './fiscal-submission.service';
import { SigningReadinessService } from './signing-readiness.service';
import {
  countPaperDocuments,
  MAX_BATCH,
  MAX_PAGE,
  NO_PAPER_DOCUMENTS,
  PAPER_DOCUMENT_COLUMNS,
  PaperDocumentCounts,
  PaperDocumentKind,
  paperDocumentOf,
  PaperDocumentRef,
  PaperDocumentRow,
  readPaperDocuments,
  ReplacementState,
} from './contingency-paper-documents';
import { FiscalRegimeRegistry } from '../regimes/fiscal-regime.registry';
import { BadRequestError, ConflictError, isLocalizedError, NotFoundError } from '../../i18n/localized.exception';
import { AuthorityMessageView, authorityMessagesOf, fiscalNumberText, knownMarket } from '../../markets';
import type { MarketContingencyPolicy } from '../../markets/contracts/documents';
import { organizationBaseCurrency } from '../../organizations/contracts/base-currency.contract';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';
import { companyCountryOf } from '../../organizations/contracts/company.contract';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { SelfIssuedPurchaseRegistry, VENDOR_BILL_PURCHASES } from '../../contracts/fiscal-records/self-issued-purchase.contract';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Documents in a page of the list, and in a batch replaced, where the caller asks for no number. */
const DEFAULT_PAGE = 50;
const DEFAULT_BATCH = 50;

/** The electronic document that replaces a pre-printed one, and where it stands. */
export interface ReplacementView {
  submissionId: string;
  fiscalNumber: string | null;
  status: FiscalSubmissionStatus;
  /** Why the authority holds no valid document under it, or null where it may hold one. */
  cause: UnreceivedCause | null;
  authorityMessages: AuthorityMessageView[];
  /** This application's own notice on where it stands, by key and parameters. */
  notice: { messageKey: string; params: Record<string, unknown> } | null;
  /** Why its regime refused to build it, for one never received. */
  refusal: Array<{ messageKey: string; params: Record<string, unknown> }>;
}

/** A pre-printed document issued under a contingency, and its replacement where it has one. */
export interface ContingencyDocumentView extends Required<PaperDocumentRef> {
  contingencyId: string;
  kind: PaperDocumentKind;
  fiscalNumber: string;
  documentType: string;
  /** The type of the e-CF that replaces it. */
  electronicType: string;
  /** `YYYY-MM-DD`: the date printed on it. */
  issuedOn: string;
  party: string | null;
  total: number;
  currencyCode: string;
  state: ReplacementState;
  /** The last moment to send its replacement; null while the contingency is open. */
  deadline: Date | null;
  overdue: boolean;
  replacement: ReplacementView | null;
}

export interface ContingencyDocumentPage {
  items: ContingencyDocumentView[];
  /** How many there are in each state, whichever the page shows. */
  counts: PaperDocumentCounts;
}

/** Why one document of a batch was not replaced, by key: the screen says it in its own language. */
export interface ReplacementFailure {
  number: string;
  messageKey: string;
  params: Record<string, unknown>;
}

export interface ReplacementBatch {
  replaced: Array<{ number: string; replacement: string | null }>;
  failed: ReplacementFailure[];
  /** Where the next batch starts; null once every pending document was looked at. */
  next: string | null;
}

/**
 * The electronic documents that replace what was issued on paper during a declared contingency
 * (Decreto 587-24, art. 41; Informe Técnico e-CF, §19.2.3).
 *
 * Each pre-printed document — an invoice, a till sale, a till's credit note, or the comprobante the
 * company issued itself for a purchase — is replaced by an e-CF of the equivalent type that cites it
 * (CodigoModificacion 4), once the contingency has ended and within thirty days of its end. It goes
 * to the authority only. The document keeps the paper number its receiver holds; the replacing number
 * lives on the submission that transmits it, and so does everything that happens to it afterwards: a
 * rejected replacement is corrected and sent again here, and the paper document stays valid all along.
 */
@Injectable()
export class ContingencyReplacementsService {
  private readonly logger = new Logger(ContingencyReplacementsService.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly ranges: FiscalRangeService,
    private readonly submissions: FiscalSubmissionService,
    private readonly registry: FiscalRegimeRegistry,
    private readonly rejections: FiscalRejectionService,
    private readonly signing: SigningReadinessService,
    private readonly purchases: SelfIssuedPurchaseRegistry,
  ) {}

  /** The pre-printed documents of the company's contingencies, a page at a time, oldest first. */
  async list(
    organizationId: string,
    query: { contingencyId?: string; state?: ReplacementState; limit?: number; offset?: number } = {},
  ): Promise<ContingencyDocumentPage> {
    const manager = this.db.manager;
    const country = await companyCountryOf(manager, organizationId);
    const policy = knownMarket(country)?.documents.contingency ?? null;
    if (!country || !policy) return { items: [], counts: { ...NO_PAPER_DOCUMENTS } };
    const rows = await readPaperDocuments(manager, organizationId, country, policy, {
      contingencyId: query.contingencyId,
      state: query.state,
      limit: Math.min(Math.max(query.limit ?? DEFAULT_PAGE, 1), MAX_PAGE),
      offset: Math.max(query.offset ?? 0, 0),
    });
    const counted = await countPaperDocuments(manager, organizationId, country, policy, query.contingencyId ? [query.contingencyId] : undefined);
    const counts = { ...NO_PAPER_DOCUMENTS };
    for (const entry of counted.values()) for (const state of Object.keys(counts) as ReplacementState[]) counts[state] += entry[state];
    return { items: await this.viewsOf(manager, organizationId, policy, rows), counts };
  }

  /**
   * Issue the e-CF that replaces one pre-printed document, and transmit it.
   *
   * The number is drawn from the company's range of the equivalent electronic type in the same
   * transaction that records the obligation to transmit it (the outbox) and that checks the document
   * against its regime's rules, so no number is spent on a replacement nobody sends, nor on one the
   * authority would refuse. Transmission follows the commit, like every other e-CF.
   */
  async replace(organizationId: string, ref: PaperDocumentRef): Promise<VisibleSubmission> {
    const document = paperDocumentOf(ref);
    if (!document) throw new BadRequestError('einvoicing.replacement_names_one_document');
    await this.assertReady(this.db.manager, organizationId);
    const issued = await this.issue(organizationId, document);
    try {
      const transmitted = await this.submissions.processSubmission(issued.submissionId, organizationId);
      if (transmitted) return visibleSubmission(transmitted);
    } catch (error) {
      // The number is spent and the document owed whatever the outcome now: the reconciler goes on.
      this.logger.warn(`Replacement ${issued.submissionId} will be retried: ${(error as Error).message}`);
    }
    return visibleSubmission(
      await this.db.getRepository(FiscalSubmission).findOneOrFail({ where: { id: issued.submissionId, organizationId } }),
    );
  }

  /**
   * Replace the pending documents of an ended contingency, some at a time, in the order they were
   * issued. Each is numbered and checked here and sent afterwards, so a request answers in seconds
   * however many there are; `next` says where to go on. One that fails is reported with its reason
   * and does not stop the others.
   */
  async replaceBatch(organizationId: string, contingencyId: string, options: { limit?: number; after?: string | null } = {}): Promise<ReplacementBatch> {
    const manager = this.db.manager;
    const country = await companyCountryOf(manager, organizationId);
    const policy = this.requirePolicy(country);
    const contingency = await manager.findOne(FiscalContingency, { where: { id: contingencyId, organizationId } });
    if (!contingency) throw new NotFoundError('einvoicing.contingency_not_found');
    if (!contingency.endedAt) throw new BadRequestError('einvoicing.replacement_contingency_still_open');
    await this.assertReady(manager, organizationId);

    const limit = Math.min(Math.max(options.limit ?? DEFAULT_BATCH, 1), MAX_BATCH);
    const pending = await readPaperDocuments(manager, organizationId, country as string, policy, {
      contingencyId,
      state: 'PENDING',
      after: options.after,
      limit,
    });
    const batch: ReplacementBatch = { replaced: [], failed: [], next: pending.length === limit ? pending[pending.length - 1].position : null };
    const owed: string[] = [];
    for (const row of pending) {
      try {
        const issued = await this.issue(organizationId, { kind: row.kind, id: row.id });
        owed.push(issued.submissionId);
        batch.replaced.push({ number: row.fiscal_number, replacement: issued.fiscalNumber });
      } catch (error) {
        batch.failed.push(this.failureOf(row.fiscal_number, error));
      }
    }
    this.transmitLater(organizationId, owed);
    return batch;
  }

  /**
   * Send again, corrected, a replacement the authority rejected or never received. What was wrong is
   * corrected where it is recorded — the customer, the supplier — and the document is built from it
   * again: under the same number where the authority did not spend it, under a new one otherwise. The
   * paper document is not touched.
   */
  async reissue(organizationId: string, submissionId: string, reason: string, actorUserId: string | null): Promise<VisibleSubmission> {
    await this.db.transaction(async (manager) => {
      const found = await manager.findOne(FiscalSubmission, { where: { id: submissionId, organizationId } });
      const ref = found?.replacesFiscalNumber ? documentRefOf(found) : null;
      if (!ref) throw new NotFoundError('einvoicing.replacement_not_found');
      await this.assertReady(manager, organizationId);
      const locked = await this.rejections.lockUnreceived(manager, organizationId, ref);
      await this.rejections.reissueReplacement(manager, organizationId, locked, {
        today: await organizationToday(manager, organizationId),
        actorUserId,
        reason,
      });
      await this.restated(manager, organizationId, 'vendorBillId' in ref ? ref.vendorBillId : null);
      await this.submissions.assertSubmissionIssuable(manager, organizationId, submissionId);
    });
    const sent = await this.submissions.processSubmission(submissionId, organizationId).catch((error: Error) => {
      this.logger.warn(`Replacement ${submissionId} will be retried: ${error.message}`);
      return null;
    });
    return visibleSubmission(sent ?? (await this.db.getRepository(FiscalSubmission).findOneOrFail({ where: { id: submissionId, organizationId } })));
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /**
   * A purchase's replacement is built from its supplier as corrected on their record, the way the
   * purchase's own document is sent again after a rejection: Purchasing takes the supplier again
   * (`SelfIssuedPurchaseSource.restateCounterparty`). A sale's replacement is corrected on the sale
   * (`InvoiceRejectionService`), so nothing is taken again here.
   */
  private async restated(manager: EntityManager, organizationId: string, vendorBillId: string | null | undefined): Promise<void> {
    if (!vendorBillId) return;
    await this.purchases.requireSource(VENDOR_BILL_PURCHASES).restateCounterparty(manager, organizationId, vendorBillId);
  }

  /** Number, record and check the replacement of one document, in a transaction of its own. */
  private async issue(
    organizationId: string,
    document: { kind: PaperDocumentKind; id: string },
  ): Promise<{ submissionId: string; fiscalNumber: string }> {
    return this.db.transaction(async (manager) => {
      const country = await companyCountryOf(manager, organizationId);
      const policy = this.requirePolicy(country);
      const adapter = this.registry.forCountry(country);
      if (!adapter) throw new BadRequestError('einvoicing.contingency_not_in_market', { country });

      const recorded = await this.lockDocument(manager, organizationId, document);
      if (!recorded) throw new NotFoundError('einvoicing.replacement_document_not_found');
      const [paper] = await readPaperDocuments(manager, organizationId, country, policy, { document, limit: 1 });
      if (!paper) {
        // Of a type nobody replaces, annulled since, or issued under no declaration.
        const replaceable = Object.keys(policy.electronicEquivalent).some((type) =>
          recorded.documentType ? type === recorded.documentType : recorded.fiscalNumber.toUpperCase().startsWith(type),
        );
        if (!replaceable) {
          throw new BadRequestError('einvoicing.replacement_document_not_paper', { number: recorded.fiscalNumber });
        }
        if (recorded.annulled) throw new BadRequestError('einvoicing.replacement_document_annulled', { number: recorded.fiscalNumber });
        throw new BadRequestError('einvoicing.replacement_outside_contingency', { number: recorded.fiscalNumber });
      }
      if (!paper.contingency_ended_at) throw new BadRequestError('einvoicing.replacement_contingency_still_open');
      if (paper.submission_id) {
        const existing = await manager.findOne(FiscalSubmission, { where: { id: paper.submission_id, organizationId } });
        throw alreadyReplaced(paper.fiscal_number, existing?.fiscalNumber);
      }

      const drawn = await this.ranges.drawNext(manager, {
        organizationId,
        countryCode: country,
        documentType: policy.electronicEquivalent[paper.document_type],
        today: await organizationToday(manager, organizationId),
      });
      const fiscalNumber = fiscalNumberText(country, { sequence: drawn.number, series: drawn.series, documentType: drawn.documentType });
      let submissionId: string;
      try {
        const [row] = await manager.query(
          `INSERT INTO fiscal_submissions
             (organization_id, ${PAPER_DOCUMENT_COLUMNS[document.kind].column}, country_code, regime, fiscal_number, document_type, status,
              replaces_fiscal_number, replaces_issued_on, contingency_id, sequence_expires_on)
           VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7, $8, $9, $10)
           RETURNING id`,
          [
            organizationId,
            document.id,
            adapter.countryCode,
            adapter.regime,
            fiscalNumber,
            drawn.documentType,
            paper.fiscal_number,
            paper.issued_on,
            paper.contingency_id,
            drawn.validUntil,
          ],
        );
        submissionId = row.id;
      } catch (error) {
        // The same paper number on two records, or two requests at once: one replacement each.
        if ((error as { code?: string }).code === '23505') throw alreadyReplaced(paper.fiscal_number, null);
        throw error;
      }
      await this.restated(manager, organizationId, document.kind === 'PURCHASE' ? document.id : null);
      await this.submissions.assertSubmissionIssuable(manager, organizationId, submissionId);
      this.logger.log(`Organization ${organizationId}: ${paper.fiscal_number} replaced by ${fiscalNumber}`);
      return { submissionId, fiscalNumber };
    });
  }

  /**
   * The record that holds a document, locked for the transaction: what is replaced is not annulled
   * meanwhile, and two requests for the same document go one after the other.
   */
  private async lockDocument(
    manager: EntityManager,
    organizationId: string,
    { kind, id }: { kind: PaperDocumentKind; id: string },
  ): Promise<{ fiscalNumber: string; documentType: string | null; annulled: boolean } | null> {
    const [row]: Array<{ fiscal_number: string | null; document_type: string | null; annulled: boolean }> = await manager.query(LOCK[kind], [
      id,
      organizationId,
    ]);
    return row?.fiscal_number ? { fiscalNumber: row.fiscal_number, documentType: row.document_type?.toUpperCase() ?? null, annulled: row.annulled } : null;
  }

  /** The same two conditions as any e-CF: one that cannot be signed or sent spends no number. */
  private async assertReady(manager: EntityManager, organizationId: string): Promise<void> {
    const country = await companyCountryOf(manager, organizationId);
    this.requirePolicy(country);
    await this.signing.assertReadyToSign(organizationId, manager);
    if (!(await this.submissions.canTransmit(organizationId, country as string, manager))) {
      throw new BadRequestError('invoices.transmission_not_configured', { country });
    }
  }

  /**
   * Send the documents of a batch once it was answered, on a connection of their own and one after
   * the other, as they were issued. Whatever this does not finish the reconciler does.
   */
  private transmitLater(organizationId: string, submissionIds: readonly string[]): void {
    if (submissionIds.length === 0) return;
    this.db.run(organizationId, async () => {
      for (const id of submissionIds) await this.submissions.processSubmission(id, organizationId);
    }).catch((error: Error) => this.logger.warn(`Replacements of ${organizationId} go on with the reconciler: ${error.message}`));
  }

  private failureOf(number: string, error: unknown): ReplacementFailure {
    if (isLocalizedError(error)) return { number, messageKey: error.messageKey, params: error.params };
    this.logger.error(`Replacing ${number} failed: ${(error as Error)?.message ?? String(error)}`);
    return { number, messageKey: 'einvoicing.replacement_failed', params: {} };
  }

  private async viewsOf(
    manager: EntityManager,
    organizationId: string,
    policy: MarketContingencyPolicy,
    rows: readonly PaperDocumentRow[],
  ): Promise<ContingencyDocumentView[]> {
    if (rows.length === 0) return [];
    const ids = rows.flatMap((row) => (row.submission_id ? [row.submission_id] : []));
    const submissions = ids.length ? await manager.find(FiscalSubmission, { where: { organizationId, id: In(ids) } }) : [];
    const views = new Map<string, ReplacementView>();
    for (const submission of submissions) views.set(submission.id, await this.replacementView(manager, submission));
    // A till sells in the company's own currency, and says so on no ticket.
    const base = rows.some((row) => !row.currency_code) ? await organizationBaseCurrency(manager, organizationId) : '';
    const now = Date.now();
    return rows.map((row) => {
      const deadline = row.contingency_ended_at ? new Date(new Date(row.contingency_ended_at).getTime() + policy.replacementDays * DAY_MS) : null;
      return {
        contingencyId: row.contingency_id,
        kind: row.kind,
        invoiceId: row.kind === 'INVOICE' ? row.id : null,
        posSaleId: row.kind === 'POS_SALE' ? row.id : null,
        posSaleReturnId: row.kind === 'POS_RETURN' ? row.id : null,
        vendorBillId: row.kind === 'PURCHASE' ? row.id : null,
        fiscalNumber: row.fiscal_number,
        documentType: row.document_type,
        electronicType: policy.electronicEquivalent[row.document_type],
        issuedOn: row.issued_on,
        party: row.party,
        total: Number(row.total),
        currencyCode: row.currency_code ?? base,
        state: row.state,
        deadline,
        overdue: row.state !== 'REPLACED' && deadline !== null && now > deadline.getTime(),
        replacement: row.submission_id ? (views.get(row.submission_id) ?? null) : null,
      };
    });
  }

  private async replacementView(manager: EntityManager, submission: FiscalSubmission): Promise<ReplacementView> {
    return {
      submissionId: submission.id,
      fiscalNumber: submission.fiscalNumber ?? null,
      status: submission.status,
      cause: await this.rejections.causeOf(manager, submission),
      authorityMessages: authorityMessagesOf(submission.countryCode, submission.messages, submission.messageCodes),
      notice: submission.notice ? { messageKey: submission.notice.messageKey, params: submission.notice.params ?? {} } : null,
      refusal: (submission.refusal?.issues ?? []).map((issue) => ({ messageKey: issue.messageKey, params: issue.params ?? {} })),
    };
  }

  private requirePolicy(country: string): MarketContingencyPolicy {
    const policy = knownMarket(country)?.documents.contingency ?? null;
    if (!policy) throw new BadRequestError('einvoicing.contingency_not_in_market', { country });
    return policy;
  }
}

/** The record of each kind, locked, with what tells why it cannot be replaced. */
const LOCK: Record<PaperDocumentKind, string> = {
  INVOICE: `SELECT fiscal_number, fiscal_document_type AS document_type,
                   (status = 'Void' AND cancellation_mode IS DISTINCT FROM 'CREDIT_NOTE') AS annulled
              FROM invoices WHERE id = $1 AND organization_id = $2 AND issued_at IS NOT NULL FOR UPDATE`,
  POS_SALE: `SELECT fiscal_number, fiscal_document_type AS document_type, (status <> 'PAID') AS annulled
               FROM pos_sales WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
  POS_RETURN: `SELECT fiscal_number, fiscal_document_type AS document_type, false AS annulled
                 FROM pos_sale_returns WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
  PURCHASE: `SELECT supplier_fiscal_number AS fiscal_number, self_issued_document_type AS document_type, (status IN ('VOID', 'REJECTED')) AS annulled
               FROM vendor_bills WHERE id = $1 AND organization_id = $2 AND status <> 'DRAFT' FOR UPDATE`,
};

function alreadyReplaced(number: string, replacement: string | null | undefined): ConflictError {
  return new ConflictError('einvoicing.replacement_already_issued', { number, replacement: replacement ?? '—' });
}

/** The document a submission carries, as the rejection record names it. */
function documentRefOf(submission: FiscalSubmission): RejectedDocumentRef | null {
  if (submission.invoiceId) return { invoiceId: submission.invoiceId };
  if (submission.posSaleId) return { posSaleId: submission.posSaleId };
  if (submission.posSaleReturnId) return { posSaleReturnId: submission.posSaleReturnId };
  if (submission.vendorBillId) return { vendorBillId: submission.vendorBillId };
  return null;
}
