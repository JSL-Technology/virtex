import { Injectable } from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';
import {
  NUMBER_SERIES_PREFIX,
  NumberSeriesType,
  NumberSeriesView,
  formatSeriesNumber,
  isValidSeriesPattern,
} from '@virtex/shared/types';
import { BadRequestError, InternalServerError, NotFoundError } from '../../i18n/localized.exception';
import { OrganizationClock } from '../../contracts/organization-clock/organization-clock.contract';
import { NumberSeries } from './entities/number-series.entity';
import { NumberSeriesCounter } from './entities/number-series-counter.entity';
import { NUMBER_SERIES_DEFAULTS, UNSCOPED, defaultPrefix } from './number-series.registry';
import { DocumentNumbering, NumberingOptions } from '../../contracts/document-numbering/document-numbering.contract';
import { InjectTenantRepository } from '../tenancy/tenant-unit-of-work';

/** Kept as the service's own name for the options the contract defines. */
export type AllocateOptions = NumberingOptions;

export interface SeriesChange {
  prefix?: string;
  pattern?: string;
  nextNumber?: number;
}

/**
 * The one numbering service of the platform (ARQ-04).
 *
 * There were two: `document_sequences`, configurable and used only by invoices and quotes, and
 * `allocateDocumentNumber`, which every other module used, which wrote by raw SQL into the general
 * ledger's `journal_entry_sequences` under twelve magic scope uuids with prefixes fixed in code.
 * Settings showed — and let a company edit — a vendor-bill and a journal-entry series that numbered
 * nothing. Now every document is numbered here, every series is in Settings, and what is edited
 * there is what numbers the next document.
 */
@Injectable()
export class NumberSeriesService implements DocumentNumbering {
  constructor(
    @InjectTenantRepository(NumberSeries) private readonly series: Repository<NumberSeries>,
    /** The company's today: the year a document is numbered in when its owner does not say. */
    private readonly clock: OrganizationClock,
  ) {}

  /**
   * The next number of a series, in the caller's transaction: a document that rolls back gives its
   * number back, so the series has no gaps.
   *
   * Atomic under any interleaving: the counter is one `INSERT … ON CONFLICT … RETURNING`, whose row
   * lock serialises two documents of the same series for the microseconds the statement takes.
   */
  async allocate(
    manager: EntityManager,
    organizationId: string,
    type: NumberSeriesType,
    options: AllocateOptions = {},
  ): Promise<string> {
    const series = await this.seriesFor(manager, organizationId, type, options.scope);
    const year = options.year ?? Number((await this.clock.today(manager, organizationId)).slice(0, 4));
    const period = series.reset === 'YEARLY' ? year : 0;
    const [row] = await manager.query<{ last_number: string }[]>(
      `INSERT INTO "number_series_counters" ("series_id", "period", "organization_id", "last_number")
       VALUES ($1, $2, $3, 1)
       ON CONFLICT ("series_id", "period") DO UPDATE
         SET "last_number" = "number_series_counters"."last_number" + 1
       RETURNING "last_number"`,
      [series.id, period, organizationId],
    );
    return formatSeriesNumber(series.pattern, { prefix: series.prefix, year, number: Number(row.last_number) });
  }

  /**
   * A new company's series, in its books language. Idempotent: an existing series is left as the
   * company configured it. Scoped series (one per journal) start when their journal is first used.
   */
  async provision(manager: EntityManager, organizationId: string, language: string | null): Promise<void> {
    for (const [type, defaults] of Object.entries(NUMBER_SERIES_DEFAULTS) as [NumberSeriesType, (typeof NUMBER_SERIES_DEFAULTS)[NumberSeriesType]][]) {
      if (defaults.scoped) continue;
      await manager.query(
        `INSERT INTO "number_series" ("organization_id", "document_type", "scope_id", "prefix", "pattern", "reset_policy")
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT ("organization_id", "document_type", "scope_id") DO NOTHING`,
        [organizationId, type, UNSCOPED, defaultPrefix(type, language), defaults.pattern, defaults.reset],
      );
    }
  }

  /** The company has the (unscoped) series of this type. */
  async exists(manager: EntityManager, organizationId: string, type: NumberSeriesType): Promise<boolean> {
    const [row] = await manager.query<{ found: boolean }[]>(
      `SELECT EXISTS (SELECT 1 FROM "number_series"
         WHERE "organization_id" = $1 AND "document_type" = $2 AND "scope_id" = $3) AS "found"`,
      [organizationId, type, UNSCOPED],
    );
    return row?.found === true;
  }

  /** Every series of the company, each with the number it will issue next. */
  async list(organizationId: string): Promise<NumberSeriesView[]> {
    const manager = this.series.manager;
    const rows = await this.series.find({ where: { organizationId }, order: { type: 'ASC', scopeLabel: 'ASC' } });
    const year = Number((await this.clock.today(manager, organizationId)).slice(0, 4));
    const views: NumberSeriesView[] = [];
    for (const row of rows) views.push(await this.view(manager, row, year));
    // The order of the catalogue — sales, then purchasing, inventory and assets — not alphabetical.
    const order = Object.keys(NUMBER_SERIES_DEFAULTS);
    return views.sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || (a.scopeLabel ?? '').localeCompare(b.scopeLabel ?? ''));
  }

  /**
   * Change a series' prefix or format, or move its next number forward.
   *
   * Never backward: a number below the next one may already be on a document, and issuing it again
   * would give two documents the same number. Forward is legitimate (continuing a numbering started
   * in another system) and leaves a declared gap rather than a duplicate. A yearly series must keep
   * the year in its format, or the second year would repeat the first year's numbers.
   *
   * Two changes of a series take turns; a document never waits on one. The series is locked as an
   * UPDATE of its columns locks it (FOR NO KEY UPDATE), which leaves alone the FOR KEY SHARE a
   * document's counter takes on it through its key. The counter is then opened or found, and locked:
   * locks taken in the order a document takes them, so neither can wait on the other (F-18).
   */
  async update(organizationId: string, id: string, change: SeriesChange): Promise<NumberSeriesView> {
    return this.series.manager.transaction(async (manager) => {
      const series = await manager.findOne(NumberSeries, {
        where: { id, organizationId },
        lock: { mode: 'for_no_key_update' },
      });
      if (!series) throw new NotFoundError('shared.number_series_not_found');

      if (change.prefix !== undefined) {
        const prefix = change.prefix.trim();
        if (!NUMBER_SERIES_PREFIX.pattern.test(prefix)) throw new BadRequestError('shared.document_sequence_prefix_format');
        series.prefix = prefix;
      }
      if (change.pattern !== undefined) {
        const pattern = change.pattern.trim();
        if (!isValidSeriesPattern(pattern, series.reset)) {
          // The tokens go in as parameters so the reader sees them as they are to be typed.
          throw new BadRequestError('shared.number_series_pattern_invalid', { number: '{number}', digits: '{number:N}', year: '{year}' });
        }
        series.pattern = pattern;
      }
      // Through the repository, not raw SQL: the financial audit records who changed a series.
      const saved = await manager.save(series);

      const year = Number((await this.clock.today(manager, organizationId)).slice(0, 4));
      if (change.nextNumber !== undefined) {
        const next = Number(change.nextNumber);
        if (!Number.isInteger(next) || next < 1) throw new BadRequestError('shared.document_sequence_next_number_positive');
        const period = await this.currentPeriod(manager, saved, year);
        // A document may be opening this period's counter right now: the insert waits for it and then
        // does nothing. Reading first and inserting when none was seen inserted behind it.
        await manager
          .createQueryBuilder()
          .insert()
          .into(NumberSeriesCounter)
          .values({ seriesId: saved.id, period, organizationId, lastNumber: '0' })
          .orIgnore()
          .execute();
        const counter = await manager.findOneOrFail(NumberSeriesCounter, {
          where: { seriesId: saved.id, period },
          lock: { mode: 'pessimistic_write' },
        });
        const current = Number(counter.lastNumber) + 1;
        if (next < current) throw new BadRequestError('shared.document_sequence_cannot_go_back', { current });
        counter.lastNumber = String(next - 1);
        await manager.save(counter);
      }
      return this.view(manager, saved, year);
    });
  }

  private async seriesFor(
    manager: EntityManager,
    organizationId: string,
    type: NumberSeriesType,
    scope: AllocateOptions['scope'],
  ): Promise<Pick<NumberSeries, 'id' | 'prefix' | 'pattern' | 'reset'>> {
    const defaults = NUMBER_SERIES_DEFAULTS[type];
    if (defaults.scoped && !scope) throw new InternalServerError('shared.no_active_document_sequence_found_type', { type });
    const scopeId = defaults.scoped ? scope!.id : UNSCOPED;
    const find = () =>
      manager.query<{ id: string; prefix: string; pattern: string; reset: NumberSeries['reset'] }[]>(
        `SELECT "id", "prefix", "pattern", "reset_policy" AS "reset" FROM "number_series"
          WHERE "organization_id" = $1 AND "document_type" = $2 AND "scope_id" = $3`,
        [organizationId, type, scopeId],
      );
    const [found] = await find();
    if (found) return found;

    // A series whose default prefix depends on the books language (the sales documents) exists
    // from provisioning on: guessing its prefix here would number an English company in Spanish.
    const { es, en, pt } = defaults.prefix;
    if (!defaults.scoped && !(es === en && en === pt)) {
      throw new InternalServerError('shared.no_active_document_sequence_found_type', { type });
    }
    // Any other starts the first time it is used — a journal created today, a document type added
    // after the company was. Two first documents at once: the loser's insert does nothing.
    await manager.query(
      `INSERT INTO "number_series" ("organization_id", "document_type", "scope_id", "scope_label", "prefix", "pattern", "reset_policy")
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT ("organization_id", "document_type", "scope_id") DO NOTHING`,
      [organizationId, type, scopeId, scope?.label ?? null, scope?.label ?? es, defaults.pattern, defaults.reset],
    );
    const [created] = await find();
    return created;
  }

  /** The period the next number is counted in: the latest one used, or this year. */
  private async currentPeriod(manager: EntityManager, series: NumberSeries, year: number): Promise<number> {
    if (series.reset === 'NEVER') return 0;
    const [row] = await manager.query<{ period: number | null }[]>(
      `SELECT MAX("period") AS "period" FROM "number_series_counters" WHERE "series_id" = $1`,
      [series.id],
    );
    return Math.max(row?.period ?? 0, year);
  }

  private async view(manager: EntityManager, series: NumberSeries, year: number): Promise<NumberSeriesView> {
    const period = await this.currentPeriod(manager, series, year);
    const [counter] = await manager.query<{ last_number: string }[]>(
      `SELECT "last_number" FROM "number_series_counters" WHERE "series_id" = $1 AND "period" = $2`,
      [series.id, period],
    );
    const nextNumber = Number(counter?.last_number ?? 0) + 1;
    return {
      id: series.id,
      type: series.type,
      scopeLabel: series.scopeLabel,
      prefix: series.prefix,
      pattern: series.pattern,
      reset: series.reset,
      period,
      nextNumber,
      nextFormatted: formatSeriesNumber(series.pattern, { prefix: series.prefix, year: period || year, number: nextNumber }),
    };
  }
}
