import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ExclusiveJob } from '../scheduling/exclusive-job';
import { TenantUnitOfWork } from '../tenancy/tenant-unit-of-work';

/**
 * How long a request is remembered by its `Idempotency-Key`. Far beyond any retry — a till that
 * comes back after weeks without a network included — and still an end: the record keeps the whole
 * answer, which repeats the data of customers and invoices.
 */
export const IDEMPOTENCY_RETENTION_DAYS = 90;

/** Rows of one company deleted per statement, so that the first run over a long history takes no long lock. */
const BATCH = 5_000;

/**
 * Forgets the requests nobody can still be repeating.
 *
 * The table was given an index for this sweep and no sweep: it kept a copy of every answer of every
 * transition for ever. Every night, per company.
 */
@Injectable()
export class IdempotencyRetentionService {
  private readonly logger = new Logger(IdempotencyRetentionService.name);

  constructor(private readonly db: TenantUnitOfWork) {}

  @Cron('17 5 * * *')
  @ExclusiveJob()
  async nightly(only?: readonly string[]): Promise<void> {
    await this.db.forEachTenant(async (organizationId) => void (await this.purge(organizationId)),
      only,
      (organizationId, error) => this.logger.error({ event: 'idempotency_retention_failed', organizationId, error: (error as Error)?.message }, 'could not forget old requests'),
    );
  }

  /**
   * One company's, in that company's unit of work: the current one when it is this company's, else
   * one of its own (`within`). Never on a connection without a company, where RLS would show no row
   * and the purge would report zero forgotten in silence. Returns how many were forgotten.
   */
  purge(organizationId: string): Promise<number> {
    return this.db.within(organizationId, () => this.purgeInUnitOfWork(organizationId));
  }

  private async purgeInUnitOfWork(organizationId: string): Promise<number> {
    const manager = this.db.manager;
    let forgotten = 0;
    for (let last = BATCH; last === BATCH; forgotten += last) {
      const [{ n }]: Array<{ n: number }> = await manager.query(
        `WITH gone AS (
           DELETE FROM "idempotency_records" WHERE "id" IN (
             SELECT "id" FROM "idempotency_records"
              WHERE "organization_id" = $1 AND "created_at" < now() - make_interval(days => $2::int)
              ORDER BY "created_at" LIMIT $3)
           RETURNING 1)
         SELECT count(*)::int AS n FROM gone`,
        [organizationId, IDEMPOTENCY_RETENTION_DAYS, BATCH],
      );
      last = n;
    }
    return forgotten;
  }
}
