import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { TaxpayerSubjectRegistry, TaxpayerSubjectSource } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { COUNTERPARTS_CHANGED, CounterpartChange, CounterpartsChangedEvent } from '../contracts/taxpayer-registry/taxpayer-registry.events';
import type { TaxpayerStatus } from '../markets';
import { forEachTenant } from '../shared/tenancy/tenant-job';
import { TaxpayerCheck } from './entities/taxpayer-check.entity';
import type { TaxpayerRegistryVersion } from './entities/taxpayer-registry-version.entity';

interface StateChange {
  readonly from: TaxpayerStatus;
  /** Null: the registry no longer lists it. */
  readonly to: TaxpayerStatus | null;
}

/** Numbers asked of a company at once. */
const NUMBERS_PER_QUESTION = 5_000;
/** Companies worked on at once: each holds a connection, and the pool has requests to serve. */
const COMPANIES_AT_ONCE = 3;

/**
 * Tells each company which of its own customers and suppliers changed state when a
 * version took force, and keeps it as evidence (`taxpayer_checks`).
 *
 * A record is told about once per version, whatever the retries: the row is the proof it was, and
 * the notice goes out only for the rows this run wrote.
 */
@Injectable()
export class CounterpartWatchService {
  private readonly logger = new Logger(CounterpartWatchService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly subjects: TaxpayerSubjectRegistry,
    private readonly events: EventEmitter2,
  ) {}

  async tellCompanies(version: TaxpayerRegistryVersion, authority: string): Promise<void> {
    const changes = await this.changesOf(version);
    if (changes.size === 0) return;
    let failed = 0;
    await forEachTenant(
      this.dataSource,
      async (organizationId) => {
        for (const source of this.subjects.all()) await this.tellCompany(organizationId, source, version, authority, changes);
      },
      undefined,
      (organizationId, error) => {
        failed++;
        this.logger.error({ event: 'taxpayer_changes_not_told', organizationId, version: version.id, error: (error as Error).message });
      },
      undefined,
      { concurrency: COMPANIES_AT_ONCE },
    );
    // The job is repeated: whoever was already told is not told again.
    if (failed > 0) throw new Error(`${failed} companies could not be told about version ${version.id}.`);
  }

  /** What each number said before this version, and what it says now. */
  private async changesOf(version: TaxpayerRegistryVersion): Promise<Map<string, StateChange>> {
    const rows: Array<{ tax_id: string; was: TaxpayerStatus; is_now: TaxpayerStatus | null }> = await this.dataSource.query(
      `SELECT h.tax_id, h.status AS was, e.status AS is_now
         FROM taxpayer_registry_history h
         LEFT JOIN taxpayer_registry_entries e ON e.country_code = h.country_code AND e.tax_id = h.tax_id
        WHERE h.country_code = $1 AND h.to_version_id = $2 AND h.status IS DISTINCT FROM e.status`,
      [version.countryCode, version.id],
    );
    return new Map(rows.map((row) => [row.tax_id, { from: row.was, to: row.is_now }]));
  }

  private async tellCompany(
    organizationId: string,
    source: TaxpayerSubjectSource,
    version: TaxpayerRegistryVersion,
    authority: string,
    changes: ReadonlyMap<string, StateChange>,
  ): Promise<void> {
    const numbers = [...changes.keys()];
    const told: CounterpartChange[] = [];
    for (let at = 0; at < numbers.length; at += NUMBERS_PER_QUESTION) {
      const records = await source.withTaxIds(organizationId, version.countryCode, numbers.slice(at, at + NUMBERS_PER_QUESTION));
      if (records.length === 0) continue;
      const byId = new Map(records.map((record) => [record.subjectId, record]));
      const written = await this.dataSource.manager
        .createQueryBuilder()
        .insert()
        .into(TaxpayerCheck)
        .values(
          records.map((record) => {
            const change = changes.get(record.taxId) as StateChange;
            return {
              organizationId,
              subjectType: source.type,
              subjectId: record.subjectId,
              occasion: 'REGISTRY_CHANGED' as const,
              countryCode: version.countryCode,
              taxId: record.taxId,
              outcome: change.to === null ? ('NOT_LISTED' as const) : ('REGISTERED' as const),
              status: change.to,
              previousStatus: change.from,
              versionId: version.id,
            };
          }),
        )
        .orIgnore()
        .returning(['subjectId'])
        .execute();
      for (const { subject_id: subjectId } of written.raw as Array<{ subject_id: string }>) {
        const record = byId.get(subjectId);
        const change = record && changes.get(record.taxId);
        if (record && change) told.push({ subjectType: source.type, subjectId, name: record.name, from: change.from, to: change.to });
      }
    }
    if (told.length === 0) return;
    this.events.emit(COUNTERPARTS_CHANGED, {
      organizationId,
      countryCode: version.countryCode,
      subjectType: source.type,
      permission: source.permission,
      link: told.length === 1 ? source.link(told[0].subjectId) : source.listLink,
      authority,
      publishedOn: version.publishedOn,
      changes: told,
    } satisfies CounterpartsChangedEvent);
  }
}
