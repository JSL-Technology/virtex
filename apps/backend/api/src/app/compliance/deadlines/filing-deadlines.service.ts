import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { ChangeAuditPort } from '../../contracts/audit/access-audit.contract';
import { type DeadlineToMeet, DeadlinesToMeet, DeadlinesToMeetRegistry } from '../../contracts/filing-deadlines/filing-deadlines.contract';
import { addDaysIso, daysBetween } from '../../common/dates';
import { BadRequestError, NotFoundError } from '../../i18n/localized.exception';
import { type Filer, type FilingObligation, filingDeadlineOf, filingDeadlinesBetween, filingObligationsOf, returnFilingsOf } from '../../markets';
import { companyOf } from '../../organizations/contracts/company.contract';
import { organizationTimeZoneOf, organizationToday } from '../../organizations/contracts/fiscal-today.contract';
import { fiscalDate } from '../../shared/fiscal-clock';
import { withTenant } from '../../shared/tenancy/tenant-job';
import { DEFAULT_REMINDER_DAYS, FilingCalendarSettings } from '../entities/filing-calendar-settings.entity';
import { FilingMark } from '../entities/filing-mark.entity';
import { FilingObligationChoice } from '../entities/filing-obligation-choice.entity';
import { FiscalReportFiling, FiscalReportFilingStatus } from '../entities/fiscal-report-filing.entity';
import { FiscalReportFilingsService } from '../fiscal-report-filings.service';
import { ReturnsService } from '../returns/returns.service';
import { appliesTo, type CompanyDeadline, companyDeadlines, type CompanyFacts, type Filed, OVERDUE_TOLD_DAYS } from './filing-calendar';

/** The longest stretch asked for at once: a year's returns and the ones that fall due the year after. */
const LONGEST_WINDOW_DAYS = 800;
/** A company that marked something filed in this time is one that records what it files. */
const RECORDS_WHAT_IT_FILES_DAYS = 120;

export interface ObligationView extends FilingObligation {
  /** `null` where only the company can tell and has not. */
  readonly applies: boolean | null;
  /** Whether that is the company's own answer or its market's for a taxpayer like it. */
  readonly answered: boolean;
}

export interface FilingCalendarView {
  /** Whether the product keeps the deadlines of the company's market. */
  readonly maintained: boolean;
  readonly today: string;
  readonly obligations: readonly ObligationView[];
  readonly deadlines: readonly CompanyDeadline[];
  readonly reminderDays: readonly number[];
}

/**
 * When each return of a company is due, and which it has already filed.
 *
 * The dates are the platform's (`markets/<cc>/calendar`, ADR-0035) and are counted every time: a
 * holiday published today moves the deadline everybody sees today. What is kept here is what only
 * the company knows: which returns it files, what it filed on the authority's site and how it wants
 * to be reminded.
 */
@Injectable()
export class FilingDeadlinesService extends DeadlinesToMeet implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly filings: FiscalReportFilingsService,
    private readonly returns: ReturnsService,
    private readonly audit: ChangeAuditPort,
    private readonly registry: DeadlinesToMeetRegistry,
  ) {
    super();
  }

  onModuleInit(): void {
    this.registry.register(this);
  }

  async calendar(organizationId: string, from: string, to: string): Promise<FilingCalendarView> {
    if (from > to || daysBetween(from, to) > LONGEST_WINDOW_DAYS) throw new BadRequestError('compliance.deadlines.window_not_valid');
    const { manager } = this.dataSource;
    const company = await companyOf(manager, organizationId);
    const known = filingObligationsOf(company?.country);
    const today = await organizationToday(manager, organizationId);
    const reminderDays = await this.reminderDays(organizationId);
    if (known.length === 0) return { maintained: false, today, obligations: [], deadlines: [], reminderDays };

    const facts = await this.factsOf(organizationId, company?.country, today, company?.taxpayerKind === 'individual');
    const deadlines = filingDeadlinesBetween(company?.country, from, to, await this.filerOf(manager, organizationId, company?.taxId ?? null));
    return {
      maintained: true,
      today,
      obligations: known.map((obligation) => ({ ...obligation, applies: appliesTo(obligation, facts), answered: facts.choices.has(obligation.code) })),
      deadlines: companyDeadlines(deadlines, facts),
      reminderDays,
    };
  }

  /** Close to their day, or just past it where the company records what it files. */
  async within(organizationId: string, days: number): Promise<readonly DeadlineToMeet[]> {
    return withTenant(this.dataSource, organizationId, async () => (await this.toMeet(organizationId, days)).deadlines);
  }

  async toMeet(organizationId: string, days: number): Promise<{ today: string; deadlines: DeadlineToMeet[] }> {
    const today = await organizationToday(this.dataSource.manager, organizationId);
    const { deadlines } = await this.calendar(organizationId, addDaysIso(today, -OVERDUE_TOLD_DAYS), addDaysIso(today, days));
    const open = deadlines.filter(({ status }) => status === 'PENDING' || status === 'OVERDUE');
    // Nobody is told they are late by a product they never told they were on time.
    const tellsOverdue = open.some(({ status }) => status === 'OVERDUE') && (await this.recordsWhatItFiles(organizationId));
    return {
      today,
      deadlines: open.filter(({ status }) => status === 'PENDING' || tellsOverdue).map(({ obligation, name, period, dueOn }) => ({ code: obligation, name, period, dueOn })),
    };
  }

  /** The company's own answer to whether it files a return; `null` goes back to its market's. */
  async decide(organizationId: string, code: string, applies: boolean | null, userId: string): Promise<void> {
    await this.requireObligation(organizationId, code);
    await this.dataSource.transaction(async (manager) => {
      const key = { organizationId, obligation: code };
      const before = await manager.findOneBy(FilingObligationChoice, key);
      if (applies === null) {
        if (!before) return;
        await manager.delete(FilingObligationChoice, key);
      } else {
        await manager.save(FilingObligationChoice, { ...key, applies, decidedBy: userId, decidedAt: new Date() });
      }
      await this.audit.recordChangesWithin(manager, [
        {
          userId,
          organizationId,
          entity: 'filing_obligation_choices',
          entityId: code,
          action: applies === null ? 'DELETE' : before ? 'UPDATE' : 'CREATE',
          before: before && { applies: before.applies },
          after: { applies: applies ?? before?.applies },
        },
      ]);
    });
  }

  async remindOn(organizationId: string, reminderDays: readonly number[], userId: string): Promise<void> {
    const days = [...new Set(reminderDays)].sort((a, b) => b - a);
    await this.dataSource.transaction(async (manager) => {
      const before = await manager.findOneBy(FilingCalendarSettings, { organizationId });
      await manager.save(FilingCalendarSettings, { organizationId, reminderDays: days, updatedBy: userId, updatedAt: new Date() });
      await this.audit.recordChangesWithin(manager, [
        {
          userId,
          organizationId,
          entity: 'filing_calendar_settings',
          entityId: organizationId,
          action: before ? 'UPDATE' : 'CREATE',
          before: before && { reminderDays: before.reminderDays },
          after: { reminderDays: days },
        },
      ]);
    });
  }

  /** Filed on the authority's own site. Said again, it corrects the day or the acknowledgement. */
  async markFiled(organizationId: string, code: string, period: string, filed: { filedOn: string; reference: string | null }, userId: string): Promise<void> {
    await this.requireObligation(organizationId, code);
    const { manager } = this.dataSource;
    const company = await companyOf(manager, organizationId);
    const deadline = filingDeadlineOf(company?.country, code, period, await this.filerOf(manager, organizationId, company?.taxId ?? null));
    if (!deadline) throw new BadRequestError('compliance.deadlines.period_not_valid', { period });
    if (filed.filedOn > (await organizationToday(manager, organizationId))) throw new BadRequestError('compliance.deadlines.filed_in_the_future');
    if (filed.filedOn <= addDaysIso(deadline.periodEnd, -31)) throw new BadRequestError('compliance.deadlines.filed_before_period');
    await this.dataSource.transaction(async (transaction) => {
      const key = { organizationId, obligation: code, period };
      const before = await transaction.findOneBy(FilingMark, key);
      const after = { filedOn: filed.filedOn, reference: filed.reference };
      await transaction.save(FilingMark, { ...key, ...after, markedBy: userId, markedAt: new Date() });
      await this.audit.recordChangesWithin(transaction, [
        {
          userId,
          organizationId,
          entity: 'filing_marks',
          entityId: `${code}|${period}`,
          action: before ? 'UPDATE' : 'CREATE',
          before: before && { filedOn: before.filedOn, reference: before.reference },
          after,
        },
      ]);
    });
  }

  async unmark(organizationId: string, code: string, period: string, userId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const key = { organizationId, obligation: code, period };
      const mark = await manager.findOneBy(FilingMark, key);
      if (!mark) throw new NotFoundError('compliance.deadlines.not_marked');
      await manager.delete(FilingMark, key);
      const was = { filedOn: mark.filedOn, reference: mark.reference };
      await this.audit.recordChangesWithin(manager, [{ userId, organizationId, entity: 'filing_marks', entityId: `${code}|${period}`, action: 'DELETE', before: was, after: was }]);
    });
  }

  async reminderDays(organizationId: string): Promise<readonly number[]> {
    const settings = await this.dataSource.getRepository(FilingCalendarSettings).findOneBy({ organizationId });
    return settings?.reminderDays ?? DEFAULT_REMINDER_DAYS;
  }

  private async factsOf(organizationId: string, country: string | null | undefined, today: string, isIndividual: boolean): Promise<CompanyFacts> {
    const { manager } = this.dataSource;
    // One after another: within a request they share the company's one connection.
    const choices = await manager.findBy(FilingObligationChoice, { organizationId });
    const marks = await manager.findBy(FilingMark, { organizationId });
    const files = await manager.findBy(FiscalReportFiling, { organizationId, status: FiscalReportFilingStatus.SUBMITTED });
    const available = await this.returns.available(organizationId);
    const activeSince = await this.filings.activeSince(organizationId);
    const timeZone = await organizationTimeZoneOf(manager, organizationId);
    const [{ hasEmployees }]: Array<{ hasEmployees: boolean }> = await manager.query(
      `SELECT EXISTS (SELECT 1 FROM employees WHERE organization_id = $1 AND employment_status = 'ACTIVE' AND deleted_at IS NULL) AS "hasEmployees"`,
      [organizationId],
    );
    const filed = new Map<string, Filed>(marks.map((mark) => [`${mark.obligation}|${mark.period}`, { on: mark.filedOn, reference: mark.reference, withFile: false }]));
    // The return each monthly file is for: an annual one may share its file with a month (the SAT's balanza).
    const monthly = new Map(filingObligationsOf(country).flatMap(({ code, frequency, filing }) => (filing && frequency === 'MONTHLY' ? [[filing, code] as const] : [])));
    for (const file of files) {
      const code = monthly.get(file.kind);
      if (!code || !file.submittedAt) continue;
      const period = `${file.year}-${String(file.month).padStart(2, '0')}`;
      filed.set(`${code}|${period}`, { on: fiscalDate(timeZone, file.submittedAt), reference: file.submissionReference, withFile: true });
    }
    return {
      today,
      activeSince,
      isIndividual,
      hasEmployees,
      concerned: new Map(returnFilingsOf(country).flatMap((filing) => (filing.concerns ? [[filing.code, available.some(({ code }) => code === filing.code)] as const] : []))),
      choices: new Map(choices.map((choice) => [choice.obligation, choice.applies])),
      filed,
      dispensations: new Map(available.flatMap(({ code, dispensation }) => (dispensation ? [[code, dispensation] as const] : []))),
    };
  }

  private async filerOf(manager: EntityManager, organizationId: string, taxId: string | null): Promise<Filer> {
    const [last]: Array<{ month: number }> = await manager.query(
      `SELECT extract(month FROM end_date)::int AS month FROM fiscal_years WHERE organization_id = $1 ORDER BY end_date DESC LIMIT 1`,
      [organizationId],
    );
    return { taxId, fiscalYearEndMonth: last?.month ?? 12 };
  }

  private async recordsWhatItFiles(organizationId: string): Promise<boolean> {
    const [{ records }]: Array<{ records: boolean }> = await this.dataSource.query(
      `SELECT EXISTS (SELECT 1 FROM filing_marks WHERE organization_id = $1 AND marked_at > now() - make_interval(days => $2))
           OR EXISTS (SELECT 1 FROM fiscal_report_filings WHERE organization_id = $1 AND submitted_at > now() - make_interval(days => $2)) AS records`,
      [organizationId, RECORDS_WHAT_IT_FILES_DAYS],
    );
    return records;
  }

  private async requireObligation(organizationId: string, code: string): Promise<void> {
    const company = await companyOf(this.dataSource.manager, organizationId);
    if (!filingObligationsOf(company?.country).some((obligation) => obligation.code === code)) throw new NotFoundError('compliance.deadlines.obligation_not_found', { code });
  }
}
