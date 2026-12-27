import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { daysBetween } from '../common/dates';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { AccessAuditPort, ChangeAuditPort } from '../contracts/audit/access-audit.contract';
import { REGISTRY_NEEDS_ATTENTION, RegistryNeedsAttentionEvent } from '../contracts/taxpayer-registry/taxpayer-registry.events';
import { NotFoundError } from '../i18n/localized.exception';
import { type MarketTaxpayerRegistry, type RegisteredTaxpayerKind, TAXPAYER_REGISTRIES, type TaxpayerStatus, canonicalizeTaxId, taxpayerRegistryOf } from '../markets';
import { countryToday } from '../shared/fiscal-clock';
import { NameCorrectionStatus, TaxpayerRegistryCorrection } from './entities/taxpayer-registry-correction.entity';
import { TaxpayerRegistryEntry } from './entities/taxpayer-registry-entry.entity';
import { TaxpayerRegistryHistory } from './entities/taxpayer-registry-history.entity';
import { TaxpayerRegistrySettings } from './entities/taxpayer-registry-settings.entity';
import { TaxpayerRegistrySource } from './entities/taxpayer-registry-source.entity';
import { TaxpayerRegistryVersion } from './entities/taxpayer-registry-version.entity';
import { ListedNumbersService } from './listed-numbers.service';
import { RegistrySettingsChange, RegistryStore } from './registry-store';

/** A version as an operator sees it: with the names of who sent and reviewed it, never where the file is. */
export type RegistryVersionView = Omit<TaxpayerRegistryVersion, 'objectKey' | 'settings' | 'comparedWith' | 'restores'> & {
  uploadedByName: string | null;
  reviewedByName: string | null;
  /** The file is still kept, so the version can be read again. */
  fileKept: boolean;
};

/** What the registry says, or used to say, of a number: everything it published, for whoever runs it. */
export interface RegistryEntryView {
  taxId: string;
  kind: RegisteredTaxpayerKind;
  legalName: string;
  /** The name as the authority published it, when what is shown is a correction of it. */
  sourceName: string | null;
  status: TaxpayerStatus;
  regimeKey: string | null;
  activity: string | null;
  startedOn: string | null;
}

export interface RegisteredTaxpayerRecord {
  entry: RegistryEntryView | null;
  /** What it said before, the latest first: until which publication, and whether that one dropped the number. */
  history: Array<RegistryEntryView & { until: string; removed: boolean }>;
}

/** One file the authority publishes the registry in, and how the last look at it ended. */
export interface RegistrySourceView extends Pick<TaxpayerRegistrySource, 'enabled' | 'outcome' | 'httpStatus' | 'detail' | 'failures' | 'checkedAt' | 'receivedVersionId'> {
  code: string;
  title: string;
  url: string;
}

export interface RegistryView {
  countryCode: string;
  authority: string;
  publication: string;
  publishedAt: string;
  /** The files it is collected from, the preferred one first. */
  sources: RegistrySourceView[];
  settings: TaxpayerRegistrySettings;
  inForce: RegistryVersionView | null;
  /** Days since the authority wrote the version in force. */
  ageDays: number | null;
  freshness: 'none' | 'current' | 'late' | 'stale';
  /** Being read right now. */
  moving: RegistryVersionView | null;
  /** Held for a second person. */
  waiting: RegistryVersionView[];
  openCorrections: number;
}

/** The settings of a country nobody has touched: what its first load will write. */
const UNTOUCHED: Omit<TaxpayerRegistrySettings, 'countryCode'> = {
  mode: 'OBSERVE',
  stopSuspendedIssuer: true,
  showIndividualNames: false,
  maxRemovedBp: 10,
  maxStatusChangedBp: 100,
  maxNameChangedBp: 100,
  maxAddedBp: 200,
  warnAfterDays: 3,
  alertAfterDays: 8,
  individualHistoryDays: 400,
  sourceFileDays: 400,
  updatedBy: null,
  updatedAt: new Date(0),
};

/**
 * The registry as the platform's operators see and run it. Every table here is the market's, not a
 * company's: `tenant-scope-guard-allow` on each read says so.
 */
@Injectable()
export class RegistryOperationsService {
  constructor(
    @InjectRepository(TaxpayerRegistrySettings) private readonly settings: Repository<TaxpayerRegistrySettings>,
    @InjectRepository(TaxpayerRegistryVersion) private readonly versions: Repository<TaxpayerRegistryVersion>,
    @InjectRepository(TaxpayerRegistrySource) private readonly sources: Repository<TaxpayerRegistrySource>,
    @InjectRepository(TaxpayerRegistryEntry) private readonly entries: Repository<TaxpayerRegistryEntry>,
    @InjectRepository(TaxpayerRegistryHistory) private readonly past: Repository<TaxpayerRegistryHistory>,
    @InjectRepository(TaxpayerRegistryCorrection) private readonly corrections: Repository<TaxpayerRegistryCorrection>,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly store: RegistryStore,
    private readonly listed: ListedNumbersService,
    private readonly auditTrail: ChangeAuditPort,
    private readonly accessTrail: AccessAuditPort,
    private readonly events: EventEmitter2,
  ) {}

  all(): Promise<RegistryView[]> {
    return Promise.all([...TAXPAYER_REGISTRIES].map(([country, registry]) => this.viewOf(country, registry)));
  }

  one(countryCode: string): Promise<RegistryView> {
    const { country, registry } = this.requireRegistry(countryCode);
    return this.viewOf(country, registry);
  }

  async versionsOf(countryCode: string, page?: number, pageSize?: number): Promise<Page<RegistryVersionView>> {
    const { country } = this.requireRegistry(countryCode);
    const paging = resolvePaging(page, pageSize, 20);
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const [rows, total] = await this.versions.findAndCount({ where: { countryCode: country }, order: { id: 'DESC' }, skip: paging.skip, take: paging.take });
    return toPage(await this.named(rows), total, paging);
  }

  async version(countryCode: string, id: number): Promise<RegistryVersionView> {
    const { country } = this.requireRegistry(countryCode);
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const row = await this.versions.findOneBy({ id, countryCode: country });
    if (!row) throw new NotFoundError('taxpayer_registry.not_found');
    return (await this.named([row]))[0];
  }

  async configure(countryCode: string, change: RegistrySettingsChange, actorUserId: string): Promise<RegistryView> {
    const { country } = this.requireRegistry(countryCode);
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const before = await this.settings.findOneBy({ countryCode: country });
    await this.dataSource.transaction(async (manager) => {
      await this.store.configure(manager, country, actorUserId, change);
      await this.auditTrail.recordChangesWithin(manager, [
        { userId: actorUserId, organizationId: null, entity: 'taxpayer_registry_settings', entityId: country, action: before ? 'UPDATE' : 'CREATE', before, after: change },
      ]);
    });
    await this.listed.refresh();
    return this.one(country);
  }

  /** One taxpayer with everything it used to be. Reading a person's leaves a trace. */
  async taxpayer(countryCode: string, taxId: string, actorUserId: string): Promise<RegisteredTaxpayerRecord> {
    const { country, registry } = this.requireRegistry(countryCode);
    const number = canonicalizeTaxId(country, taxId);
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const entry = await this.entries.findOne({ where: { countryCode: country, taxId: number }, relations: { activity: true } });
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const history = await this.past.find({ where: { countryCode: country, taxId: number }, order: { toVersionId: 'DESC' }, relations: { activity: true, toVersion: true }, take: 50 });
    if (!entry && history.length === 0) throw new NotFoundError('taxpayer_registry.not_listed');
    if ((entry ?? history[0]).kind === 'INDIVIDUAL') {
      await this.accessTrail.recordAccess({ userId: actorUserId, organizationId: null, entity: 'taxpayer_registry_entries', action: 'READ', via: 'registry-operations', identifiers: { country, taxId: number } });
    }
    return {
      entry: entry && entryView(entry, registry),
      history: history.map((past) => ({ ...entryView(past, registry), until: past.toVersion?.publishedOn ?? '', removed: past.removed })),
    };
  }

  /** The names whose letters were lost on the way, for a person to put right. */
  async doubtful(countryCode: string, page?: number, pageSize?: number): Promise<Page<TaxpayerRegistryEntry>> {
    const { country } = this.requireRegistry(countryCode);
    const paging = resolvePaging(page, pageSize, 20);
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const [rows, total] = await this.entries.findAndCount({
      where: { countryCode: country, nameInDoubt: true },
      order: { taxId: 'ASC' },
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  async correctionsOf(countryCode: string, status: NameCorrectionStatus | undefined, page?: number, pageSize?: number): Promise<Page<TaxpayerRegistryCorrection & { proposedByName: string | null }>> {
    const { country } = this.requireRegistry(countryCode);
    const paging = resolvePaging(page, pageSize, 20);
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const [rows, total] = await this.corrections.findAndCount({
      where: { countryCode: country, ...(status ? { status } : {}) },
      order: { proposedAt: 'DESC' },
      skip: paging.skip,
      take: paging.take,
    });
    const names = await this.namesOf(rows.map((row) => row.proposedBy));
    return toPage(rows.map((row) => ({ ...row, proposedByName: names.get(row.proposedBy) ?? null })), total, paging);
  }

  async proposeName(countryCode: string, taxId: string, name: string, reason: string, actorUserId: string): Promise<{ id: string }> {
    const { country, registry } = this.requireRegistry(countryCode);
    const id = await this.dataSource.transaction(async (manager) => {
      const proposed = await this.store.proposeName(manager, country, canonicalizeTaxId(country, taxId), name, reason, actorUserId);
      await this.auditTrail.recordChangesWithin(manager, [
        { userId: actorUserId, organizationId: null, entity: 'taxpayer_registry_corrections', entityId: proposed, action: 'CREATE', before: null, after: { taxId, name, reason } },
      ]);
      return proposed;
    });
    this.events.emit(REGISTRY_NEEDS_ATTENTION, { countryCode: country, authority: registry.authority, matter: 'correction', versionId: null, actorUserId } satisfies RegistryNeedsAttentionEvent);
    return { id };
  }

  async decideName(countryCode: string, correctionId: string, decision: 'APPROVED' | 'DECLINED' | 'WITHDRAWN', actorUserId: string): Promise<void> {
    const { country } = this.requireRegistry(countryCode);
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    if (!(await this.corrections.existsBy({ id: correctionId, countryCode: country }))) throw new NotFoundError('taxpayer_registry.not_found');
    await this.dataSource.transaction(async (manager) => {
      await this.store.decideName(manager, correctionId, decision, actorUserId);
      await this.auditTrail.recordChangesWithin(manager, [
        { userId: actorUserId, organizationId: null, entity: 'taxpayer_registry_corrections', entityId: correctionId, action: 'UPDATE', before: null, after: { decision } },
      ]);
    });
  }

  private async viewOf(country: string, registry: MarketTaxpayerRegistry): Promise<RegistryView> {
    // tenant-scope-guard-allow: the registry's tables are global, the market's and not a company's.
    const [settings, rows, openCorrections, looks] = await Promise.all([
      this.settings.findOneBy({ countryCode: country }),
      this.versions.find({
        where: { countryCode: country, status: In(['ACTIVE', 'RECEIVED', 'READING', 'RELEASED', 'QUARANTINED']) },
        order: { id: 'DESC' },
      }),
      this.corrections.countBy({ countryCode: country, status: 'PROPOSED' }),
      this.sources.findBy({ countryCode: country }),
    ]);
    const known = settings ?? { countryCode: country, ...UNTOUCHED };
    const versions = await this.named(rows);
    const inForce = versions.find((version) => version.status === 'ACTIVE') ?? null;
    const ageDays = inForce ? Math.max(0, daysBetween(inForce.publishedOn, countryToday(country))) : null;
    return {
      countryCode: country,
      authority: registry.authority,
      publication: registry.publication,
      publishedAt: registry.publishedAt,
      sources: registry.files.map(({ code, title, url }) => {
        const look = looks.find((row) => row.sourceCode === code);
        return {
          code, title, url,
          enabled: look?.enabled ?? true,
          outcome: look?.outcome ?? null,
          httpStatus: look?.httpStatus ?? null,
          detail: look?.detail ?? null,
          failures: look?.failures ?? 0,
          checkedAt: look?.checkedAt ?? null,
          receivedVersionId: look?.receivedVersionId ?? null,
        };
      }),
      settings: known,
      inForce,
      ageDays,
      freshness: freshnessOf(ageDays, known),
      moving: versions.find((version) => ['RECEIVED', 'READING', 'RELEASED'].includes(version.status)) ?? null,
      waiting: versions.filter((version) => version.status === 'QUARANTINED'),
      openCorrections,
    };
  }

  private async named(rows: TaxpayerRegistryVersion[]): Promise<RegistryVersionView[]> {
    const names = await this.namesOf(rows.flatMap((row) => [row.uploadedBy, row.reviewedBy]));
    return rows.map(({ objectKey, ...row }) => ({
      ...row,
      fileKept: objectKey !== null,
      uploadedByName: row.uploadedBy ? names.get(row.uploadedBy) ?? null : null,
      reviewedByName: row.reviewedBy ? names.get(row.reviewedBy) ?? null : null,
    }));
  }

  private async namesOf(userIds: ReadonlyArray<string | null>): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter((id): id is string => id !== null))];
    if (ids.length === 0) return new Map();
    const people: Array<{ id: string; name: string }> = await this.dataSource.query(
      `SELECT id, btrim(concat_ws(' ', "firstName", "lastName")) AS name FROM users WHERE id = ANY ($1::uuid[])`,
      [ids],
    );
    return new Map(people.map((person) => [person.id, person.name]));
  }

  private requireRegistry(countryCode: string): { country: string; registry: MarketTaxpayerRegistry } {
    const country = countryCode.toUpperCase();
    const registry = taxpayerRegistryOf(country);
    if (!registry) throw new NotFoundError('taxpayer_registry.no_registry_for_country', { country });
    return { country, registry };
  }
}

function entryView(row: TaxpayerRegistryEntry | TaxpayerRegistryHistory, registry: MarketTaxpayerRegistry): RegistryEntryView {
  const { taxId, kind, legalName, sourceName, status, regime, activity, startedOn } = row;
  return { taxId, kind, legalName, sourceName, status, regimeKey: registry.regimes[regime] ?? null, activity: activity?.name ?? null, startedOn };
}

export function freshnessOf(ageDays: number | null, settings: Pick<TaxpayerRegistrySettings, 'warnAfterDays' | 'alertAfterDays'>): RegistryView['freshness'] {
  if (ageDays === null) return 'none';
  if (ageDays > settings.alertAfterDays) return 'stale';
  return ageDays > settings.warnAfterDays ? 'late' : 'current';
}
