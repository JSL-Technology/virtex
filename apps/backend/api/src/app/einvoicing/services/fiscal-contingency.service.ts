import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { DAY_MS } from '@virtex/shared/formats';
import { FiscalContingencyScope } from '@virtex/shared/types';
import { FiscalContingency } from '../entities/fiscal-contingency.entity';
import { countPaperDocuments, NO_PAPER_DOCUMENTS } from './contingency-paper-documents';
import { BadRequestError, ConflictError, NotFoundError } from '../../i18n/localized.exception';
import { fiscalAuthorityOf, knownMarket } from '../../markets';
import type { MarketContingencyPolicy } from '../../markets/contracts/documents';
import { companyCountryOf } from '../../organizations/contracts/company.contract';
import { organizationTimeZoneOf } from '../../organizations/contracts/fiscal-today.contract';
import { fiscalDate } from '../../shared/fiscal-clock';
import { FiscalSubmission } from '../entities/fiscal-submission.entity';

/** A declaration's start may be stated a little ahead of the server's clock, never further. */
const CLOCK_SKEW_MS = 2 * 60 * 1000;
/** The declarations a screen lists: the latest ones. A company makes a few in a bad year. */
const LISTED = 50;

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

/** A branch as a screen names it: what any branch picker already shows. */
export interface ContingencyBranch {
  id: string;
  code: string;
  name: string;
}

/** A contingency with the terms its market gives it, as a screen and its reports need it. */
export interface ContingencyView {
  id: string;
  scope: FiscalContingencyScope;
  /** The branches a partial one covers; empty for the whole company. */
  branches: ContingencyBranch[];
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
  /** Pre-printed documents issued under it, in all. */
  documents: number;
  /** Of them, those with no replacement yet. */
  pending: number;
  /** Those whose replacement is on its way: owed or sent, with no verdict. */
  inProcess: number;
  /** Those whose replacement the authority rejected, or that waits for a person. */
  attention: number;
  /** Those whose replacement the authority accepted: the only ones that are done. */
  replaced: number;
}

/** Whether a branch may issue pre-printed documents now, and what it must declare to do so. */
export interface PaperIssuing {
  /** An electronic issuer: only a declared contingency lets it issue on paper. */
  declarationRequired: boolean;
  covered: boolean;
  /** The last moment the contingency in force covers; null when none does. */
  coveredUntil: Date | null;
  /** How many calendar days a contingency lasts; null when none is needed. */
  termDays: number | null;
}

/** What the company may declare, and what it declared: all a screen needs to start from. */
export interface ContingencyOverview {
  /** The market's terms; null where its authority has no such regime, and nothing is offered. */
  regime: {
    authority: string;
    /** Calendar days a contingency may last. */
    termDays: number;
    /** Calendar days after it ends to send the documents that replace what was issued on paper. */
    replacementDays: number;
    /** Whether the company issues electronic documents: only then does it need to declare one. */
    issuesElectronically: boolean;
    /** The company's open branches, for a partial declaration. */
    branches: ContingencyBranch[];
  } | null;
  /** Newest first. */
  contingencies: ContingencyView[];
}

/**
 * Declared contingencies, and what may be issued on paper under them (Decreto 587-24, arts. 40.2, 41
 * and 42; DGII, «Instructivo de Contingencia de Facturación Electrónica»; Informe Técnico e-CF, §19).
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
 *     e-CF of the equivalent type, within thirty days: `ContingencyReplacementsService`.
 *
 * The declaration itself is made in the authority's portal (the Oficina Virtual): no service of
 * the DGII receives it, so the product records it rather than pretending to send it.
 */
@Injectable()
export class FiscalContingencyService {
  private readonly logger = new Logger(FiscalContingencyService.name);

  constructor(private readonly dataSource: DataSource) {}

  // ── Declaration ───────────────────────────────────────────────────────────

  async declare(organizationId: string, actorUserId: string | null, input: DeclareContingencyInput): Promise<ContingencyView> {
    const country = await companyCountryOf(this.dataSource.manager, organizationId);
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
        return (await this.viewsOf(manager, organizationId, country as string, policy, [saved]))[0];
      } catch (error) {
        // The partial unique index is the guard against two requests declaring at once.
        if ((error as { code?: string }).code === '23505') throw new ConflictError('einvoicing.contingency_already_open');
        throw error;
      }
    });
  }

  async end(organizationId: string, contingencyId: string, actorUserId: string | null, input: EndContingencyInput): Promise<ContingencyView> {
    const country = await companyCountryOf(this.dataSource.manager, organizationId);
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
      return (await this.viewsOf(manager, organizationId, country as string, policy, [saved]))[0];
    });
  }

  /** The market's terms and the company's latest declarations. */
  async overview(organizationId: string): Promise<ContingencyOverview> {
    const manager = this.dataSource.manager;
    const country = await companyCountryOf(manager, organizationId);
    const policy = knownMarket(country)?.documents.contingency ?? null;
    if (!country || !policy) return { regime: null, contingencies: [] };
    const contingencies = await manager.find(FiscalContingency, { where: { organizationId }, order: { startedAt: 'DESC' }, take: LISTED });
    return {
      regime: {
        authority: fiscalAuthorityOf(country),
        termDays: policy.declaredMaxDays,
        replacementDays: policy.replacementDays,
        issuesElectronically: await this.issuesElectronically(manager, organizationId, country),
        branches: await manager.query(
          `SELECT id, code, name FROM branches WHERE organization_id = $1 AND is_active ORDER BY is_headquarters DESC, code`,
          [organizationId],
        ),
      },
      contingencies: await this.viewsOf(manager, organizationId, country, policy, contingencies),
    };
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
  ): Promise<PaperIssuing> {
    const country = await companyCountryOf(manager, organizationId);
    const policy = knownMarket(country)?.documents.contingency ?? null;
    if (!policy || !(await this.issuesElectronically(manager, organizationId, country as string))) {
      return { declarationRequired: false, covered: true, coveredUntil: null, termDays: null };
    }
    const covering = await this.coveringContingency(manager, organizationId, branchId, at);
    const until = covering ? new Date(covering.startedAt.getTime() + policy.declaredMaxDays * DAY_MS) : null;
    return {
      declarationRequired: true,
      covered: until !== null && at.getTime() <= until.getTime(),
      coveredUntil: until,
      termDays: policy.declaredMaxDays,
    };
  }

  /**
   * The electronic type owed instead of a paper document dated `date` (`YYYY-MM-DD`), or null where
   * the paper is good: before the company sent its first electronic document, or on a day of a
   * contingency it declared, within its term. By dates and not by the hour, because a purchase is
   * recorded days after its document was written, and only its date is known.
   */
  async electronicOwedOn(manager: EntityManager, organizationId: string, documentType: string, date: string): Promise<string | null> {
    const policy = knownMarket(await companyCountryOf(manager, organizationId))?.documents.contingency ?? null;
    const electronic = policy?.electronicEquivalent[documentType.toUpperCase()];
    if (!policy || !electronic) return null;
    const zone = await organizationTimeZoneOf(manager, organizationId);
    const [first] = await manager.find(FiscalSubmission, { select: { id: true, createdAt: true }, where: { organizationId }, order: { createdAt: 'ASC' }, take: 1 });
    if (!first || date < fiscalDate(zone, first.createdAt)) return null;
    const declared = await manager.find(FiscalContingency, { where: { organizationId }, order: { startedAt: 'DESC' } });
    const covered = declared.some(({ startedAt, endedAt }) => {
      const lapses = new Date(startedAt.getTime() + policy.declaredMaxDays * DAY_MS);
      return date >= fiscalDate(zone, startedAt) && date <= fiscalDate(zone, endedAt && endedAt < lapses ? endedAt : lapses);
    });
    return covered ? null : electronic;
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
    const country = await companyCountryOf(manager, organizationId);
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

  /**
   * The contingency that covers a branch at a moment: the whole company's, or one naming it. Whether
   * it has ended since says nothing of that moment: a till cut off from the server hands over, days
   * later, what it issued while the contingency stood.
   */
  private async coveringContingency(
    manager: EntityManager,
    organizationId: string,
    branchId: string | null | undefined,
    at: Date,
  ): Promise<FiscalContingency | null> {
    const rows: Array<{ id: string }> = await manager.query(
      `SELECT id FROM fiscal_contingencies
        WHERE organization_id = $1 AND started_at <= $2 AND (ended_at IS NULL OR ended_at >= $2)
          AND (scope = 'TOTAL' OR ($3::uuid IS NOT NULL AND $3::uuid = ANY(branch_ids)))
        ORDER BY started_at DESC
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

  // ── Internals ─────────────────────────────────────────────────────────────

  private requirePolicy(country: string | null): MarketContingencyPolicy {
    const policy = knownMarket(country)?.documents.contingency ?? null;
    if (!policy) throw new BadRequestError('einvoicing.contingency_not_in_market', { country: country ?? '—' });
    return policy;
  }

  private async viewsOf(
    manager: EntityManager,
    organizationId: string,
    country: string,
    policy: MarketContingencyPolicy,
    contingencies: FiscalContingency[],
  ): Promise<ContingencyView[]> {
    const named = [...new Set(contingencies.flatMap((contingency) => contingency.branchIds ?? []))];
    // A branch closed since is still named: the declaration covered it.
    const branches: ContingencyBranch[] = named.length
      ? await manager.query(`SELECT id, code, name FROM branches WHERE organization_id = $1 AND id = ANY($2::uuid[]) ORDER BY code`, [organizationId, named])
      : [];
    const counted = await countPaperDocuments(manager, organizationId, country, policy, contingencies.map((contingency) => contingency.id));
    return contingencies.map((contingency) => {
      const { PENDING, IN_PROCESS, ATTENTION, REPLACED } = counted.get(contingency.id) ?? NO_PAPER_DOCUMENTS;
      const expiresAt = new Date(contingency.startedAt.getTime() + policy.declaredMaxDays * DAY_MS);
      return {
        id: contingency.id,
        scope: contingency.scope,
        branches: branches.filter((branch) => contingency.branchIds?.includes(branch.id)),
        reason: contingency.reason,
        authorityReference: contingency.authorityReference ?? null,
        startedAt: contingency.startedAt,
        endedAt: contingency.endedAt ?? null,
        endNote: contingency.endNote ?? null,
        expiresAt,
        exceeded: !contingency.endedAt && Date.now() > expiresAt.getTime(),
        replacementDeadline: contingency.endedAt ? new Date(contingency.endedAt.getTime() + policy.replacementDays * DAY_MS) : null,
        documents: PENDING + IN_PROCESS + ATTENTION + REPLACED,
        pending: PENDING,
        inProcess: IN_PROCESS,
        attention: ATTENTION,
        replaced: REPLACED,
      };
    });
  }
}
