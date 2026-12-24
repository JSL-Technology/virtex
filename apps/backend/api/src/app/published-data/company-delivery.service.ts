import { isDeepStrictEqual } from 'node:util';
import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import { type CompanyDataConsumer, CompanyDataRegistry, oneAtATimeForCompany } from '../contracts/published-data/company-data.contract';
import type { PublishedContent } from '../markets';
import { ClusterGauges } from '../shared/observability/cluster-gauges';
import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { forEachTenant, runAsTenantJob } from '../shared/tenancy/tenant-job';
import { PublishedDataDelivery } from './entities/published-data-delivery.entity';
import { PublishedDataRollout } from './entities/published-data-rollout.entity';
import { PublishedDataCatalogue } from './published-data.catalogue';
import { PUBLISHED_DATA_GAUGES } from './published-data.metrics';
import { PublishedDataOperations } from './published-data.operations';

/** Companies worked on at once: well under the connection pool, which the requests also use. */
const LANES = 4;
/** An attempt that left companies out is made again after this, then twice as long, up to six hours. */
const FIRST_RETRY_MINUTES = 5;
const LONGEST_RETRY_MINUTES = 360;
/** Attempts that leave a company out before the team is told. */
const ATTEMPTS_WORTH_TELLING = 3;

interface Pending {
  readonly dataset: string;
  readonly country: string;
  readonly revision: number;
  readonly content: PublishedContent;
  readonly consumer: CompanyDataConsumer;
}

/**
 * Takes to each company the published facts it keeps a copy of: its banks, its taxes.
 *
 * A version that takes force reaches every company of the country within minutes, and each new
 * company when it is created; once a night everything is looked at again, which is how a company
 * that was suspended meanwhile catches up. What each one was given is kept beside its own data, so
 * doing it twice changes nothing and what a company took out stays out. One company failing never
 * holds back the rest: the version stays unfinished, with the count on screen, and is tried again.
 */
@Injectable()
export class CompanyDeliveryService {
  private readonly logger = new Logger(CompanyDeliveryService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly catalogue: PublishedDataCatalogue,
    private readonly consumers: CompanyDataRegistry,
    private readonly operations: PublishedDataOperations,
    private readonly auditTrail: ChangeAuditPort,
    private readonly gauges: ClusterGauges,
  ) {}

  @Cron('*/5 * * * *')
  @ExclusiveJob()
  async deliverPending(): Promise<void> {
    const now = new Date();
    const rollouts = await this.rollouts();
    for (const pending of this.inForce()) {
      const last = rollouts.find((row) => row.dataset === pending.dataset && row.revision === pending.revision);
      if (last?.finishedAt || (last?.nextAttemptAt && last.nextAttemptAt > now)) continue;
      await this.deliver(pending);
    }
  }

  @Cron('17 7 * * *')
  @ExclusiveJob()
  async deliverAll(): Promise<void> {
    for (const pending of this.inForce()) await this.deliver(pending);
  }

  /** A company just created. What fails here is not lost: the nightly pass finds it without a delivery. */
  @OnEvent('organization.created', { async: true })
  async onOrganizationCreated(event: { organizationId: string; country: string }): Promise<void> {
    const country = event.country?.trim().toUpperCase();
    try {
      for (const pending of this.inForce().filter((candidate) => candidate.country === country)) {
        await runAsTenantJob(this.dataSource, event.organizationId, () => this.deliverTo(event.organizationId, pending));
      }
    } catch (error) {
      this.logger.error({ event: 'published_data_delivery_failed', organizationId: event.organizationId, error: (error as Error).message });
    }
  }

  /** One attempt at every company of the country: what it did is what the console shows. */
  async deliver(pending: Pending): Promise<PublishedDataRollout> {
    // tenant-scope-guard-allow: how far a version has reached is the platform's, not a company's.
    const repository = this.dataSource.getRepository(PublishedDataRollout);
    const { dataset, revision, country } = pending;
    const before = await repository.findOneBy({ dataset, revision });
    const attempts = (before?.finishedAt ? 0 : (before?.attempts ?? 0)) + 1;
    const companies: Array<{ id: string }> = await this.dataSource.query(`SELECT id FROM organizations WHERE upper(btrim(country)) = $1 ORDER BY id`, [country]);

    let changed = 0;
    let failed = 0;
    // Without companies there is nobody to visit; an empty list would mean everybody.
    if (companies.length > 0) {
      await forEachTenant(
        this.dataSource,
        async (organizationId) => {
          if ((await this.deliverTo(organizationId, pending)) > 0) changed++;
        },
        companies.map((company) => company.id),
        (organizationId, error) => {
          failed++;
          this.logger.error({ event: 'published_data_delivery_failed', dataset, revision, organizationId, error: (error as Error).message });
        },
        (skipped) => this.logger.log({ event: 'published_data_delivery_skipped', dataset, revision, companies: skipped.length }),
        { concurrency: LANES },
      );
    }
    const wait = Math.min(LONGEST_RETRY_MINUTES, FIRST_RETRY_MINUTES * 2 ** Math.min(attempts - 1, 10));
    const rollout = await repository.save({
      dataset,
      revision,
      startedAt: before?.startedAt ?? new Date(),
      finishedAt: failed === 0 ? (before?.finishedAt ?? new Date()) : null,
      attempts,
      companies: companies.length,
      changed: (before?.changed ?? 0) + changed,
      failed,
      nextAttemptAt: failed === 0 ? null : new Date(Date.now() + wait * 60_000),
    });
    if (failed > 0 && attempts === ATTEMPTS_WORTH_TELLING) this.operations.attention(dataset, 'delivery_failed', null, null);
    if (changed > 0 || failed > 0) this.logger.log({ event: 'published_data_delivered', dataset, revision, companies: companies.length, changed, failed });
    return repository.create(rollout);
  }

  /** How many of the company's rows changed. In its own context: the caller put it there. */
  private deliverTo(organizationId: string, { dataset, country, revision, content, consumer }: Pending): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      // Two replicas, or the nightly pass and a new company: one at a time for each company.
      await oneAtATimeForCompany(manager, organizationId, consumer.subject);
      const before = await manager.findOneBy(PublishedDataDelivery, { organizationId, dataset });
      // Another replica already took it something newer than this one has in memory.
      if (before && before.revision > revision) return 0;
      const { given, changed } = await consumer.bringUpToDate(manager, { organizationId, country, content, given: before?.given ?? null });
      if (before && before.revision === revision && isDeepStrictEqual(before.given, given)) return changed;
      await manager.save(PublishedDataDelivery, { organizationId, dataset, revision, given, deliveredAt: new Date() });
      if (changed > 0) {
        await this.auditTrail.recordChangesWithin(manager, [
          {
            userId: null,
            organizationId,
            entity: 'published_data_deliveries',
            entityId: organizationId,
            action: before ? 'UPDATE' : 'CREATE',
            before: before ? { dataset, revision: before.revision } : null,
            after: { dataset, revision, changed },
          },
        ]);
      }
      return changed;
    });
  }

  @Cron('*/10 * * * *')
  @ExclusiveJob()
  async measure(): Promise<void> {
    const rollouts = await this.rollouts();
    const readings = this.inForce().map(({ dataset, revision }) => ({
      labels: { dataset },
      value: rollouts.find((row) => row.dataset === dataset && row.revision === revision)?.failed ?? 0,
    }));
    await this.gauges.publish('published-data-deliveries', { [PUBLISHED_DATA_GAUGES.behind]: readings });
  }

  /** Every dataset some module copies to the companies, with the version this process answers from. */
  private inForce(): Pending[] {
    return this.catalogue.all().flatMap(({ dataset: { definition, content, inForce } }) => {
      const consumer = this.consumers.of(definition.subject);
      return consumer ? [{ dataset: definition.key, country: definition.country, revision: inForce.revision, content, consumer }] : [];
    });
  }

  rollouts(): Promise<PublishedDataRollout[]> {
    // tenant-scope-guard-allow: how far a version has reached is the platform's, not a company's.
    return this.dataSource.getRepository(PublishedDataRollout).find();
  }
}
