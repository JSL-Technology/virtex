import { createHash } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { DataSource, EntityManager, Repository } from 'typeorm';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { UPLOAD_POLICIES } from '../common/uploads/upload-policy';
import { ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import { REGISTRY_NEEDS_ATTENTION, RegistryNeedsAttentionEvent } from '../contracts/taxpayer-registry/taxpayer-registry.events';
import { BadRequestError, NotFoundError, UnprocessableEntityError } from '../i18n/localized.exception';
import { type MarketTaxpayerRegistry, TaxpayerRegistryFormatError, taxpayerRegistryOf } from '../markets';
import { countryToday } from '../shared/fiscal-clock';
import { readStoredObject } from '../storage/read-object';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';
import { StorageService } from '../storage/storage.service';
import { CounterpartWatchService } from './counterpart-watch.service';
import { TaxpayerRegistrySettings } from './entities/taxpayer-registry-settings.entity';
import { TaxpayerRegistryVersion } from './entities/taxpayer-registry-version.entity';
import { ListedNumbersService } from './listed-numbers.service';
import { describeRegistryFile, readRegistryFile } from './reading/registry-file';
import { RegistryStore } from './registry-store';

export const TAXPAYER_REGISTRY_QUEUE = 'taxpayer-registry';

/** `load`: read a file and settle it. `tell`: tell each company which of its records changed. */
export interface RegistryJob {
  versionId: number;
}

/** Rows a statement puts in staging. */
const BATCH_ROWS = 5_000;

/**
 * How a file becomes the registry in force (ADR-0034).
 *
 *  1. **Received.** The authority's own file, collected by the platform or sent by an operator. What
 *     it is —one of the published files, a known encoding— is settled before keeping it, so a wrong
 *     one is answered at once.
 *     The file is stored as it came, with its fingerprint, and the version is recorded.
 *  2. **Read.** A worker reads every row into staging and has the database compare them with what is
 *     in force. The same worker does it again from the stored file if it dies half way.
 *  3. **Settled.** In one transaction the database puts it in force, or holds it when it changes more
 *     than a day's worth of taxpayers, until a second person releases it.
 *  4. **Told.** Each company learns which of its own customers and suppliers changed state.
 *
 * Bringing back a previous version is the same road, starting from the file that version was read from.
 */
@Injectable()
export class RegistryLoadingService {
  private readonly logger = new Logger(RegistryLoadingService.name);

  constructor(
    @InjectRepository(TaxpayerRegistryVersion) private readonly versions: Repository<TaxpayerRegistryVersion>,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectQueue(TAXPAYER_REGISTRY_QUEUE) private readonly queue: Queue<RegistryJob>,
    private readonly store: RegistryStore,
    private readonly storage: StorageService,
    private readonly reclaimer: StorageReclaimer,
    private readonly auditTrail: ChangeAuditPort,
    private readonly listed: ListedNumbersService,
    private readonly watch: CounterpartWatchService,
    private readonly events: EventEmitter2,
  ) {}

  // ── What an operator does ───────────────────────────────────────────────────────────────────────

  /** Take a file in. `actorUserId` is null when nobody sent it: the platform collected it. */
  async receive(countryCode: string, file: InspectedFile<'taxpayerRegistry'>, publishedOn: string | undefined, actorUserId: string | null): Promise<number> {
    const { country, registry } = this.requireRegistry(countryCode);
    const description = await describeRegistryFile(file.buffer, registry).catch((error) => {
      throw error instanceof TaxpayerRegistryFormatError ? refusalAsAnswer(error) : error;
    });
    const day = publishedOn ?? description.writtenOn;
    if (!day) throw new BadRequestError('taxpayer_registry.published_on_needed');
    if (day > countryToday(country)) throw new UnprocessableEntityError('taxpayer_registry.published_in_the_future');

    const stored = await this.storage.upload(file, country);
    try {
      const versionId = await this.dataSource.transaction(async (manager) => {
        const id = await this.store.receive(manager, {
          countryCode: country,
          sourceCode: description.file.code,
          publishedOn: day,
          fileName: file.fileName,
          sha256: fingerprint(file.buffer),
          bytes: file.size,
          objectKey: stored.storageKey,
          encoding: description.encoding,
          readerVersion: registry.readerVersion,
          rulesVersion: registry.rulesVersion,
          actorUserId,
        });
        await this.audit(manager, actorUserId, id, 'CREATE', { publishedOn: day, fileName: file.fileName });
        return id;
      });
      await this.enqueue('load', versionId);
      return versionId;
    } catch (error) {
      if (error instanceof HttpException) await this.reclaimer.release([stored.storageKey], 'taxpayer registry file not received');
      throw error;
    }
  }

  /** A second person lets a held version take force. */
  async release(countryCode: string, versionId: number, reason: string, actorUserId: string): Promise<void> {
    await this.requireVersion(countryCode, versionId);
    await this.dataSource.transaction(async (manager) => {
      await this.store.release(manager, versionId, actorUserId, reason);
      await this.audit(manager, actorUserId, versionId, 'UPDATE', { decision: 'RELEASED', reason });
    });
    await this.enqueue('load', versionId);
  }

  async discard(countryCode: string, versionId: number, reason: string, actorUserId: string): Promise<void> {
    await this.requireVersion(countryCode, versionId);
    await this.dataSource.transaction(async (manager) => {
      await this.store.discard(manager, versionId, actorUserId, reason);
      await this.audit(manager, actorUserId, versionId, 'UPDATE', { decision: 'DISCARDED', reason });
    });
  }

  /** Bring back a version that was in force, from the file it was read from. */
  async restore(countryCode: string, versionId: number, reason: string, actorUserId: string): Promise<number> {
    await this.requireVersion(countryCode, versionId);
    const restored = await this.dataSource.transaction(async (manager) => {
      const id = await this.store.restore(manager, versionId, actorUserId, reason);
      await this.audit(manager, actorUserId, id, 'CREATE', { restores: versionId, reason });
      return id;
    });
    await this.enqueue('load', restored);
    return restored;
  }

  // ── What the worker does ────────────────────────────────────────────────────────────────────────

  /** Put a job in line. The same version is never in line twice for the same thing. */
  async enqueue(name: 'load' | 'tell', versionId: number): Promise<void> {
    await this.queue.add(name, { versionId }, {
      jobId: `${name}-${versionId}`,
      attempts: 5,
      backoff: { type: 'exponential', delay: 15_000 },
      removeOnComplete: true,
      // The version says how it ended; a failed job left behind would keep its id from being used again.
      removeOnFail: true,
    });
  }

  /**
   * Read a version and settle it. Repeated from the start as many times as it takes: until the last
   * step nothing of it is in force.
   *
   * @param lastAttempt whether a failure now is final, and the version is to say so.
   */
  async load(versionId: number, lastAttempt: boolean): Promise<void> {
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const version = await this.versions.findOneBy({ id: versionId });
    if (!version) return;
    const { registry } = this.requireRegistry(version.countryCode);
    if (!(await this.store.begin(versionId, registry.readerVersion, registry.rulesVersion))) return;

    const startedAt = Date.now();
    try {
      const archive = await this.storedFile(version);
      await this.store.clearStaging(versionId);
      const { file } = await describeRegistryFile(archive, registry);
      const cut = file.activityWidth === null ? null : { countryCode: version.countryCode, width: file.activityWidth };
      const reading = await readRegistryFile(archive, registry, BATCH_ROWS, (batch) => this.store.stage(versionId, batch, cut));
      const settled = await this.store.settle(versionId, reading);
      this.logger.log({ event: 'taxpayer_registry_settled', country: version.countryCode, version: versionId, settled, rows: reading.rowCount, ms: Date.now() - startedAt });
      await this.afterSettling(version, settled);
    } catch (error) {
      if (error instanceof TaxpayerRegistryFormatError) {
        await this.store.refuse(versionId, 'REJECTED', { reason: error.reason, ...error.at });
        await this.afterSettling(version, 'REJECTED');
      } else if (lastAttempt) {
        this.logger.error({ event: 'taxpayer_registry_load_failed', country: version.countryCode, version: versionId, error: (error as Error).message });
        await this.store.refuse(versionId, 'FAILED', { reason: 'load_failed' });
        this.announce(version, 'failed');
      } else {
        throw error;
      }
    } finally {
      await this.store.clearStaging(versionId).catch((error: Error) => this.logger.warn(`Quedaron filas de la versión ${versionId} sin limpiar: ${error.message}`));
    }
  }

  /** Tell every company which of its records changed with a version, and note that they were told. */
  async tell(versionId: number): Promise<void> {
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const version = await this.versions.findOneBy({ id: versionId });
    if (!version?.activatedAt || version.toldAt) return;
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const settings = await this.dataSource.manager.findOneByOrFail(TaxpayerRegistrySettings, { countryCode: version.countryCode });
    // One that is only observed says nothing to a company, neither when asked nor on its own.
    if (settings.mode === 'ACTIVE') await this.watch.tellCompanies(version, this.requireRegistry(version.countryCode).registry.authority);
    await this.store.told(versionId);
  }

  private async afterSettling(version: TaxpayerRegistryVersion, settled: 'ACTIVE' | 'QUARANTINED' | 'REJECTED'): Promise<void> {
    if (settled === 'QUARANTINED') this.announce(version, 'review');
    if (settled === 'REJECTED') this.announce(version, 'rejected');
    if (settled !== 'ACTIVE') return;
    // Whoever sent it is waiting to know. One the platform collects takes force most days: that is no news.
    if (version.uploadedBy) this.announce(version, 'activated');
    // The other replicas notice within a minute; this one need not wait.
    await this.listed.refresh();
    await this.enqueue('tell', version.id);
  }

  private announce(version: TaxpayerRegistryVersion, matter: RegistryNeedsAttentionEvent['matter']): void {
    this.events.emit(REGISTRY_NEEDS_ATTENTION, {
      countryCode: version.countryCode,
      authority: this.requireRegistry(version.countryCode).registry.authority,
      matter,
      versionId: version.id,
      actorUserId: null,
    } satisfies RegistryNeedsAttentionEvent);
  }

  /** The file as it was received: what storage gives back has to be, byte by byte, what was kept. */
  private async storedFile(version: TaxpayerRegistryVersion): Promise<Buffer> {
    if (!version.objectKey) throw new TaxpayerRegistryFormatError('altered_file');
    const archive = await readStoredObject(this.storage, version.objectKey, UPLOAD_POLICIES.taxpayerRegistry.maxBytes);
    if (fingerprint(archive) !== version.fileSha256) throw new TaxpayerRegistryFormatError('altered_file');
    return archive;
  }

  private requireRegistry(countryCode: string): { country: string; registry: MarketTaxpayerRegistry } {
    const country = countryCode.toUpperCase();
    const registry = taxpayerRegistryOf(country);
    if (!registry) throw new NotFoundError('taxpayer_registry.no_registry_for_country', { country });
    return { country, registry };
  }

  private async requireVersion(countryCode: string, versionId: number): Promise<void> {
    const { country } = this.requireRegistry(countryCode);
    if (!(await this.versions.existsBy({ id: versionId, countryCode: country }))) throw new NotFoundError('taxpayer_registry.not_found');
  }

  private audit(manager: EntityManager, userId: string | null, versionId: number, action: 'CREATE' | 'UPDATE', after: object): Promise<void> {
    return this.auditTrail.recordChangesWithin(manager, [
      { userId, organizationId: null, entity: 'taxpayer_registry_versions', entityId: String(versionId), action, before: null, after },
    ]);
  }
}

function fingerprint(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** A file refused on arrival, said to whoever sent it. */
function refusalAsAnswer(error: TaxpayerRegistryFormatError): HttpException {
  return new UnprocessableEntityError(`taxpayer_registry.refusal.${error.reason}`, { ...error.at }, 'TAXPAYER_REGISTRY_FILE_REFUSED');
}
