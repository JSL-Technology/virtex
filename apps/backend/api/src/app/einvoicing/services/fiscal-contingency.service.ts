import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { FiscalContingency, FiscalContingencyScope } from '../entities/fiscal-contingency.entity';
import { FiscalSubmission, FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalRangeService } from './fiscal-range.service';
import { FiscalSubmissionService } from './fiscal-submission.service';
import { FiscalRegimeRegistry } from '../regimes/fiscal-regime.registry';
import { BadRequestError, ConflictError, NotFoundError } from '../../i18n/localized.exception';
import { fiscalAuthorityOf, knownMarket } from '../../markets';
import type { MarketContingencyPolicy } from '../../markets/contracts/documents';
import { organizationTimeZoneOf } from '../../organizations/contracts/fiscal-today.contract';
import { fiscalDate } from '../../shared/fiscal-clock';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A declaration's start may be stated a little ahead of the server's clock, never further. */
const CLOCK_SKEW_MS = 2 * 60 * 1000;

export interface DeclareContingencyInput {
  scope: FiscalContingencyScope;
  branchIds?: string[];
  reason: string;
  authorityReference?: string | null;
  /** When it was declared to the authority; now when absent. */
  startedAt?: Date | null;
}

export interface EndContingencyInput {
  note?: string | null;
  /** When its end was declared to the authority; now when absent. */
  endedAt?: Date | null;
}

/** A contingency with the terms its market gives it, as a screen and its reports need it. */
export interface ContingencyView {
  id: string;
  scope: FiscalContingencyScope;
  branchIds: string[];
  reason: string;
  authorityReference: string | null;
  startedAt: Date;
  endedAt: Date | null;
  endNote: string | null;
  /** The last moment a pre-printed document may be issued under it (art. 40.2: fifteen days). */
  expiresAt: Date;
  /** Open past its term: what is issued now is not covered, and its end should be declared. */
  exceeded: boolean;
  /** The last moment to send the replacing e-CF (art. 41: thirty days after its end); null while open. */
  replacementDeadline: Date | null;
  /** Pre-printed documents issued under it, and how many already have their replacement. */
  documents: number;
  replaced: number;
}

/** A pre-printed document issued under an ended contingency that still has no electronic replacement. */
export interface ReplacementDue {
  contingencyId: string;
  invoiceId: string | null;
  posSaleId: string | null;
  fiscalNumber: string;
  documentType: string;
  electronicType: string;
  issuedOn: string;
  deadline: Date;
  overdue: boolean;
}

interface PaperDocument {
  invoiceId: string | null;
  posSaleId: string | null;
  fiscalNumber: string;
  documentType: string;
  branchId: string | null;
  issuedAt: Date;
  issuedOn: string;
}

/**
 * Declared contingencies, and the electronic documents that replace what was issued during them
 * (Decreto 587-24, arts. 40.2, 41 and 42; DGII, «Instructivo de Contingencia de Facturación
 * Electrónica»; Informe Técnico e-CF, §19).
 *
 * Three rules, all of them the market's (`MarketContingencyPolicy`), none of them Dominican code:
 *
 *  1. **Paper only under a declaration.** A company that issues electronic documents may issue the
 *     pre-printed ones only while a contingency it declared covers the issuing branch, and for no
 *     longer than the market's term (fifteen calendar days). Outside it the paper document does not
 *     support the buyer's costs and ITBIS credit (art. 42) and the e-CF obligation stands (Aviso
 *     25-25), so the product refuses to number one.
 *  2. **One declaration at a time**, recorded as the company made it to the authority: when, for the
 *     whole company or some branches, why, and the authority's reference.
 *  3. **Replacement after it ends.** Each pre-printed document issued under it is replaced by an
 *     e-CF of the equivalent type that cites it (CodigoModificacion 4), within thirty days, sent to
 *     the authority only. The invoice keeps the paper number its buyer holds; the replacing number
 *     lives on the submission that transmits it.
 *
 * The declaration itself is made in the authority's portal (the Oficina Virtual): no service of
 * the DGII receives it, so the product records it rather than pretending to send it.
 */
@Injectable()
export class FiscalContingencyService {
  private readonly logger = new Logger(FiscalContingencyService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly ranges: FiscalRangeService,
    private readonly submissions: FiscalSubmissionService,
    private readonly registry: FiscalRegimeRegistry,
  ) {}

  // ── Declaration ───────────────────────────────────────────────────────────

  async declare(organizationId: string, actorUserId: string | null, input: DeclareContingencyInput): Promise<ContingencyView> {
    const country = await this.countryOf(this.dataSource.manager, organizationId);
    const policy = this.requirePolicy(country);
    const reason = input.reason?.trim();
    if (!reason) throw new BadRequestError('einvoicing.contingency_reason_required');

    const branchIds = [...new Set(input.branchIds ?? [])];
    if (input.scope === FiscalContingencyScope.PARTIAL && branchIds.length === 0) {
      throw new BadRequestError('einvoicing.contingency_partial_needs_branches');
    }
    if (input.scope === FiscalContingencyScope.TOTAL && branchIds.length > 0) {
      throw new BadRequestError('einvoicing.contingency_total_names_no_branches');
    }

    const now = Date.now();
    const startedAt = input.startedAt ? new Date(input.startedAt) : new Date(now);
    if (Number.isNaN(startedAt.getTime()) || startedAt.getTime() > now + CLOCK_SKEW_MS) {
      throw new BadRequestError('einvoicing.contingency_start_in_future');
    }
    if (startedAt.getTime() < now - policy.declaredMaxDays * DAY_MS) {
      throw new BadRequestError('einvoicing.contingency_start_beyond_term', { days: policy.declaredMaxDays });
    }

    return this.dataSource.transaction(async (manager) => {
      if (branchIds.length > 0) {
        const [{ count }] = await manager.query(
          `SELECT count(*)::int AS count FROM branches WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
          [organizationId, branchIds],
        );
        if (count !== branchIds.length) throw new BadRequestError('einvoicing.contingency_branch_not_found');
      }
      const open = await manager.findOne(FiscalContingency, { where: { organizationId, endedAt: IsNull() } });
      if (open) throw new ConflictError('einvoicing.contingency_already_open');
      // A previous one must have ended before this one starts: two declarations may not overlap.
      const [{ overlapping }] = await manager.query(
        `SELECT count(*)::int AS overlapping FROM fiscal_contingencies WHERE organization_id = $1 AND ended_at > $2`,
        [organizationId, startedAt],
      );
      if (overlapping > 0) throw new ConflictError('einvoicing.contingency_overlaps_previous');

      try {
        const saved = await manager.save(
          manager.create(FiscalContingency, {
            organizationId,
            countryCode: country as string,
            scope: input.scope,
            branchIds,
            reason,
            authorityReference: input.authorityReference?.trim() || null,
            startedAt,
            declaredBy: actorUserId,
          }),
        );
        this.logger.warn(`Organization ${organizationId}: contingency ${saved.id} declared (${saved.scope})`);
        return (await this.viewsOf(manager, organizationId, policy, [saved]))[0];
      } catch (error) {
        // The partial unique index is the guard against two requests declaring at once.
        if ((error as { code?: string }).code === '23505') throw new ConflictError('einvoicing.contingency_already_open');
        throw error;
      }
    });
  }

  async end(organizationId: string, contingencyId: string, actorUserId: string | null, input: EndContingencyInput): Promise<ContingencyView> {
    const country = await this.countryOf(this.dataSource.manager, organizationId);
    const policy = this.requirePolicy(country);
    return this.dataSource.transaction(async (manager) => {
      const contingency = await manager.findOne(FiscalContingency, {
        where: { id: contingencyId, organizationId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!contingency) throw new NotFoundError('einvoicing.contingency_not_found');
      if (contingency.endedAt) throw new ConflictError('einvoicing.contingency_already_ended');
      const now = Date.now();
      const endedAt = input.endedAt ? new Date(input.endedAt) : new Date(now);
      if (Number.isNaN(endedAt.getTime()) || endedAt.getTime() > now + CLOCK_SKEW_MS) {
        throw new BadRequestError('einvoicing.contingency_end_in_future');
      }
      if (endedAt.getTime() < contingency.startedAt.getTime()) {
        throw new BadRequestError('einvoicing.contingency_end_before_start');
      }
      contingency.endedAt = endedAt;
      contingency.endNote = input.note?.trim() || null;
      contingency.endedBy = actorUserId;
      const saved = await manager.save(contingency);
      this.logger.log(`Organization ${organizationId}: contingency ${saved.id} ended`);
      return (await this.viewsOf(manager, organizationId, policy, [saved]))[0];
    });
  }

  async list(organizationId: string): Promise<ContingencyView[]> {
    const manager = this.dataSource.manager;
    const policy = knownMarket(await this.countryOf(manager, organizationId))?.documents.contingency ?? null;
    if (!policy) return [];
    const contingencies = await manager.find(FiscalContingency, { where: { organizationId }, order: { startedAt: 'DESC' } });
    return this.viewsOf(manager, organizationId, policy, contingencies);
  }

  // ── Issuing pre-printed documents ─────────────────────────────────────────

  /**
   * Refuses a pre-printed document an electronic issuer may not issue now: one its market replaces
   * with an e-CF, issued with no declared contingency covering the branch, or past its term.
   *
   * Read through the caller's `manager` when it has one. A caller inside a transaction holds a
   * connection and, at the till, the shift's lock: reading here on a second pooled connection let a
   * burst of sales as large as the pool take every connection while waiting on that lock, and the
   * holder then waited forever for one more (load probe, 2026-12-14). The transaction writes no
   * contingency, so reading through it sees exactly what was declared.
   */
  async assertPaperAllowed(
    organizationId: string,
    documentType: string | null | undefined,
    branchId: string | null | undefined,
    at: Date = new Date(),
    manager: EntityManager = this.dataSource.manager,
  ): Promise<void> {
    const verdict = await this.paperVerdict(organizationId, documentType, branchId, at, manager);
    if (verdict.allowed) return;
    if (verdict.reason === 'EXCEEDED') {
      throw new BadRequestError('einvoicing.contingency_term_exceeded', {
        type: verdict.type,
        days: verdict.days,
        electronic: verdict.electronic,
      });
    }
    throw new BadRequestError('einvoicing.paper_document_requires_contingency', {
      type: verdict.type,
      electronic: verdict.electronic,
      authority: verdict.authority,
    });
  }

  /**
   * Whether pre-printed documents need a declared contingency here, and whether one covers them
   * now — what the issuing form shows next to each paper type.
   */
  async paperIssuing(
    organizationId: string,
    branchId: string | null | undefined,
    at: Date = new Date(),
    manager: EntityManager = this.dataSource.manager,
  ): Promise<{ declarationRequired: boolean; covered: boolean; coveredUntil: Date | null }> {
    const country = await this.countryOf(manager, organizationId);
    const policy = knownMarket(country)?.documents.contingency ?? null;
    if (!policy || !(await this.issuesElectronically(manager, organizationId, country as string))) {
      return { declarationRequired: false, covered: true, coveredUntil: null };
    }
    const covering = await this.coveringContingency(manager, organizationId, branchId, at);
    const until = covering ? new Date(covering.startedAt.getTime() + policy.declaredMaxDays * DAY_MS) : null;
    return {
      declarationRequired: true,
      covered: until !== null && at.getTime() <= until.getTime(),
      coveredUntil: until,
    };
  }

  private async paperVerdict(
    organizationId: string,
    documentType: string | null | undefined,
    branchId: string | null | undefined,
    at: Date,
    manager: EntityManager,
  ): Promise<
    | { allowed: true }
    | { allowed: false; reason: 'UNDECLARED' | 'EXCEEDED'; type: string; electronic: string; days: number; authority: string }
  > {
    const type = (documentType ?? '').toUpperCase();
    if (!type) return { allowed: true };
    const country = await this.countryOf(manager, organizationId);
    const policy = knownMarket(country)?.documents.contingency ?? null;
    const electronic = policy?.electronicEquivalent[type];
    if (!policy || !electronic) return { allowed: true };
    // A company that has not started issuing electronically is not this rule's subject (its own
    // obligation is another matter, and the authority's calendar, not the product, decides it).
    if (!(await this.issuesElectronically(manager, organizationId, country as string))) return { allowed: true };

    const base = { allowed: false as const, type, electronic, days: policy.declaredMaxDays, authority: fiscalAuthorityOf(country) };
    const covering = await this.coveringContingency(manager, organizationId, branchId, at);
    if (!covering) return { ...base, reason: 'UNDECLARED' };
    if (at.getTime() > covering.startedAt.getTime() + policy.declaredMaxDays * DAY_MS) return { ...base, reason: 'EXCEEDED' };
    return { allowed: true };
  }

  /** The open contingency that covers a branch at a moment: the whole company's, or one naming it. */
  private async coveringContingency(
    manager: EntityManager,
    organizationId: string,
    branchId: string | null | undefined,
    at: Date,
  ): Promise<FiscalContingency | null> {
    const rows: Array<{ id: string }> = await manager.query(
      `SELECT id FROM fiscal_contingencies
        WHERE organization_id = $1 AND ended_at IS NULL AND started_at <= $2
          AND (scope = 'TOTAL' OR ($3::uuid IS NOT NULL AND $3::uuid = ANY(branch_ids)))
        LIMIT 1`,
      [organizationId, at, branchId ?? null],
    );
    if (!rows[0]) return null;
    return manager.findOne(FiscalContingency, { where: { id: rows[0].id, organizationId } });
  }

  /** Whether the company issues electronic documents: it holds a range of an electronic type. */
  private async issuesElectronically(manager: EntityManager, organizationId: string, country: string): Promise<boolean> {
    const electronicTypes = (knownMarket(country)?.documents.types ?? []).filter((type) => type.isElectronic).map((type) => type.code);
    if (electronicTypes.length === 0) return false;
    const [{ exists }] = await manager.query(
      `SELECT EXISTS (SELECT 1 FROM fiscal_document_ranges WHERE organization_id = $1 AND document_type = ANY($2::text[])) AS exists`,
      [organizationId, electronicTypes],
    );
    return Boolean(exists);
  }

  // ── Replacement ───────────────────────────────────────────────────────────

  /** What still has to be replaced, oldest deadline first. */
  async pendingReplacements(organizationId: string, contingencyId?: string): Promise<ReplacementDue[]> {
    const manager = this.dataSource.manager;
    const country = await this.countryOf(manager, organizationId);
    const policy = knownMarket(country)?.documents.contingency ?? null;
    if (!policy) return [];
    const ended = await manager.find(FiscalContingency, {
      where: contingencyId ? { organizationId, id: contingencyId } : { organizationId },
      order: { startedAt: 'ASC' },
    });
    const due: ReplacementDue[] = [];
    for (const contingency of ended) {
      if (!contingency.endedAt) continue;
      const deadline = new Date(contingency.endedAt.getTime() + policy.replacementDays * DAY_MS);
      for (const document of await this.paperDocumentsUnder(manager, organizationId, policy, contingency, { pendingOnly: true })) {
        due.push({
          contingencyId: contingency.id,
          invoiceId: document.invoiceId,
          posSaleId: document.posSaleId,
          fiscalNumber: document.fiscalNumber,
          documentType: document.documentType,
          electronicType: policy.electronicEquivalent[document.documentType],
          issuedOn: document.issuedOn,
          deadline,
          overdue: Date.now() > deadline.getTime(),
        });
      }
    }
    return due;
  }

  /**
   * Issue the e-CF that replaces one pre-printed document, and transmit it.
   *
   * The number is drawn from the company's range of the equivalent electronic type in the same
   * transaction that records the obligation to transmit it (the outbox), so a number is never spent
   * on a replacement nobody sends. Transmission follows the commit, like every other e-CF.
   */
  async replace(organizationId: string, document: { invoiceId?: string | null; posSaleId?: string | null }): Promise<FiscalSubmission> {
    if (!document.invoiceId === !document.posSaleId) throw new BadRequestError('einvoicing.replacement_names_one_document');
    const submissionId = await this.dataSource.transaction(async (manager) => {
      const country = await this.countryOf(manager, organizationId);
      const policy = this.requirePolicy(country);
      const paper = await this.paperDocument(manager, organizationId, document);
      if (!paper) throw new NotFoundError('einvoicing.replacement_document_not_found');
      const electronicType = policy.electronicEquivalent[paper.documentType];
      if (!electronicType) {
        throw new BadRequestError('einvoicing.replacement_document_not_paper', { number: paper.fiscalNumber });
      }

      const contingency = await this.contingencyOfDocument(manager, organizationId, paper);
      if (!contingency) throw new BadRequestError('einvoicing.replacement_outside_contingency', { number: paper.fiscalNumber });
      if (!contingency.endedAt) throw new BadRequestError('einvoicing.replacement_contingency_still_open');

      const existing = await manager.findOne(FiscalSubmission, {
        where: paper.invoiceId ? { organizationId, invoiceId: paper.invoiceId } : { organizationId, posSaleId: paper.posSaleId as string },
      });
      if (existing) {
        throw new ConflictError('einvoicing.replacement_already_issued', {
          number: paper.fiscalNumber,
          replacement: existing.fiscalNumber ?? '—',
        });
      }

      const adapter = this.registry.forCountry(country);
      if (!adapter) throw new BadRequestError('einvoicing.contingency_not_in_market', { country: country ?? '—' });
      const drawn = await this.ranges.drawNext(manager, {
        organizationId,
        countryCode: country as string,
        documentType: electronicType,
        today: fiscalDate(await organizationTimeZoneOf(manager, organizationId)),
      });
      const fiscalNumber = formatDrawn(country as string, drawn.documentType, drawn.number, drawn.series);
      const [row] = await manager.query(
        `INSERT INTO fiscal_submissions
           (organization_id, invoice_id, pos_sale_id, country_code, regime, fiscal_number, document_type, status,
            replaces_fiscal_number, replaces_issued_on, contingency_id, sequence_expires_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', $8, $9, $10, $11)
         RETURNING id`,
        [
          organizationId,
          paper.invoiceId,
          paper.posSaleId,
          adapter.countryCode,
          adapter.regime,
          fiscalNumber,
          drawn.documentType,
          paper.fiscalNumber,
          paper.issuedOn,
          contingency.id,
          drawn.validUntil,
        ],
      );
      this.logger.log(`Organization ${organizationId}: ${paper.fiscalNumber} replaced by ${fiscalNumber}`);
      return row.id as string;
    });

    // After the commit, like every e-CF: the number is spent and owed whatever the outcome now.
    try {
      const transmitted = await this.submissions.processSubmission(submissionId, organizationId);
      if (transmitted) return transmitted;
    } catch (error) {
      this.logger.warn(`Replacement ${submissionId} will be retried: ${(error as Error).message}`);
    }
    return (await this.dataSource.getRepository(FiscalSubmission).findOne({ where: { id: submissionId, organizationId } })) as FiscalSubmission;
  }

  /** Every pending replacement of an ended contingency; one that fails is reported, not hidden. */
  async replaceAll(
    organizationId: string,
    contingencyId: string,
  ): Promise<{ replaced: Array<{ number: string; replacement: string | null; status: FiscalSubmissionStatus }>; failed: Array<{ number: string; reason: string }> }> {
    const replaced: Array<{ number: string; replacement: string | null; status: FiscalSubmissionStatus }> = [];
    const failed: Array<{ number: string; reason: string }> = [];
    for (const due of await this.pendingReplacements(organizationId, contingencyId)) {
      try {
        const submission = await this.replace(organizationId, { invoiceId: due.invoiceId, posSaleId: due.posSaleId });
        replaced.push({ number: due.fiscalNumber, replacement: submission.fiscalNumber ?? null, status: submission.status });
      } catch (error) {
        failed.push({ number: due.fiscalNumber, reason: (error as { messageKey?: string }).messageKey ?? (error as Error).message });
      }
    }
    return { replaced, failed };
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private requirePolicy(country: string | null): MarketContingencyPolicy {
    const policy = knownMarket(country)?.documents.contingency ?? null;
    if (!policy) throw new BadRequestError('einvoicing.contingency_not_in_market', { country: country ?? '—' });
    return policy;
  }

  private async countryOf(manager: EntityManager, organizationId: string): Promise<string | null> {
    const [organization] = await manager.query('SELECT country FROM organizations WHERE id = $1', [organizationId]);
    return (organization?.country ?? '').toUpperCase() || null;
  }

  private async viewsOf(
    manager: EntityManager,
    organizationId: string,
    policy: MarketContingencyPolicy,
    contingencies: FiscalContingency[],
  ): Promise<ContingencyView[]> {
    const views: ContingencyView[] = [];
    for (const contingency of contingencies) {
      const issued = await this.paperDocumentsUnder(manager, organizationId, policy, contingency, { pendingOnly: false });
      const pending = await this.paperDocumentsUnder(manager, organizationId, policy, contingency, { pendingOnly: true });
      const expiresAt = new Date(contingency.startedAt.getTime() + policy.declaredMaxDays * DAY_MS);
      views.push({
        id: contingency.id,
        scope: contingency.scope,
        branchIds: contingency.branchIds ?? [],
        reason: contingency.reason,
        authorityReference: contingency.authorityReference ?? null,
        startedAt: contingency.startedAt,
        endedAt: contingency.endedAt ?? null,
        endNote: contingency.endNote ?? null,
        expiresAt,
        exceeded: !contingency.endedAt && Date.now() > expiresAt.getTime(),
        replacementDeadline: contingency.endedAt ? new Date(contingency.endedAt.getTime() + policy.replacementDays * DAY_MS) : null,
        documents: issued.length,
        replaced: issued.length - pending.length,
      });
    }
    return views;
  }

  /**
   * The pre-printed documents issued under a contingency: of a type the market replaces, issued
   * between its start and its end (or now), at a branch it covers. Invoices by their issuing
   * moment, till sales by theirs.
   */
  private async paperDocumentsUnder(
    manager: EntityManager,
    organizationId: string,
    policy: MarketContingencyPolicy,
    contingency: FiscalContingency,
    { pendingOnly }: { pendingOnly: boolean },
  ): Promise<PaperDocument[]> {
    const types = Object.keys(policy.electronicEquivalent);
    const until = contingency.endedAt ?? new Date();
    // A TOTAL contingency names no branch and covers them all; a PARTIAL one, those it names.
    const branchFilter = `(cardinality($5::uuid[]) = 0 OR d.branch_id = ANY($5::uuid[]))`;
    const branches = contingency.scope === FiscalContingencyScope.TOTAL ? [] : (contingency.branchIds ?? []);
    const params = [organizationId, types, contingency.startedAt, until, branches];
    const pending = pendingOnly ? `AND NOT EXISTS (SELECT 1 FROM fiscal_submissions s WHERE s.%s = d.id)` : '';
    const zone = await organizationTimeZoneOf(manager, organizationId);
    const invoices: Array<{ id: string; fiscal_number: string; fiscal_document_type: string; branch_id: string | null; issued_at: Date }> =
      await manager.query(
        `SELECT d.id, d.fiscal_number, d.fiscal_document_type, d.branch_id, d.issued_at FROM invoices d
          WHERE d.organization_id = $1 AND d.fiscal_document_type = ANY($2::text[]) AND d.fiscal_number IS NOT NULL
            AND d.issued_at >= $3 AND d.issued_at <= $4 AND ${branchFilter} ${pending.replace('%s', 'invoice_id')}
          ORDER BY d.issued_at`,
        params,
      );
    const sales: Array<{ id: string; fiscal_number: string; fiscal_document_type: string; branch_id: string | null; created_at: Date }> =
      await manager.query(
        `SELECT d.id, d.fiscal_number, d.fiscal_document_type, d.branch_id, d."createdAt" AS created_at FROM pos_sales d
          WHERE d.organization_id = $1 AND d.fiscal_document_type = ANY($2::text[]) AND d.fiscal_number IS NOT NULL
            AND d."createdAt" >= $3 AND d."createdAt" <= $4 AND ${branchFilter} ${pending.replace('%s', 'pos_sale_id')}
          ORDER BY d."createdAt"`,
        params,
      );
    return [
      ...invoices.map((row) => ({
        invoiceId: row.id,
        posSaleId: null,
        fiscalNumber: row.fiscal_number,
        documentType: row.fiscal_document_type,
        branchId: row.branch_id,
        issuedAt: row.issued_at,
        issuedOn: fiscalDate(zone, row.issued_at),
      })),
      ...sales.map((row) => ({
        invoiceId: null,
        posSaleId: row.id,
        fiscalNumber: row.fiscal_number,
        documentType: row.fiscal_document_type,
        branchId: row.branch_id,
        issuedAt: row.created_at,
        issuedOn: fiscalDate(zone, row.created_at),
      })),
    ];
  }

  private async paperDocument(
    manager: EntityManager,
    organizationId: string,
    document: { invoiceId?: string | null; posSaleId?: string | null },
  ): Promise<PaperDocument | null> {
    const zone = await organizationTimeZoneOf(manager, organizationId);
    if (document.invoiceId) {
      const [row] = await manager.query(
        `SELECT id, fiscal_number, fiscal_document_type, branch_id, issued_at, to_char("issueDate", 'YYYY-MM-DD') AS issue_date FROM invoices
          WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
        [organizationId, document.invoiceId],
      );
      if (!row?.fiscal_number || !row.issued_at) return null;
      return {
        invoiceId: row.id,
        posSaleId: null,
        fiscalNumber: row.fiscal_number,
        documentType: (row.fiscal_document_type ?? '').toUpperCase(),
        branchId: row.branch_id,
        issuedAt: row.issued_at,
        // The date printed on the paper document is the one its replacement cites.
        issuedOn: row.issue_date ?? fiscalDate(zone, row.issued_at),
      };
    }
    const [row] = await manager.query(
      `SELECT id, fiscal_number, fiscal_document_type, branch_id, "createdAt" AS created_at FROM pos_sales
        WHERE organization_id = $1 AND id = $2 FOR UPDATE`,
      [organizationId, document.posSaleId],
    );
    if (!row?.fiscal_number) return null;
    return {
      invoiceId: null,
      posSaleId: row.id,
      fiscalNumber: row.fiscal_number,
      documentType: (row.fiscal_document_type ?? '').toUpperCase(),
      branchId: row.branch_id,
      issuedAt: row.created_at,
      issuedOn: fiscalDate(zone, row.created_at),
    };
  }

  /** The declared contingency a pre-printed document was issued under, if any. */
  private async contingencyOfDocument(manager: EntityManager, organizationId: string, paper: PaperDocument): Promise<FiscalContingency | null> {
    const rows: Array<{ id: string }> = await manager.query(
      `SELECT id FROM fiscal_contingencies
        WHERE organization_id = $1 AND started_at <= $2 AND (ended_at IS NULL OR ended_at >= $2)
          AND (scope = 'TOTAL' OR ($3::uuid IS NOT NULL AND $3::uuid = ANY(branch_ids)))
        ORDER BY started_at DESC LIMIT 1`,
      [organizationId, paper.issuedAt, paper.branchId],
    );
    return rows[0] ? manager.findOne(FiscalContingency, { where: { id: rows[0].id, organizationId } }) : null;
  }
}

/** The number as the market writes it: the market's own mask (`E31` + ten digits). */
function formatDrawn(country: string, documentType: string, number: number, series: string): string {
  const format = knownMarket(country)?.documents.numbering.format;
  return format ? format({ sequence: number, series, documentType }, { establishment: null, emissionPoint: null }) : String(number);
}
