import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, LessThan, MoreThan, Not, Repository } from 'typeorm';
import { daysBetween } from '../common/dates';
import { REGISTRY_NEEDS_ATTENTION, RegistryNeedsAttentionEvent } from '../contracts/taxpayer-registry/taxpayer-registry.events';
import { TAXPAYER_REGISTRIES } from '../markets';
import { countryToday } from '../shared/fiscal-clock';
import { ClusterGauges, Readings } from '../shared/observability/cluster-gauges';
import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';
import { TaxpayerRegistrySettings } from './entities/taxpayer-registry-settings.entity';
import { TaxpayerRegistryVersion } from './entities/taxpayer-registry-version.entity';
import { RegistryLoadingService } from './registry-loading.service';
import { REGISTRY_GAUGES } from './registry-metrics';
import { freshnessOf } from './registry-operations.service';
import { RegistryStore } from './registry-store';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** A load takes under a minute and is retried within ten: past this nobody is working on it. */
const STUCK_AFTER_MS = 20 * MINUTE_MS;

/**
 * What keeps the registry right with nobody looking: a load whose worker died goes back in line, a
 * version nobody was told about is told, a registry that stopped arriving is said, and what the
 * retention no longer allows to keep is let go.
 */
@Injectable()
export class RegistryUpkeepService {
  private readonly logger = new Logger(RegistryUpkeepService.name);

  constructor(
    @InjectRepository(TaxpayerRegistryVersion) private readonly versions: Repository<TaxpayerRegistryVersion>,
    @InjectRepository(TaxpayerRegistrySettings) private readonly settings: Repository<TaxpayerRegistrySettings>,
    private readonly loading: RegistryLoadingService,
    private readonly store: RegistryStore,
    private readonly reclaimer: StorageReclaimer,
    private readonly gauges: ClusterGauges,
    private readonly events: EventEmitter2,
  ) {}

  @Cron('*/10 * * * *')
  @ExclusiveJob()
  async resume(): Promise<void> {
    const readings: Required<Readings> = Object.fromEntries(Object.values(REGISTRY_GAUGES).map((name) => [name, []]));
    for (const country of TAXPAYER_REGISTRIES.keys()) {
      // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
      const stuck = await this.versions.findBy({
        countryCode: country,
        status: In(['RECEIVED', 'READING', 'RELEASED']),
        updatedAt: LessThan(new Date(Date.now() - STUCK_AFTER_MS)),
      });
      for (const version of stuck) await this.loading.enqueue('load', version.id);

      // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
      const untold = await this.versions.findBy({ countryCode: country, toldAt: IsNull(), activatedAt: MoreThan(new Date(Date.now() - 7 * DAY_MS)) });
      for (const version of untold) await this.loading.enqueue('tell', version.id);

      // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
      const inForce = await this.versions.findOneBy({ countryCode: country, status: 'ACTIVE' });
      // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
      const waiting = await this.versions.countBy({ countryCode: country, status: 'QUARANTINED' });
      const labels = { country };
      readings[REGISTRY_GAUGES.stuck].push({ labels, value: stuck.length });
      readings[REGISTRY_GAUGES.waiting].push({ labels, value: waiting });
      if (inForce) {
        readings[REGISTRY_GAUGES.age].push({ labels, value: daysBetween(inForce.publishedOn, countryToday(country)) });
        readings[REGISTRY_GAUGES.taxpayers].push({ labels, value: inForce.rowCount ?? 0 });
      }
    }
    await this.gauges.publish('taxpayer-registry', readings);
  }

  /** Once a day, at the start of the working day in the Americas. */
  @Cron('19 12 * * *')
  @ExclusiveJob()
  async daily(): Promise<void> {
    for (const [country, registry] of TAXPAYER_REGISTRIES) {
      try {
        await this.remind(country, registry.authority);
        const purged = await this.store.purge(country);
        if (purged > 0) this.logger.log({ event: 'taxpayer_history_purged', country, rows: purged });
        await this.releaseFiles(country);
      } catch (error) {
        this.logger.error({ event: 'taxpayer_registry_upkeep_failed', country, error: (error as Error).message });
      }
    }
  }

  private async remind(country: string, authority: string): Promise<void> {
    const attention = (matter: RegistryNeedsAttentionEvent['matter'], versionId: number, ageDays?: number) =>
      this.events.emit(REGISTRY_NEEDS_ATTENTION, { countryCode: country, authority, matter, versionId, actorUserId: null, ageDays } satisfies RegistryNeedsAttentionEvent);

    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const overdue = await this.versions.findBy({ countryCode: country, status: 'QUARANTINED', updatedAt: LessThan(new Date(Date.now() - DAY_MS)) });
    for (const version of overdue) attention('review_overdue', version.id);

    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const [settings, inForce] = [await this.settings.findOneBy({ countryCode: country }), await this.versions.findOneBy({ countryCode: country, status: 'ACTIVE' })];
    if (!settings || !inForce) return;
    const ageDays = daysBetween(inForce.publishedOn, countryToday(country));
    const freshness = freshnessOf(ageDays, settings);
    if (freshness === 'late' || freshness === 'stale') attention('stale', inForce.id, ageDays);
    if (freshness === 'stale') this.logger.error({ event: 'taxpayer_registry_stale', country, version: inForce.id, ageDays });
  }

  /** The files whose version cannot come back any more. The database says which it lets go. */
  private async releaseFiles(country: string): Promise<void> {
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const kept = await this.versions.find({ where: { countryCode: country, objectKey: Not(IsNull()) }, select: ['id', 'objectKey'] });
    const inUse = new Map<string, number>();
    for (const { objectKey } of kept) inUse.set(objectKey as string, (inUse.get(objectKey as string) ?? 0) + 1);
    for (const version of kept) {
      const key = version.objectKey as string;
      if (!(await this.store.forgetFile(version.id))) continue;
      // A version brought back is read from the same file as the one it repeats.
      const others = (inUse.get(key) as number) - 1;
      inUse.set(key, others);
      if (others === 0) await this.reclaimer.release([key], 'taxpayer registry file past its retention');
    }
  }
}
