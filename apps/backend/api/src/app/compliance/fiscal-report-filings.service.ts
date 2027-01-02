import { organizationCalendar } from '../organizations/contracts/fiscal-today.contract';
import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { FiscalReportFiling, FiscalReportFilingStatus } from './entities/fiscal-report-filing.entity';
import { NotFoundError } from '../i18n/localized.exception';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';

/**
 * Which returns are tracked month by month is each market's to declare
 * (`MarketReturnFiling.tracked`), not a list in this module: the Dominican 606/607/608/609 and
 * Mexico's Balanza and Catálogo are monthly obligations, while the Pólizas file is answered when
 * the SAT asks for it — tracking that as monthly would show eleven months «not filed» that were
 * never due. The list used to live here, so adding a market's returns meant editing it.
 */

/** One month's report as the filing calendar shows it. */
export interface FiscalReportFilingView {
  kind: string;
  year: number;
  month: number;
  status: FiscalReportFilingStatus;
  recordCount: number;
  lastHash: string;
  lastGeneratedAt: string;
  submittedRecordCount: number | null;
  submittedAt: string | null;
  submissionReference: string | null;
  /**
   * Filed, and the data has changed since: the last file generated is not the one that was filed.
   * A rectifying return is what this calls for.
   */
  changedSinceSubmission: boolean;
  /** Why the month's filing is not owed, from its last generation; null when it is. */
  dispensation: FiscalReportFiling['dispensation'];
}

export interface FilingPeriod {
  organizationId: string;
  /** The authority's own name for the filing, as its market declares it (`606`, `balanza`). */
  kind: string;
  year: number;
  month: number;
}

/**
 * Where each month's fiscal report stands: generated, filed, and whether what was filed is still
 * what the books say.
 *
 * Generation is recorded every time a file is produced — a download, or a check from the filing
 * calendar — with the record count and the SHA-256 of the file. Filing is declared by the user
 * with the authority's acknowledgement, and freezes the hash of the file it refers to. A later
 * generation that hashes differently is a change after filing, and the calendar says so.
 */
@Injectable()
export class FiscalReportFilingsService {
  constructor(
    @InjectTenantRepository(FiscalReportFiling)
    private readonly filings: Repository<FiscalReportFiling>,
  ) {}

  /** Record that `body` was generated for the period. Returns the filing as it now stands. */
  async recordGeneration(
    period: FilingPeriod,
    body: string,
    records: number,
    actorUserId: string | null,
    dispensation: FiscalReportFiling['dispensation'] = null,
  ): Promise<FiscalReportFilingView> {
    await this.filings.upsert(
      {
        organizationId: period.organizationId,
        kind: period.kind,
        year: period.year,
        month: period.month,
        recordCount: records,
        lastHash: sha256(body),
        lastGeneratedAt: new Date(),
        lastGeneratedByUserId: actorUserId,
        dispensation,
      },
      { conflictPaths: ['organizationId', 'kind', 'year', 'month'], skipUpdateIfNoValuesChanged: false },
    );
    return toView(await this.require(period));
  }

  /** Every tracked report of the year, generated or filed, in calendar order. */
  /**
   * The first day the company has anything to report: the earlier of the day its books opened here
   * (`booksOpenedOn`, on its own calendar) and the date of its oldest posted record (journal entry,
   * sales invoice, supplier bill).
   *
   * The calendar used to start every January, so a company created in September was shown eight
   * months of every return as «Overdue» — thirty-two red chips for months in which it did not exist
   * (QA A-15). A month before this date has nothing to file; the calendar says «Not applicable».
   * Records dated before the company existed — an opening balance, history imported from the
   * previous system — move the start back, because those months do have something to report.
   */
  async activeSince(organizationId: string): Promise<string> {
    // The day the books opened is the company's own (L-9c): it was `created_at::date`, the day on
    // the server's clock, read here from the company's row. LEAST ignores the NULLs of a company
    // with no records, and the opening day is never NULL, so there is always an answer.
    const { booksOpenedOn } = await organizationCalendar(this.filings.manager, organizationId);
    // As text, so no driver turns the date into a midnight in some other time zone.
    const [row]: Array<{ since: string }> = await this.filings.query(
      `SELECT to_char(LEAST(
                $2::date,
                (SELECT MIN(j."date")::date FROM "journal_entries" j WHERE j."organization_id" = $1),
                (SELECT MIN(i."issueDate")::date FROM "invoices" i WHERE i."organization_id" = $1),
                (SELECT MIN(b."date")::date FROM "vendor_bills" b WHERE b."organization_id" = $1)
              ), 'YYYY-MM-DD') AS since`,
      [organizationId, booksOpenedOn],
    );
    return row.since;
  }

  async list(organizationId: string, year: number): Promise<FiscalReportFilingView[]> {
    const rows = await this.filings.find({
      where: { organizationId, year },
      order: { month: 'ASC', kind: 'ASC' },
    });
    return rows.map(toView);
  }

  /**
   * Declare the period's last generated file as filed, with the authority's acknowledgement.
   *
   * Declaring it again — a rectifying return, filed after the data was corrected — replaces the
   * acknowledgement and the hash: the filing on record is the latest one the authority accepted.
   */
  async markSubmitted(
    period: FilingPeriod,
    reference: string,
    actorUserId: string,
  ): Promise<FiscalReportFilingView> {
    const filing = await this.require(period);
    filing.status = FiscalReportFilingStatus.SUBMITTED;
    filing.submittedHash = filing.lastHash;
    filing.submittedRecordCount = filing.recordCount;
    filing.submittedAt = new Date();
    filing.submittedByUserId = actorUserId;
    filing.submissionReference = reference.trim();
    return toView(await this.filings.save(filing));
  }

  /** Undo a filing declared by mistake. The generation history stays. */
  async clearSubmission(period: FilingPeriod): Promise<FiscalReportFilingView> {
    const filing = await this.require(period);
    filing.status = FiscalReportFilingStatus.GENERATED;
    filing.submittedHash = null;
    filing.submittedRecordCount = null;
    filing.submittedAt = null;
    filing.submittedByUserId = null;
    filing.submissionReference = null;
    return toView(await this.filings.save(filing));
  }

  private async require(period: FilingPeriod): Promise<FiscalReportFiling> {
    const filing = await this.filings.findOne({
      where: {
        organizationId: period.organizationId,
        kind: period.kind,
        year: period.year,
        month: period.month,
      },
    });
    if (!filing) {
      throw new NotFoundError('compliance.fiscal_report_not_generated', {
        kind: period.kind,
        period: `${period.year}-${String(period.month).padStart(2, '0')}`,
      });
    }
    return filing;
  }
}

function sha256(body: string): string {
  return createHash('sha256').update(body, 'utf8').digest('hex');
}

function toView(filing: FiscalReportFiling): FiscalReportFilingView {
  return {
    kind: filing.kind,
    year: filing.year,
    month: filing.month,
    status: filing.status,
    recordCount: filing.recordCount,
    lastHash: filing.lastHash,
    lastGeneratedAt: new Date(filing.lastGeneratedAt).toISOString(),
    submittedRecordCount: filing.submittedRecordCount,
    submittedAt: filing.submittedAt ? new Date(filing.submittedAt).toISOString() : null,
    submissionReference: filing.submissionReference,
    changedSinceSubmission:
      filing.status === FiscalReportFilingStatus.SUBMITTED && filing.submittedHash !== filing.lastHash,
    dispensation: filing.dispensation ?? null,
  };
}
