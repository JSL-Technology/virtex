import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BusinessEventConsumerRegistry, type DeliveredBusinessEvent } from '../../contracts/business-events/business-event-consumer.registry';
import { ExclusiveJob } from '../scheduling/exclusive-job';
import { forEachTenant, runAsTenantJob, withTenant } from '../tenancy/tenant-job';
import { BusinessEventMessage } from './entities/business-event-message.entity';

/** Minutes to wait after each failed attempt. After the last, the event is set aside with its error. */
const RETRY_AFTER_MINUTES = [1, 5, 15, 60, 180, 720, 1440];
/** Delivered events are kept a while, to answer «did it arrive?», and then removed. */
const KEEP_DELIVERED_DAYS = 30;
/** Companies delivered to at once after a commit: a burst of postings must not take the whole pool. */
const CONCURRENT_COMPANIES = 2;

/**
 * Delivers what is in the outbox to whoever registered for it (ADR-0009, C-41).
 *
 * At least once: an event stays pending until every consumer has reacted, and one that keeps failing is
 * tried again, later each time. A consumer's reaction happens once, because the record of having
 * reacted commits with the reaction. The events of the same thing are delivered in the order they
 * happened; one company's never wait for another's.
 *
 * Two ways in: `wake`, after each commit, for it to arrive at once; and the sweep, every minute, for
 * whatever was left behind — a process that stopped, a consumer that failed.
 */
@Injectable()
export class BusinessEventRelayService {
  private readonly logger = new Logger(BusinessEventRelayService.name);
  private readonly waiting = new Set<string>();
  private lanes = 0;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly consumers: BusinessEventConsumerRegistry,
  ) {}

  /** Deliver this company's pending events soon, on a connection of their own. Never throws. */
  wake(organizationId: string): void {
    this.waiting.add(organizationId);
    if (this.lanes >= CONCURRENT_COMPANIES) return;
    this.lanes += 1;
    setImmediate(() => void this.drain().finally(() => (this.lanes -= 1)));
  }

  private async drain(): Promise<void> {
    for (const organizationId of this.waiting) {
      this.waiting.delete(organizationId);
      if (!this.dataSource.isInitialized) return;
      try {
        await runAsTenantJob(this.dataSource, organizationId, () => this.deliverPending(organizationId));
      } catch (error) {
        this.logger.warn(`Events of ${organizationId} not delivered yet: ${(error as Error).message}`);
      }
    }
  }

  @Cron(CronExpression.EVERY_MINUTE, { name: 'business-events-relay' })
  @ExclusiveJob()
  async sweep(): Promise<void> {
    await forEachTenant(this.dataSource, async (organizationId) => {
      await this.deliverPending(organizationId);
    });
  }

  @Cron('47 3 * * *', { name: 'business-events-retention' })
  @ExclusiveJob()
  async forgetDelivered(): Promise<void> {
    await forEachTenant(this.dataSource, async (organizationId) => {
      await this.dataSource.query(
        `DELETE FROM "business_event_messages" WHERE "organization_id" = $1 AND "delivered_at" < now() - make_interval(days => $2)`,
        [organizationId, KEEP_DELIVERED_DAYS],
      );
    });
  }

  /**
   * Deliver every event of the company that is due; returns how many arrived.
   *
   * In the company's context, opened here when the caller has none: a delivery and the reactions to it
   * share one connection. On two, the reaction would wait for the row its own delivery is holding.
   *
   * One transaction per event, holding the event's row: another replica skips it rather than waiting,
   * and an event being delivered is never delivered twice at once.
   */
  deliverPending(organizationId: string): Promise<number> {
    return withTenant(this.dataSource, organizationId, () => this.deliverDue(organizationId));
  }

  private async deliverDue(organizationId: string): Promise<number> {
    let delivered = 0;
    for (;;) {
      const outcome = await this.dataSource.transaction(async (manager) => {
        const [next] = await manager.query(
          `SELECT message."id" FROM "business_event_messages" message
            WHERE message."organization_id" = $1 AND message."delivered_at" IS NULL AND message."abandoned_at" IS NULL
              AND message."next_attempt_at" <= now()
              AND NOT EXISTS (
                SELECT 1 FROM "business_event_messages" earlier
                 WHERE earlier."organization_id" = message."organization_id"
                   AND earlier."aggregate_type" = message."aggregate_type" AND earlier."aggregate_id" = message."aggregate_id"
                   AND earlier."sequence" < message."sequence"
                   AND earlier."delivered_at" IS NULL AND earlier."abandoned_at" IS NULL)
            ORDER BY message."sequence" LIMIT 1 FOR UPDATE OF message SKIP LOCKED`,
          [organizationId],
        );
        if (!next) return 'none' as const;
        const message = await manager.findOneByOrFail(BusinessEventMessage, { id: next.id });
        const failures = await this.deliver(message);
        await manager.update(BusinessEventMessage, { id: message.id }, this.afterAttempt(message, failures));
        return failures.length === 0 ? ('delivered' as const) : ('failed' as const);
      });
      if (outcome === 'none') return delivered;
      if (outcome === 'delivered') delivered += 1;
    }
  }

  /** Offer the event to each consumer; returns what went wrong, which does not stop the others. */
  private async deliver(message: BusinessEventMessage): Promise<string[]> {
    const event: DeliveredBusinessEvent = {
      id: message.id,
      name: message.name,
      occurredAt: message.occurredAt,
      payload: message.payload,
    };
    const failures: string[] = [];
    for (const consumer of this.consumers.of(message.name)) {
      const attempt = async (label: string, run: () => Promise<unknown>) => {
        try {
          await run();
        } catch (error) {
          failures.push(`${label}: ${(error as Error)?.message ?? error}`);
        }
      };
      await attempt(consumer.name, () =>
        consumer.handle(event, (key, react) =>
          attempt(`${consumer.name}:${key}`, () => this.reactOnce(message, `${consumer.name}:${key}`, react)),
        ),
      );
    }
    return failures;
  }

  /** The reaction and the record of it, together or not at all (a savepoint of the delivery's own). */
  private reactOnce(message: BusinessEventMessage, reaction: string, react: () => Promise<unknown>): Promise<void> {
    return this.dataSource.transaction(async (manager) => {
      const recorded = await manager.query(
        `INSERT INTO "business_event_reactions" ("message_id", "reaction", "organization_id") VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING RETURNING 1`,
        [message.id, reaction, message.organizationId],
      );
      if (recorded.length > 0) await react();
    });
  }

  private afterAttempt(message: BusinessEventMessage, failures: string[]) {
    const attempts = message.attempts + 1;
    if (failures.length === 0) return { attempts, deliveredAt: new Date(), lastError: null };
    const lastError = failures.join('\n').slice(0, 4000);
    const wait = RETRY_AFTER_MINUTES[message.attempts];
    if (wait === undefined) {
      this.logger.error(`Event ${message.name} ${message.id} set aside after ${attempts} attempts: ${lastError}`);
      return { attempts, abandonedAt: new Date(), lastError };
    }
    this.logger.warn(`Event ${message.name} ${message.id} failed (attempt ${attempts}), again in ${wait} min: ${lastError}`);
    return { attempts, nextAttemptAt: new Date(Date.now() + wait * 60_000), lastError };
  }
}
