import { ExclusiveJob } from '../shared/scheduling/exclusive-job';

import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { LessThan, Repository } from 'typeorm';
import { FiscalYear, FiscalYearStatus } from './entities/fiscal-year.entity';
import { LedgerSettings } from './settings/ledger-settings.entity';
import { loadDomainSettings } from '../shared/settings/entity-settings.store';
import { SchedulerLockService } from '../shared/scheduler/scheduler-lock.service';
import { forEachTenant } from '../shared/tenancy/tenant-job';
import { addMonthsIso, toIsoMonth } from '../common/dates';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

@Injectable()
export class FiscalYearArchivingService {
  private readonly logger = new Logger(FiscalYearArchivingService.name);

  constructor(
    private readonly schedulerLock: SchedulerLockService,
    @InjectTenantRepository(FiscalYear)
    private readonly fiscalYearRepository: Repository<FiscalYear>,
    private readonly db: TenantUnitOfWork,
  ) {}




  @Cron('0 4 1 * *')
  @ExclusiveJob()
  async handleCron() {
    this.logger.log('Iniciando job de archivado de años fiscales...');
    // server-calendar-allow: a once-a-month key for the cross-tenant job's lock, not a date of any company.
    const month = toIsoMonth(new Date());
    // Each tenant in its own context: fiscal years and settings are behind the row-level policies.
    await this.db.forEachTenant(async (organizationId) => {
      // Archiving marks years as archived, so a second replica running the same month would find
      // nothing to do — but the claim keeps the log honest and the work single-writer.
      await this.schedulerLock
        .runOnce('fiscal-year-archiving', `${organizationId}:${month}`, () =>
          this.archiveForOrganization(organizationId),
        )
        .catch((error) => {
          this.logger.error(`Fiscal-year archiving failed for ${organizationId}: ${(error as Error).message}`);
        });
    });
  }

  private async archiveForOrganization(organizationId: string): Promise<void> {
    const settings = await loadDomainSettings(this.db.getRepository(LedgerSettings).manager, LedgerSettings, organizationId);

    const archiveYears = settings.fiscalArchiveAfterYears;
    // A calendar cut-off on a `date` column, counted from the company's today: the server's UTC
    // day moved the boundary a day ahead every evening west of Greenwich (F-45).
    const today = await organizationToday(this.db.getRepository(LedgerSettings).manager, organizationId);
    const cutoffDate = addMonthsIso(today, -12 * archiveYears);

    const yearsToArchive = await this.fiscalYearRepository.find({
      where: {
        organizationId,
        status: FiscalYearStatus.CLOSED,
        endDate: LessThan(cutoffDate as unknown as Date),
      },
    });

    if (yearsToArchive.length > 0) {
      this.logger.log(`Archivando ${yearsToArchive.length} año(s) fiscal(es) para la organización ${organizationId}.`);
      for (const year of yearsToArchive) {
        year.status = FiscalYearStatus.LOCKED;
      }
      await this.fiscalYearRepository.save(yearsToArchive);
    }
  }
}