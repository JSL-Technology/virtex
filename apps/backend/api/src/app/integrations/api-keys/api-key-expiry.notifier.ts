import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { announce } from '../../common/events/domain-event';
import { Cron } from '@nestjs/schedule';
import { API_KEY_EXPIRY_NOTICE_DAYS } from '@virtex/shared/types';
import { DataSource } from 'typeorm';
import { API_KEY_EXPIRING, ApiKeyExpiringEvent } from '../../contracts/business-events/integration-health.events';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { forEachTenant } from '../../shared/tenancy/tenant-job';

/**
 * Warns, once per key, that it is about to stop working: an integration that dies on a date nobody
 * remembers is the usual price of keys that expire.
 *
 * Only keys in use, or never used and still young enough to be waiting for their integration, are
 * worth a notice; one that has been idle for a quarter is left to expire.
 */
@Injectable()
export class ApiKeyExpiryNotifier {
  private readonly logger = new Logger(ApiKeyExpiryNotifier.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly events: EventEmitter2,
  ) {}

  @Cron('40 12 * * *', { name: 'api-key-expiry-notice' })
  @ExclusiveJob()
  async handleCron(): Promise<void> {
    await forEachTenant(
      this.dataSource,
      async (organizationId) => void (await this.notify(organizationId)),
      undefined,
      (organizationId, error) => this.logger.error(`API key expiry notice failed for ${organizationId}: ${(error as Error).message}`),
    );
  }

  /** Marks and announces the company's keys about to expire. Returns how many. */
  async notify(organizationId: string): Promise<number> {
    // Claimed in the same statement that finds them, so two runs announce each key once.
    const [rows]: [Array<Omit<ApiKeyExpiringEvent, 'organizationId' | 'expiresAt'> & { expiresAt: Date }>, number] = await this.dataSource.query(
      `UPDATE "api_keys" SET "expiry_notified_at" = now()
        WHERE "organization_id" = $1 AND "revoked_at" IS NULL AND "expiry_notified_at" IS NULL
          AND "expires_at" > now() AND "expires_at" <= now() + make_interval(days => $2)
          AND COALESCE("last_used_at", "created_at") > now() - interval '90 days'
        RETURNING "id" AS "apiKeyId", "name", "hint", "expires_at" AS "expiresAt"`,
      [organizationId, API_KEY_EXPIRY_NOTICE_DAYS],
    );
    for (const row of rows) {
      const event: ApiKeyExpiringEvent = { ...row, organizationId, expiresAt: new Date(row.expiresAt).toISOString() };
      announce(this.events, API_KEY_EXPIRING, event);
    }
    return rows.length;
  }
}
