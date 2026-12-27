import { EventEmitter2 } from '@nestjs/event-emitter';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { DataSource } from 'typeorm';
import { AccessAuditAdapter, ChangeAuditAdapter } from '../../audit/access-audit.adapter';
import { AuditTrailService } from '../../audit/audit.service';
import { AuditLog } from '../../audit/entities/audit-log.entity';
import { UploadInspector } from '../../common/uploads/upload-inspector';
import { inspectedFile } from '../../common/uploads/testing/inspected-file';
import { TaxpayerSubjectRegistry } from '../../contracts/taxpayer-registry/taxpayer-registry.contract';
import { COUNTERPARTS_CHANGED, CounterpartsChangedEvent, REGISTRY_NEEDS_ATTENTION, RegistryNeedsAttentionEvent } from '../../contracts/taxpayer-registry/taxpayer-registry.events';
import type { OfficialSourceClient } from '../../shared/official-sources/official-source.client';
import { ClusterGauges } from '../../shared/observability/cluster-gauges';
import { StorageReclaimer } from '../../storage/storage-reclaimer.service';
import { StorageService, StoredFileStream } from '../../storage/storage.service';
import { CounterpartWatchService } from '../counterpart-watch.service';
import { TaxpayerRegistryCorrection } from '../entities/taxpayer-registry-correction.entity';
import { TaxpayerRegistryEntry } from '../entities/taxpayer-registry-entry.entity';
import { TaxpayerRegistryHistory } from '../entities/taxpayer-registry-history.entity';
import { TaxpayerRegistrySettings } from '../entities/taxpayer-registry-settings.entity';
import { TaxpayerRegistrySource } from '../entities/taxpayer-registry-source.entity';
import { TaxpayerRegistryVersion } from '../entities/taxpayer-registry-version.entity';
import { ListedNumbersService } from '../listed-numbers.service';
import { RegistryCollectorService } from '../registry-collector.service';
import { RegistryJob, RegistryLoadingService } from '../registry-loading.service';
import { RegistryOperationsService } from '../registry-operations.service';
import { RegistryStore } from '../registry-store';
import { RegistryUpkeepService } from '../registry-upkeep.service';
import { TaxpayerRegistryService } from '../taxpayer-registry.service';
import { QaTaxpayer, qaRegistryFile } from './qa-registry';

/** Storage that is a map, with the real naming and nothing else. */
class MemoryStorage extends StorageService {
  readonly objects = new Map<string, Buffer>();
  protected async put(storageKey: string, bytes: Buffer): Promise<void> {
    this.objects.set(storageKey, bytes);
  }
  async getStream(storageKey: string): Promise<StoredFileStream> {
    const bytes = this.objects.get(storageKey);
    if (!bytes) throw new Error('No such object');
    return { stream: Readable.from([bytes]), fileSize: bytes.length } as StoredFileStream;
  }
  async delete(storageKey: string): Promise<void> {
    this.objects.delete(storageKey);
  }
}

/**
 * The registry run by hand against a real database: everything real but the queue, which a test
 * empties when it wants to, and the storage, which is memory.
 */
export class RegistryDesk {
  readonly storage = new MemoryStorage();
  readonly jobs: Array<{ name: 'load' | 'tell'; data: RegistryJob }> = [];
  readonly attention: RegistryNeedsAttentionEvent[] = [];
  readonly told: CounterpartsChangedEvent[] = [];
  readonly released: string[] = [];
  readonly published: Array<Record<string, unknown>> = [];
  readonly subjects = new TaxpayerSubjectRegistry();

  readonly registry: TaxpayerRegistryService;
  readonly listed: ListedNumbersService;
  readonly loading: RegistryLoadingService;
  readonly operations: RegistryOperationsService;
  readonly upkeep: RegistryUpkeepService;
  readonly collector: RegistryCollectorService;

  /** What the authority's site answers; a test says it. */
  site: OfficialSourceClient['get'] = async () => {
    throw new Error('Nobody asked the site for anything');
  };

  /** Whoever sends files, and whoever decides. */
  readonly sender = randomUUID();
  readonly reviewer = randomUUID();

  constructor(readonly dataSource: DataSource) {
    const events = new EventEmitter2();
    events.on(REGISTRY_NEEDS_ATTENTION, (event) => this.attention.push(event));
    events.on(COUNTERPARTS_CHANGED, (event) => this.told.push(event));
    const queue = { add: async (name: 'load' | 'tell', data: RegistryJob) => this.jobs.push({ name, data }) };
    const reclaimer = { release: async (keys: string[]) => void this.released.push(...keys) } as unknown as StorageReclaimer;
    const trail = new AuditTrailService(dataSource.getRepository(AuditLog));
    const changes = new ChangeAuditAdapter(trail);
    const store = new RegistryStore(dataSource);
    const versions = dataSource.getRepository(TaxpayerRegistryVersion);
    const settings = dataSource.getRepository(TaxpayerRegistrySettings);

    this.registry = new TaxpayerRegistryService(dataSource);
    this.listed = new ListedNumbersService(dataSource);
    this.loading = new RegistryLoadingService(
      versions, dataSource, queue as never, store, this.storage, reclaimer, changes, this.listed,
      new CounterpartWatchService(dataSource, this.subjects, events), events,
    );
    this.operations = new RegistryOperationsService(
      settings, versions, dataSource.getRepository(TaxpayerRegistrySource), dataSource.getRepository(TaxpayerRegistryEntry), dataSource.getRepository(TaxpayerRegistryHistory),
      dataSource.getRepository(TaxpayerRegistryCorrection), dataSource, store, this.listed, changes, new AccessAuditAdapter(trail), events,
    );
    this.upkeep = new RegistryUpkeepService(versions, settings, this.loading, store, reclaimer, {
      publish: async (_topic: string, readings: Record<string, unknown>) => this.published.push(readings),
    } as unknown as ClusterGauges, events);
    this.collector = new RegistryCollectorService(
      dataSource.getRepository(TaxpayerRegistrySource), versions, dataSource,
      { get: (url: string, request: object) => this.site(url, request) } as OfficialSourceClient, new UploadInspector(), this.loading, changes, events,
    );
  }

  /** Send a file and leave it in line. */
  async send(taxpayers: readonly QaTaxpayer[], writtenOn: string, by = this.sender): Promise<number> {
    return this.loading.receive('DO', await inspectedFile('taxpayerRegistry', 'RNC_CONTRIBUYENTES.zip', qaRegistryFile(taxpayers, writtenOn)), undefined, by);
  }

  /** Do everything in line, as the worker would. */
  async work(lastAttempt = true): Promise<void> {
    for (let job = this.jobs.shift(); job; job = this.jobs.shift()) {
      if (job.name === 'load') await this.loading.load(job.data.versionId, lastAttempt);
      else await this.loading.tell(job.data.versionId);
    }
  }

  /** A version in force, whoever has to be asked. */
  async putInForce(taxpayers: readonly QaTaxpayer[], writtenOn: string): Promise<number> {
    const id = await this.send(taxpayers, writtenOn);
    await this.work();
    if ((await this.status(id)) === 'QUARANTINED') {
      await this.loading.release('DO', id, 'Revisada contra la publicación', this.reviewer);
      await this.work();
    }
    return id;
  }

  async status(id: number): Promise<string> {
    return (await this.operations.version('DO', id)).status;
  }

  /** No registry at all, for this market. The tests connect as the owner: the application could not. */
  async clear(): Promise<void> {
    await this.dataSource.query(`DELETE FROM taxpayer_checks WHERE country_code = 'DO'`);
    for (const table of ['corrections', 'history', 'entries', 'activities', 'sources', 'versions', 'settings']) {
      await this.dataSource.query(`DELETE FROM taxpayer_registry_${table} WHERE country_code = 'DO'`);
    }
    await this.dataSource.query(`DELETE FROM taxpayer_registry_staging`);
    await this.listed.refresh();
    for (const list of [this.jobs, this.attention, this.told, this.released, this.published]) list.length = 0;
    this.storage.objects.clear();
  }
}
