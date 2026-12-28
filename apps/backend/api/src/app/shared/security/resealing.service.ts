import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { resealRows, type ResealOutcome } from '../../common/database/reseal-rows';
import { sealedColumnsOf, type SealedColumn } from '../../common/security/sealed-columns';
import { SealedValues } from '../../common/security/sealed-values';
import { ExclusiveJob } from '../scheduling/exclusive-job';
import { forEachTenant } from '../tenancy/tenant-job';

export interface ResealingReport extends ResealOutcome {
  /** Companies whose data was not looked at: they are not being served, or theirs failed. */
  notVisited: number;
}

/**
 * Writes again, with the key in force, what another one sealed (audit of 27-dic-2026, FU-40).
 *
 * Changing `ENCRYPTION_SECRET` is two steps for whoever runs the server: put the new one, with the
 * old one in `ENCRYPTION_SECRET_PREVIOUS`; and take the old one out when this job says that nothing
 * is left on it. Without this the old one could never go: a bank account is written once, and what
 * is not written again stays on the key it was sealed with.
 *
 * Every night, company by company, and then what belongs to people and not to a company. Which
 * columns there are is asked of the entities ({@link sealedColumnsOf}), so a new one is not
 * forgotten here.
 *
 * `npm run ops:reseal` does the same at once, for a secret that has leaked and cannot wait.
 */
@Injectable()
export class ResealingService {
  private readonly logger = new Logger(ResealingService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly sealed: SealedValues,
  ) {}

  @Cron('41 4 * * *')
  @ExclusiveJob()
  async resealAll(): Promise<ResealingReport> {
    const columns = sealedColumnsOf(this.dataSource);
    const total: ResealingReport = { resealed: 0, failed: 0, notVisited: 0 };
    const reseal = async (column: SealedColumn, organizationId: string | null) => {
      const { resealed, failed } = await this.reseal(column, organizationId);
      total.resealed += resealed;
      total.failed += failed;
    };
    await forEachTenant(
      this.dataSource,
      async (organizationId) => {
        for (const column of columns) if (column.company) await reseal(column, organizationId);
      },
      undefined,
      (organizationId, error) => {
        total.notVisited++;
        this.logger.error(`Resealing failed for company ${organizationId}: ${(error as Error).message}`);
      },
      (skipped) => {
        total.notVisited += skipped.length;
      },
    );
    for (const column of columns) if (!column.company) await reseal(column, null);
    this.report(total);
    return total;
  }

  /** One column, of one company when it is a company's; call it inside that company's context. */
  async reseal({ table, column, use, fingerprint, company }: SealedColumn, organizationId: string | null): Promise<ResealOutcome> {
    // An account secret does not say its key: each one has to be tried, which is only worth it while there is another to find.
    if (use === 'account-secret' && !this.sealed.isChangingKey()) return { resealed: 0, failed: 0 };
    return resealRows(
      this.dataSource,
      { table, columns: [column], company: company && organizationId ? { column: company, id: organizationId } : null },
      async ([value]) => {
        if (this.sealed.isCurrent(use, value)) return null;
        // Stored before the column was sealed: it is what it says, and this is when it stops being so.
        const inTheClear = use === 'personal-data' && !this.sealed.isSealed(use, value);
        const content = inTheClear ? value : this.sealed.open(use, value);
        return { [column]: this.sealed.seal(use, content), ...(fingerprint ? { [fingerprint]: this.sealed.fingerprint(content) } : {}) };
      },
      (id, error) => this.logger.error({ event: 'reseal_failed', table, column, id }, `Left as it was: ${(error as Error).message}`),
    );
  }

  private report({ resealed, failed, notVisited }: ResealingReport): void {
    const facts = { event: 'resealed', resealed, failed, notVisited };
    const done = `Sealed again with the key in force: ${resealed}. Failed: ${failed}. Companies not visited: ${notVisited}.`;
    if (!this.sealed.isChangingKey()) {
      if (resealed || failed) this.logger.log(facts, done);
    } else if (failed || notVisited) {
      this.logger.warn(facts, `${done} ENCRYPTION_SECRET_PREVIOUS is still needed.`);
    } else {
      this.logger.log(facts, `${done} ENCRYPTION_SECRET_PREVIOUS is no longer needed.`);
    }
  }
}
