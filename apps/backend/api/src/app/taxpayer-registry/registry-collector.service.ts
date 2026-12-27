import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { UploadInspector } from '../common/uploads/upload-inspector';
import { UPLOAD_POLICIES } from '../common/uploads/upload-policy';
import { ExternalEffect, externalEffectAllowed } from '../config/external-effects';
import { ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import { REGISTRY_NEEDS_ATTENTION, RegistryNeedsAttentionEvent } from '../contracts/taxpayer-registry/taxpayer-registry.events';
import { isLocalizedError, NotFoundError, ServiceUnavailableError } from '../i18n/localized.exception';
import { type MarketTaxpayerRegistry, type RegistryPublication, TAXPAYER_REGISTRIES, TaxpayerRegistryFormatError } from '../markets';
import { ExclusiveJob } from '../shared/scheduling/exclusive-job';
import { isRefusal, networkFailure, OfficialSourceClient } from '../shared/official-sources/official-source.client';
import { TaxpayerRegistrySource } from './entities/taxpayer-registry-source.entity';
import { TaxpayerRegistryVersion } from './entities/taxpayer-registry-version.entity';
import { describeRegistryFile } from './reading/registry-file';
import { RegistryLoadingService } from './registry-loading.service';

const HOUR_MS = 3_600_000;
/** An authority publishes at most once a day: a look a day finds everything. */
const EVERY_MS = 20 * HOUR_MS;
/** After a look that failed, a few hours: most of what fails is over by then. */
const AFTER_FAILURE_MS = 5 * HOUR_MS;
/** Failures in a row before the team is told: a site down for a morning is not news. */
const FAILURES_WORTH_TELLING = 3;
const NOT_MODIFIED = 304;

/** What a look found, before it is recorded. */
type Found = Pick<TaxpayerRegistrySource, 'outcome' | 'httpStatus' | 'detail'> &
  Partial<Pick<TaxpayerRegistrySource, 'etag' | 'lastModified' | 'receivedVersionId'>>;

/**
 * Brings each registry from where its authority publishes it (ADR-0034).
 *
 * What arrives takes the same road as a file a person sends: the same inspection, the same
 * comparison, the same limits past which somebody has to look at it. This only saves the errand.
 *
 * It asks as what it is. An authority that refuses automated readers is not insisted on: the refusal
 * is recorded, the team is told once, and a person downloads the file with their browser.
 */
@Injectable()
export class RegistryCollectorService {
  private readonly logger = new Logger(RegistryCollectorService.name);

  constructor(
    @InjectRepository(TaxpayerRegistrySource) private readonly sources: Repository<TaxpayerRegistrySource>,
    @InjectRepository(TaxpayerRegistryVersion) private readonly versions: Repository<TaxpayerRegistryVersion>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly client: OfficialSourceClient,
    private readonly inspector: UploadInspector,
    private readonly loading: RegistryLoadingService,
    private readonly auditTrail: ChangeAuditPort,
    private readonly events: EventEmitter2,
  ) {}

  @Cron('52 * * * *')
  @ExclusiveJob()
  async hourly(): Promise<void> {
    if (!externalEffectAllowed(ExternalEffect.ReferenceData)) return;
    for (const country of TAXPAYER_REGISTRIES.keys()) await this.collect(country, false);
  }

  /** Look now, because somebody asked. */
  async collectNow(countryCode: string): Promise<void> {
    const country = countryCode.toUpperCase();
    this.requireRegistry(country);
    if (!externalEffectAllowed(ExternalEffect.ReferenceData)) throw new ServiceUnavailableError('taxpayer_registry.collection_not_allowed');
    await this.collect(country, true);
  }

  async configure(countryCode: string, sourceCode: string, enabled: boolean, actorUserId: string): Promise<void> {
    const country = countryCode.toUpperCase();
    if (!this.requireRegistry(country).files.some((file) => file.code === sourceCode)) throw new NotFoundError('taxpayer_registry.no_such_source', { source: sourceCode });
    await this.dataSource.transaction(async (manager) => {
      // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
      const before = await manager.findOneBy(TaxpayerRegistrySource, { countryCode: country, sourceCode });
      await manager.upsert(TaxpayerRegistrySource, { countryCode: country, sourceCode, enabled, updatedBy: actorUserId, updatedAt: new Date() }, ['countryCode', 'sourceCode']);
      await this.auditTrail.recordChangesWithin(manager, [
        { userId: actorUserId, organizationId: null, entity: 'taxpayer_registry_sources', entityId: `${country}|${sourceCode}`, action: 'UPDATE', before: { enabled: before?.enabled ?? true }, after: { enabled } },
      ]);
    });
  }

  /** The files of a registry in order, until one answers: the next stands in only for one that cannot be read. */
  private async collect(country: string, asked: boolean): Promise<void> {
    const registry = this.requireRegistry(country);
    for (const file of registry.files) {
      try {
        // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
        const known = await this.sources.findOneBy({ countryCode: country, sourceCode: file.code });
        if (known && !known.enabled) continue;
        if (!asked && !isDue(known)) {
          if (known?.outcome === 'RECEIVED' || known?.outcome === 'UNCHANGED') return;
          continue;
        }
        // A load under way settles first: what this look would bring is compared with its result.
        // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
        if (await this.versions.existsBy([{ countryCode: country, status: 'RECEIVED' }, { countryCode: country, status: 'READING' }, { countryCode: country, status: 'RELEASED' }])) return;
        const found = await this.look(country, file, known);
        await this.record(country, registry, file, known, found);
        if (found.outcome === 'RECEIVED' || found.outcome === 'UNCHANGED') return;
      } catch (error) {
        this.logger.error({ event: 'taxpayer_registry_collection_failed', country, source: file.code, error: (error as Error).message });
      }
    }
  }

  private async look(country: string, file: RegistryPublication, known: TaxpayerRegistrySource | null): Promise<Found> {
    let document: Awaited<ReturnType<OfficialSourceClient['get']>>;
    try {
      document = await this.client.get(file.url, {
        etag: known?.etag,
        lastModified: known?.lastModified,
        maxBytes: UPLOAD_POLICIES.taxpayerRegistry.maxBytes,
        timeoutMs: 180_000,
      });
    } catch (error) {
      return { outcome: 'FAILED', httpStatus: null, detail: networkFailure(error).slice(0, 300) };
    }
    const { status: httpStatus, etag, lastModified } = document;
    if (httpStatus === NOT_MODIFIED) return { outcome: 'UNCHANGED', httpStatus, detail: null };
    if (isRefusal(httpStatus)) return { outcome: 'REFUSED', httpStatus, detail: null };
    if (httpStatus !== 200) return { outcome: 'FAILED', httpStatus, detail: null };
    const failed = (detail: string): Found => ({ outcome: 'FAILED', httpStatus, detail });
    try {
      const verdict = await this.inspector.examine({ originalname: file.title, buffer: document.bytes }, 'taxpayerRegistry');
      // A page that says «under maintenance» with a 200 ends here.
      if ('refused' in verdict) return failed('taxpayer_registry.refusal.not_an_archive');
      const received = await this.receive(country, file, verdict.file);
      return { outcome: received ? 'RECEIVED' : 'UNCHANGED', httpStatus, detail: null, etag, lastModified, ...(received ? { receivedVersionId: received } : {}) };
    } catch (error) {
      if (error instanceof TaxpayerRegistryFormatError) return failed(`taxpayer_registry.refusal.${error.reason}`);
      if (isLocalizedError(error)) return failed(error.messageKey);
      throw error;
    }
  }

  /**
   * The version a downloaded file becomes; null when it says nothing newer than what is in force or
   * waiting. The file that stands in for the preferred one has to be of a later day: of the same day
   * it says the same with less.
   */
  private async receive(country: string, file: RegistryPublication, downloaded: Parameters<RegistryLoadingService['receive']>[1]): Promise<number | null> {
    const { writtenOn } = await describeRegistryFile(downloaded.buffer, this.requireRegistry(country));
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const [newest] = await this.versions.find({
      where: [{ countryCode: country, status: 'ACTIVE' }, { countryCode: country, status: 'QUARANTINED' }],
      order: { publishedOn: 'DESC', id: 'DESC' },
      take: 1,
    });
    if (newest && writtenOn && (writtenOn < newest.publishedOn || (writtenOn === newest.publishedOn && file.code !== newest.sourceCode))) return null;
    try {
      return await this.loading.receive(country, downloaded, undefined, null);
    } catch (error) {
      if (isLocalizedError(error) && error.messageKey === 'taxpayer_registry.file_already_received') return null;
      throw error;
    }
  }

  private async record(country: string, registry: MarketTaxpayerRegistry, file: RegistryPublication, known: TaxpayerRegistrySource | null, found: Found): Promise<void> {
    const failed = found.outcome === 'REFUSED' || found.outcome === 'FAILED';
    const failures = failed ? (known?.failures ?? 0) + 1 : 0;
    await this.sources.upsert({ countryCode: country, sourceCode: file.code, ...found, failures, checkedAt: new Date(), updatedAt: new Date() }, ['countryCode', 'sourceCode']);
    this.logger.log({ event: 'taxpayer_registry_collected', country, source: file.code, outcome: found.outcome, status: found.httpStatus, detail: found.detail, version: found.receivedVersionId ?? null });
    const news = found.outcome === 'REFUSED' ? known?.outcome !== 'REFUSED' : failed && failures === FAILURES_WORTH_TELLING;
    if (news) {
      this.events.emit(REGISTRY_NEEDS_ATTENTION, { countryCode: country, authority: registry.authority, matter: 'not_collected', versionId: null, actorUserId: null, source: file.title } satisfies RegistryNeedsAttentionEvent);
    }
  }

  private requireRegistry(country: string): MarketTaxpayerRegistry {
    const registry = TAXPAYER_REGISTRIES.get(country);
    if (!registry) throw new NotFoundError('taxpayer_registry.no_registry_for_country', { country });
    return registry;
  }
}

function isDue(known: TaxpayerRegistrySource | null): boolean {
  if (!known?.checkedAt) return true;
  const waited = Date.now() - known.checkedAt.getTime();
  return waited >= (known.outcome === 'FAILED' ? AFTER_FAILURE_MS : EVERY_MS);
}
