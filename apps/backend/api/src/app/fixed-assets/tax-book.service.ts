import { Injectable } from '@nestjs/common';
import { EntityManager, In, IsNull } from 'typeorm';
import type { LocalizedName } from '@virtex/shared/types';
import { FixedAsset, DepreciationMethod } from './entities/fixed-asset.entity';
import { FixedAssetBook, FixedAssetBookKind } from './entities/fixed-asset-book.entity';
import { FixedAssetBookCharge } from './entities/fixed-asset-book-charge.entity';
import {
  chargesDue,
  disposalMonthCharge,
  remainingSchedule,
  type DepreciableAsset,
  type ScheduledCharge,
} from './depreciation-schedule';
import { changedFixedTerms, termsOf, type FIXED_TAX_TERMS, type TaxBookTerms } from './tax-book-terms';
import { assertDecliningOpeningAtYearEnd, FiscalYearCalendar, yearOpenings } from './fiscal-year-calendar';
import { KEPT_SHARE_SQL } from './kept-share';
import { I18nService } from '../i18n/i18n.service';
import { roundAmount, toCents } from '../common/money';
import { endOfMonthIso, previousDay, startOfMonthIso, toIsoDate, type IsoDate } from '../common/dates';
import { Page, Paging, toPage } from '../common/pagination';
import { BadRequestError, ConflictError } from '../i18n/localized.exception';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** What one asset's tax book is due, before it is recorded. */
export interface PlannedBookCharges {
  book: FixedAssetBook;
  asset: Pick<FixedAsset, 'id' | 'number' | 'name'>;
  charges: ScheduledCharge[];
  amount: number;
}

/**
 * What a tax book loses with a part of its asset leaving (FINB-16): its share of the basis, the
 * residual, what was deducted and the opening, and the part's own month through the day it leaves.
 * `accumulated` includes `charged`: the part's month is deducted, and leaves with it.
 */
export interface TaxBookPart {
  basis: number;
  residual: number;
  accumulated: number;
  opening: number;
  charged: number;
}

/** An asset's tax book as the register shows it. */
export interface TaxBookSummary {
  id: string;
  taxCategoryCode: string | null;
  method: FixedAssetBook['depreciationMethod'];
  annualRate: number;
  convention: FixedAssetBook['depreciationConvention'];
  cost: number;
  openingAccumulated: number;
  openingThrough: string | null;
  accumulatedDepreciation: number;
  taxValue: number;
  depreciatedThrough: string | null;
  closedOn: string | null;
  /** Months charged in it: once there is one, its basis, opening and convention are fixed. */
  chargedMonths: number;
}

/** The book's months charged, and the rest of its schedule. */
export interface TaxBookSchedule {
  book: TaxBookSummary;
  /** The month (1–12) the company's fiscal year starts in: the years a tax return reads it by. */
  fiscalYearStartMonth: number;
  posted: Array<{ periodEnd: string; amount: number; accumulatedAfter: number; bookValueAfter: number; runId: string | null }>;
  projected: ScheduledCharge[];
}

/** One asset in the tax depreciation of a period. */
export interface TaxDepreciationRow {
  assetId: string;
  number: string;
  name: string;
  categoryCode: string | null;
  categoryName: string | null;
  categoryNameTranslations: LocalizedName | null;
  taxCategoryCode: string | null;
  method: FixedAssetBook['depreciationMethod'];
  annualRate: number;
  inServiceDate: string;
  disposalDate: string | null;
  /** The basis the book depreciates. */
  basis: number;
  /** Deducted before the period, and in it. */
  openingAccumulated: number;
  deduction: number;
  /** What parts that left in the period took of what had been deducted (FINB-16): opening + deduction − retired = closing. */
  retired: number;
  closingAccumulated: number;
  /** What is left to deduct at the end of the period, or on the day the asset left. */
  taxValue: number;
  /** The accounting book over the same months, and its carrying amount at the end. */
  accountingDepreciation: number;
  accountingCarrying: number | null;
  /**
   * The carrying amount less the tax value: the temporary difference deferred tax is measured on
   * (IAS 12). Null for an asset that left before the end — it carries neither.
   */
  difference: number | null;
}

export interface TaxDepreciationTotals {
  basis: number;
  openingAccumulated: number;
  deduction: number;
  retired: number;
  closingAccumulated: number;
  taxValue: number;
  accountingDepreciation: number;
  accountingCarrying: number;
  difference: number;
}

/** A period's tax depreciation: the assets, their totals, and the totals by tax category. */
export interface TaxDepreciationReport {
  period: { from: string; to: string };
  totals: TaxDepreciationTotals & { assets: number };
  byTaxCategory: Array<TaxDepreciationTotals & { taxCategoryCode: string | null; method: string; annualRate: number; assets: number }>;
  assets: Page<TaxDepreciationRow>;
}

/**
 * The horizon of a book stated as a rate: a straight line ends when the base is used up and a
 * declining balance runs on what is left for as long as the asset is held, so the book is given
 * the longest life the register allows — a bound, which a declining balance reaches a century on
 * and writes off what is left then.
 */
const RATE_HORIZON_MONTHS = 1200;

/** How the tax book's form names its fixed terms, for a message that lists them. */
const TAX_TERM_LABELS: Record<(typeof FIXED_TAX_TERMS)[number], string> = {
  cost: 'fixed_assets.tax_book.basis',
  openingAccumulated: 'fixed_assets.tax_book.opening_accumulated',
  openingThrough: 'fixed_assets.tax_book.opening_through',
  convention: 'fixed_assets.tax_book.convention',
};

/**
 * An asset's tax book (audit 2026-11-07, FINB-16): what the tax authority lets the company deduct,
 * by its own categories and rates, kept beside the accounting book and charged by the same runs and
 * the same calculation. A memorandum — it posts nothing.
 */
@Injectable()
export class TaxBookService {
  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly i18n: I18nService,
  ) {}

  /** Open the asset's tax book on `terms`. */
  async open(manager: EntityManager, asset: FixedAsset, terms: TaxBookTerms): Promise<FixedAssetBook> {
    await this.assertOpeningAtYearEnd(manager, asset.organizationId, terms);
    const opening = roundAmount(terms.openingAccumulated);
    const openingThrough = opening > 0 && terms.openingThrough ? endOfMonthIso(`${terms.openingThrough}-01`) : null;
    return manager.save(
      manager.create(FixedAssetBook, {
        organizationId: asset.organizationId,
        fixedAssetId: asset.id,
        kind: FixedAssetBookKind.TAX,
        taxCategoryCode: terms.taxCategoryCode,
        depreciationMethod: terms.method,
        annualRate: terms.annualRate,
        depreciationConvention: terms.convention,
        cost: roundAmount(terms.cost),
        residualValue: 0,
        accumulatedDepreciation: opening,
        openingAccumulatedDepreciation: opening,
        openingThrough,
        depreciatedThrough: openingThrough,
        closedOn: null,
      }),
    );
  }

  /**
   * Apply `next` to a book. Before it charged a month, anything may change. After, its tax
   * category, method and rate change from the next month on — a new rate applies to what is left —
   * and its basis, opening and convention, which decided what it charged, are fixed.
   */
  async revise(manager: EntityManager, book: FixedAssetBook, next: TaxBookTerms, assetNumber: string): Promise<FixedAssetBook> {
    if (book.closedOn) throw new ConflictError('fixed_assets.tax_book_closed', { number: assetNumber, date: book.closedOn });
    const charged = await this.chargedMonths(manager, book.id);
    if (charged > 0) {
      const fixed = changedFixedTerms(termsOf(book), next);
      if (fixed.length > 0) {
        throw new ConflictError('fixed_assets.tax_book_terms_fixed', {
          number: assetNumber,
          fields: this.i18n.listOf(fixed.map((field) => TAX_TERM_LABELS[field])),
        });
      }
    } else {
      await this.assertOpeningAtYearEnd(manager, book.organizationId, next);
      const opening = roundAmount(next.openingAccumulated);
      const openingThrough = opening > 0 && next.openingThrough ? endOfMonthIso(`${next.openingThrough}-01`) : null;
      Object.assign(book, {
        depreciationConvention: next.convention,
        cost: roundAmount(next.cost),
        accumulatedDepreciation: opening,
        openingAccumulatedDepreciation: opening,
        openingThrough,
        depreciatedThrough: openingThrough,
      });
    }
    Object.assign(book, { taxCategoryCode: next.taxCategoryCode, depreciationMethod: next.method, annualRate: next.annualRate });
    return manager.save(book);
  }

  /**
   * A later cost added to the asset (FINB-16) added to its tax book's basis, or taken back out when
   * the addition is voided: an event of the register, not an edit of the book's terms — which stay
   * fixed once it has charged —, applied from the next month on, as the accounting book applies it.
   * Verify with a local accountant how the authority treats an improvement (DO: Ley 11-92, art. 287).
   */
  async adjustBasis(manager: EntityManager, book: FixedAssetBook, change: number, assetNumber: string): Promise<FixedAssetBook> {
    if (book.closedOn) throw new ConflictError('fixed_assets.tax_book_closed', { number: assetNumber, date: book.closedOn });
    const cost = roundAmount(book.cost + change);
    if (toCents(cost) < toCents(book.accumulatedDepreciation + book.residualValue)) {
      throw new ConflictError('fixed_assets.tax_basis_below_deducted', { number: assetNumber, deducted: book.accumulatedDepreciation });
    }
    book.cost = cost;
    return manager.save(book);
  }

  /** Remove a book that has charged nothing; one that has is the record of what was deducted. */
  async remove(manager: EntityManager, book: FixedAssetBook, assetNumber: string): Promise<void> {
    const charged = await this.chargedMonths(manager, book.id);
    if (charged > 0) throw new ConflictError('fixed_assets.tax_book_has_charges', { number: assetNumber, months: charged });
    await manager.delete(FixedAssetBook, { id: book.id });
  }

  /** The asset's tax book, or null when it keeps none. */
  bookOf(manager: EntityManager, assetId: string, lock = false): Promise<FixedAssetBook | null> {
    return manager.findOne(FixedAssetBook, {
      where: { fixedAssetId: assetId, kind: FixedAssetBookKind.TAX },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
  }

  /** How many months a book has charged. */
  chargedMonths(manager: EntityManager, bookId: string): Promise<number> {
    return manager.count(FixedAssetBookCharge, { where: { bookId } });
  }

  /** The tax books of `assetIds`, as the register shows them, by asset. */
  async summaries(manager: EntityManager, organizationId: string, assetIds: string[]): Promise<Map<string, TaxBookSummary>> {
    if (assetIds.length === 0) return new Map();
    const books = await manager.find(FixedAssetBook, {
      where: { organizationId, kind: FixedAssetBookKind.TAX, fixedAssetId: In(assetIds) },
    });
    if (books.length === 0) return new Map();
    const counts: Array<{ book_id: string; months: number }> = await manager.query(
      `SELECT "book_id", COUNT(*)::int AS months FROM "fixed_asset_book_charges" WHERE "book_id" = ANY($1::uuid[]) GROUP BY "book_id"`,
      [books.map((book) => book.id)],
    );
    const months = new Map(counts.map((row) => [row.book_id, Number(row.months)]));
    return new Map(books.map((book) => [book.fixedAssetId, summaryOf(book, months.get(book.id) ?? 0)]));
  }

  /** What the open tax books of `assets` are due through `periodEnd`. */
  async plan(manager: EntityManager, organizationId: string, assets: FixedAsset[], periodEnd: IsoDate): Promise<PlannedBookCharges[]> {
    if (assets.length === 0) return [];
    const books = await manager.find(FixedAssetBook, {
      where: { organizationId, kind: FixedAssetBookKind.TAX, closedOn: IsNull(), fixedAssetId: In(assets.map((asset) => asset.id)) },
    });
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    const depreciables = await this.depreciables(manager, organizationId, books, byId);
    const planned: PlannedBookCharges[] = [];
    for (const book of books) {
      const asset = byId.get(book.fixedAssetId);
      const depreciable = depreciables.get(book.id);
      if (!asset || !depreciable) continue;
      const charges = chargesDue(depreciable, periodEnd);
      if (charges.length === 0) continue;
      planned.push({ book, asset, charges, amount: total(charges) });
    }
    return planned;
  }

  /** Record what `planned` charged, under `runId`, and move each book on. */
  async record(manager: EntityManager, runId: string | null, planned: PlannedBookCharges[]): Promise<void> {
    for (const { book, charges } of planned) {
      if (charges.length === 0) continue;
      await manager.insert(
        FixedAssetBookCharge,
        charges.map((charge) => ({
          organizationId: book.organizationId,
          bookId: book.id,
          periodEnd: charge.periodEnd,
          amount: charge.amount,
          accumulatedAfter: charge.accumulatedAfter,
          bookValueAfter: charge.bookValueAfter,
          runId,
        })),
      );
      const last = charges[charges.length - 1];
      book.accumulatedDepreciation = last.accumulatedAfter;
      book.depreciatedThrough = last.periodEnd;
      await manager.update(FixedAssetBook, { id: book.id }, { accumulatedDepreciation: last.accumulatedAfter, depreciatedThrough: last.periodEnd });
    }
  }

  /**
   * The tax book of an asset leaving on `disposalDate`: the months still due before the disposal
   * month, and that month's own charge by the book's convention — planned for the disposal's run
   * to record. Null when it keeps no open book.
   */
  async planClosing(manager: EntityManager, asset: FixedAsset, disposalDate: IsoDate): Promise<PlannedBookCharges | null> {
    const book = await manager.findOne(FixedAssetBook, {
      where: { fixedAssetId: asset.id, kind: FixedAssetBookKind.TAX, closedOn: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    if (!book) return null;
    const lastMonthBefore = previousDay(startOfMonthIso(disposalDate));
    const depreciable = (await this.depreciables(manager, asset.organizationId, [book], new Map([[asset.id, asset]]))).get(book.id);
    if (!depreciable) return null;
    const catchUp = chargesDue(depreciable, lastMonthBefore);
    // The disposal month, projected on from the same state: the months before it charged as the
    // catch-up charges them, in the year they fall in.
    const stub = disposalMonthCharge(depreciable, disposalDate);
    const charges = stub ? [...catchUp, stub] : catchUp;
    return { book, asset, charges, amount: total(charges) };
  }

  /**
   * What the open tax book of `asset` loses with a share `fraction` of it leaving on `date`, its
   * months before charged; null when it keeps none. The part's month is charged by the book's
   * convention through the day it leaves, on its share of the book as it stands.
   */
  async planPart(manager: EntityManager, asset: FixedAsset, fraction: number, date: IsoDate, lock: boolean): Promise<TaxBookPart | null> {
    const book = await manager.findOne(FixedAssetBook, {
      where: { fixedAssetId: asset.id, kind: FixedAssetBookKind.TAX, closedOn: IsNull() },
      // Locked when it is to be moved; a preview only reads it.
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    if (!book) return null;
    const depreciable = (await this.depreciables(manager, asset.organizationId, [book], new Map([[asset.id, asset]]))).get(book.id);
    if (!depreciable) return null;
    if (chargesDue(depreciable, previousDay(startOfMonthIso(date))).length > 0) {
      throw new ConflictError('fixed_assets.event_depreciation_due', { number: asset.number, through: previousDay(startOfMonthIso(date)) });
    }
    const share = (value: number | null | undefined) => roundAmount(Number(value ?? 0) * fraction);
    const part: DepreciableAsset = {
      ...depreciable,
      cost: share(book.cost),
      residualValue: share(book.residualValue),
      accumulatedDepreciation: share(book.accumulatedDepreciation),
      yearOpeningAccumulated: depreciable.yearOpeningAccumulated === null || depreciable.yearOpeningAccumulated === undefined ? null : share(depreciable.yearOpeningAccumulated),
    };
    const charged = disposalMonthCharge(part, date)?.amount ?? 0;
    return {
      basis: share(book.cost),
      residual: share(book.residualValue),
      accumulated: roundAmount(share(book.accumulatedDepreciation) + charged),
      opening: share(book.openingAccumulatedDepreciation),
      charged,
    };
  }

  /** Takes `part` out of the asset's open tax book — or puts it back, for the void of the event that took it. */
  async movePart(manager: EntityManager, assetId: string, part: TaxBookPart, direction: 'out' | 'back'): Promise<void> {
    const book = await this.bookOf(manager, assetId, true);
    if (!book || book.closedOn) return;
    const sign = direction === 'out' ? -1 : 1;
    // The part's month was deducted and left with it: what stays loses only its share of the rest.
    const deducted = roundAmount(part.accumulated - part.charged);
    book.cost = roundAmount(book.cost + sign * part.basis);
    book.residualValue = roundAmount(book.residualValue + sign * part.residual);
    book.accumulatedDepreciation = roundAmount(book.accumulatedDepreciation + sign * deducted);
    book.openingAccumulatedDepreciation = roundAmount(book.openingAccumulatedDepreciation + sign * part.opening);
    await manager.save(book);
  }

  /** Close the book of an asset that left on `disposalDate`: it charges nothing after. */
  async close(manager: EntityManager, book: FixedAssetBook, disposalDate: IsoDate): Promise<void> {
    book.closedOn = disposalDate;
    await manager.update(FixedAssetBook, { id: book.id }, { closedOn: disposalDate });
  }

  /** The book's months charged, and the rest of its schedule; null when the asset keeps none. */
  async schedule(manager: EntityManager, asset: FixedAsset): Promise<TaxBookSchedule | null> {
    const book = await this.bookOf(manager, asset.id);
    if (!book) return null;
    const posted = await manager.find(FixedAssetBookCharge, { where: { bookId: book.id }, order: { periodEnd: 'ASC' } });
    const depreciable = book.closedOn
      ? null
      : (await this.depreciables(manager, asset.organizationId, [book], new Map([[asset.id, asset]]))).get(book.id);
    const projected = depreciable ? remainingSchedule(depreciable) : [];
    const calendar = await FiscalYearCalendar.load(manager, asset.organizationId);
    return {
      book: summaryOf(book, posted.length),
      fiscalYearStartMonth: calendar.startMonthOf(toIsoDate(book.depreciatedThrough ?? asset.inServiceDate)),
      posted: posted.map((row) => ({
        periodEnd: toIsoDate(row.periodEnd),
        amount: row.amount,
        accumulatedAfter: row.accumulatedAfter,
        bookValueAfter: row.bookValueAfter,
        runId: row.runId,
      })),
      projected,
    };
  }

  /**
   * The tax depreciation of the months `from` through `to` (`YYYY-MM`): each asset's basis, what
   * was deducted before and in the period, what is left, and — against the accounting book — the
   * temporary difference. What a tax return's depreciation schedule and the deferred tax read.
   */
  async report(
    organizationId: string,
    from: string,
    to: string,
    paging: Paging,
    taxCategoryCode?: string,
  ): Promise<TaxDepreciationReport> {
    if (to < from) throw new BadRequestError('fixed_assets.report_period_reversed', { from, to });
    const start = `${from}-01`;
    const end = endOfMonthIso(`${to}-01`);
    const category = taxCategoryCode?.trim() ? taxCategoryCode.trim().toUpperCase() : null;

    // Every book of an asset in service by the end that had not left before the start.
    const scope = `
      WITH later AS (
        -- What the asset's events changed after the period's end — not yet part of it then: the
        -- cost an addition brought, a revaluation moved or a part took, the basis an addition added
        -- or a part took —; and by the end, its impairment, the depreciation a revaluation
        -- eliminated or a part took, and what parts were charged for their last days. A part's tax
        -- share: its opening, and what it took of the deductions beyond its own month.
        SELECT e."fixed_asset_id",
               COALESCE(SUM(CASE e."type" WHEN 'ADDITION' THEN e."amount" WHEN 'REVALUATION' THEN e."cost_change"
                                          WHEN 'PARTIAL_DISPOSAL' THEN e."cost_change" ELSE 0 END)
                          FILTER (WHERE e."date" > $3::date), 0) AS cost_added,
               COALESCE(SUM(e."tax_basis_increase") FILTER (WHERE e."type" = 'ADDITION' AND e."date" > $3::date), 0)
                 - COALESCE(SUM(e."tax_basis_removed") FILTER (WHERE e."date" > $3::date), 0) AS basis_added,
               COALESCE(SUM(CASE e."type" WHEN 'IMPAIRMENT' THEN e."amount" WHEN 'IMPAIRMENT_REVERSAL' THEN -e."amount"
                                          WHEN 'REVALUATION' THEN -e."impairment_eliminated" WHEN 'PARTIAL_DISPOSAL' THEN -e."impairment_eliminated" ELSE 0 END)
                          FILTER (WHERE e."date" <= $3::date), 0) AS impairment,
               COALESCE(SUM(e."accumulated_eliminated") FILTER (WHERE e."type" IN ('REVALUATION', 'PARTIAL_DISPOSAL') AND e."date" <= $3::date), 0) AS eliminated,
               COALESCE(SUM(e."depreciation_charged") FILTER (WHERE e."date" <= $3::date), 0) AS charged_on_leaving,
               COALESCE(SUM(e."depreciation_charged") FILTER (WHERE e."date" BETWEEN $2::date AND $3::date), 0) AS charged_on_leaving_during,
               COALESCE(SUM(e."tax_opening_removed"), 0) AS tax_opening_removed,
               COALESCE(SUM(e."tax_accumulated_removed" - e."tax_depreciation_charged") FILTER (WHERE e."date" < $2::date), 0) AS tax_left_before,
               COALESCE(SUM(e."tax_accumulated_removed" - e."tax_depreciation_charged") FILTER (WHERE e."date" BETWEEN $2::date AND $3::date), 0) AS tax_left_during,
               COALESCE(SUM(e."tax_depreciation_charged") FILTER (WHERE e."date" BETWEEN $2::date AND $3::date), 0) AS tax_charged_on_leaving_during
          FROM "fixed_asset_events" e
         WHERE e."organization_id" = $1 AND e."voided_at" IS NULL
         GROUP BY e."fixed_asset_id"
      ),
      book AS (
        -- Its opening as it was before parts took their share: what the months before a part left were deducted from.
        SELECT b."id", b."fixed_asset_id", b."tax_category_code", b."depreciation_method", b."annual_rate",
               b."cost" - COALESCE(later.basis_added, 0) AS basis, b."opening_accumulated_depreciation" + COALESCE(later.tax_opening_removed, 0) AS opening,
               COALESCE(later.tax_left_before, 0) AS left_before, COALESCE(later.tax_left_during, 0) AS left_during,
               COALESCE(later.tax_charged_on_leaving_during, 0) AS charged_on_leaving_during
          FROM "fixed_asset_books" b
          JOIN "fixed_asset" a ON a."id" = b."fixed_asset_id"
          LEFT JOIN later ON later."fixed_asset_id" = b."fixed_asset_id"
         WHERE b."organization_id" = $1 AND b."kind" = 'TAX'
           AND a."in_service_date" <= $3::date
           AND (b."closed_on" IS NULL OR b."closed_on" >= $2::date)
           AND ($4::text IS NULL OR b."tax_category_code" = $4::text)
      ),
      tax AS (
        SELECT c."book_id",
               COALESCE(SUM(c."amount") FILTER (WHERE c."period_end" < $2::date), 0) AS before,
               COALESCE(SUM(c."amount") FILTER (WHERE c."period_end" >= $2::date), 0) AS during
          FROM "fixed_asset_book_charges" c
         WHERE c."organization_id" = $1 AND c."period_end" <= $3::date AND c."book_id" IN (SELECT "id" FROM book)
         GROUP BY c."book_id"
      ),
      accounting AS (
        SELECT d."fixed_asset_id",
               COALESCE(SUM(d."amount"), 0) AS through_end,
               COALESCE(SUM(d."amount") FILTER (WHERE d."period_end" >= $2::date), 0) AS during
          FROM "fixed_asset_depreciations" d
         WHERE d."organization_id" = $1 AND d."period_end" <= $3::date AND d."fixed_asset_id" IN (SELECT "fixed_asset_id" FROM book)
         GROUP BY d."fixed_asset_id"
      ),
      line AS (
        SELECT a."id" AS asset_id, a."number", a."name", a."in_service_date", a."disposal_date",
               cat."code" AS category_code, cat."name" AS category_name, cat."name_translations" AS category_name_translations,
               book."tax_category_code", book."depreciation_method", book."annual_rate", book.basis,
               -- What parts took left with them: a part's own last days were deducted before it went.
               book.opening + COALESCE(tax.before, 0) - book.left_before AS opening_accumulated,
               COALESCE(tax.during, 0) + book.charged_on_leaving_during AS deduction,
               book.left_during + book.charged_on_leaving_during AS retired,
               book.opening + COALESCE(tax.before, 0) + COALESCE(tax.during, 0) - book.left_before - book.left_during AS closing_accumulated,
               COALESCE(accounting.during, 0) + COALESCE(later.charged_on_leaving_during, 0) AS accounting_depreciation,
               CASE WHEN a."disposal_date" IS NOT NULL AND a."disposal_date" <= $3::date THEN NULL
                    ELSE a."cost" - COALESCE(later.cost_added, 0) - a."opening_accumulated_depreciation" - COALESCE(accounting.through_end, 0)
                         - COALESCE(later.charged_on_leaving, 0) + COALESCE(later.eliminated, 0) - COALESCE(later.impairment, 0) END AS accounting_carrying
          FROM book
          JOIN "fixed_asset" a ON a."id" = book."fixed_asset_id"
          LEFT JOIN later ON later."fixed_asset_id" = a."id"
          LEFT JOIN "fixed_asset_categories" cat ON cat."id" = a."category_id"
          LEFT JOIN tax ON tax."book_id" = book."id"
          LEFT JOIN accounting ON accounting."fixed_asset_id" = a."id"
      )`;
    const params = [organizationId, start, end, category];
    const manager = this.db.manager;
    const sums = `
      COALESCE(SUM(basis), 0) AS basis, COALESCE(SUM(opening_accumulated), 0) AS opening_accumulated,
      COALESCE(SUM(deduction), 0) AS deduction, COALESCE(SUM(retired), 0) AS retired, COALESCE(SUM(closing_accumulated), 0) AS closing_accumulated,
      COALESCE(SUM(basis - closing_accumulated), 0) AS tax_value,
      COALESCE(SUM(accounting_depreciation), 0) AS accounting_depreciation,
      COALESCE(SUM(accounting_carrying), 0) AS accounting_carrying,
      COALESCE(SUM(accounting_carrying - (basis - closing_accumulated)), 0) AS difference`;

    const rows: Array<Record<string, unknown>> = await manager.query(
      `${scope}
       SELECT line.*, line.basis - line.closing_accumulated AS tax_value,
              line.accounting_carrying - (line.basis - line.closing_accumulated) AS difference
         FROM line
        ORDER BY line."tax_category_code" NULLS LAST, line."number"
        LIMIT $5 OFFSET $6`,
      [...params, paging.take, paging.skip],
    );
    const [overall]: Array<Record<string, unknown>> = await manager.query(`${scope} SELECT COUNT(*)::int AS assets, ${sums} FROM line`, params);
    const grouped: Array<Record<string, unknown>> = await manager.query(
      `${scope}
       SELECT "tax_category_code", "depreciation_method", "annual_rate", COUNT(*)::int AS assets, ${sums}
         FROM line
        GROUP BY "tax_category_code", "depreciation_method", "annual_rate"
        ORDER BY "tax_category_code" NULLS LAST, "depreciation_method", "annual_rate"`,
      params,
    );

    const assets = Number(overall?.['assets'] ?? 0);
    return {
      period: { from, to },
      totals: { ...totalsOf(overall), assets },
      byTaxCategory: grouped.map((row) => ({
        taxCategoryCode: (row['tax_category_code'] as string | null) ?? null,
        method: String(row['depreciation_method']),
        annualRate: Number(row['annual_rate']),
        assets: Number(row['assets']),
        ...totalsOf(row),
      })),
      assets: toPage(rows.map(rowOf), assets, paging),
    };
  }

  /**
   * A declining balance's opening is stated where its rate applies — at the end of a fiscal year,
   * as the returns that deducted it were filed. Mid-year, the year's base is not known.
   */
  private async assertOpeningAtYearEnd(manager: EntityManager, organizationId: string, terms: TaxBookTerms): Promise<void> {
    if (terms.method !== DepreciationMethod.DECLINING_BALANCE || terms.openingAccumulated <= 0 || !terms.openingThrough) return;
    await assertDecliningOpeningAtYearEnd(manager, organizationId, terms.openingThrough);
  }

  /**
   * The books as the calculation reads them: each one's basis, method, rate and state, on its
   * asset's dates, with the company's fiscal year — what a declining balance's rate applies to and
   * what each year's cents add up in — and what it had accumulated when that year began.
   */
  private async depreciables(
    manager: EntityManager,
    organizationId: string,
    books: readonly FixedAssetBook[],
    assets: ReadonlyMap<string, Pick<FixedAsset, 'inServiceDate'>>,
  ): Promise<Map<string, DepreciableAsset>> {
    const result = new Map<string, DepreciableAsset>();
    if (books.length === 0) return result;
    const calendar = await FiscalYearCalendar.load(manager, organizationId);
    const positions = books.flatMap((book) => {
      const asset = assets.get(book.fixedAssetId);
      if (!asset) return [];
      return [{
        id: book.id,
        accumulatedDepreciation: book.accumulatedDepreciation,
        inServiceDate: toIsoDate(asset.inServiceDate),
        depreciatedThrough: book.depreciatedThrough ? toIsoDate(book.depreciatedThrough) : null,
      }];
    });
    const openings = await yearOpenings(calendar, positions, async (yearStart, ids) => {
      // A month charged before part of the asset left counts only for the share that stayed.
      const rows: Array<{ book_id: string; charged: string }> = await manager.query(
        `SELECT c."book_id", SUM(c."amount" * COALESCE(kept.share, 1))::text AS charged
           FROM "fixed_asset_book_charges" c
           JOIN "fixed_asset_books" b ON b."id" = c."book_id"
           ${KEPT_SHARE_SQL('b."fixed_asset_id"', 'c."period_end"')}
          WHERE c."organization_id" = $1 AND c."book_id" = ANY($2::uuid[]) AND c."period_end" >= $3::date
          GROUP BY c."book_id"`,
        [organizationId, ids, yearStart],
      );
      return new Map(rows.map((row) => [row.book_id, Number(row.charged)]));
    });
    for (const book of books) {
      const position = positions.find((entry) => entry.id === book.id);
      const year = openings.get(book.id);
      if (!position || !year) continue;
      const declining = book.depreciationMethod === DepreciationMethod.DECLINING_BALANCE;
      result.set(book.id, {
        cost: book.cost,
        residualValue: book.residualValue,
        // Stated as a rate, the life is only a bound: see `RATE_HORIZON_MONTHS`.
        usefulLifeMonths: RATE_HORIZON_MONTHS,
        depreciationMethod: book.depreciationMethod,
        decliningAnnualRate: declining ? book.annualRate : null,
        straightLineAnnualRate: declining ? null : book.annualRate,
        fiscalYearStartMonth: year.fiscalYearStartMonth,
        yearOpeningAccumulated: year.opening,
        depreciationConvention: book.depreciationConvention,
        inServiceDate: position.inServiceDate,
        accumulatedDepreciation: book.accumulatedDepreciation,
        depreciatedThrough: position.depreciatedThrough,
      });
    }
    return result;
  }
}

function summaryOf(book: FixedAssetBook, chargedMonths: number): TaxBookSummary {
  return {
    id: book.id,
    taxCategoryCode: book.taxCategoryCode,
    method: book.depreciationMethod,
    annualRate: book.annualRate,
    convention: book.depreciationConvention,
    cost: book.cost,
    openingAccumulated: book.openingAccumulatedDepreciation,
    openingThrough: book.openingThrough ? toIsoDate(book.openingThrough).slice(0, 7) : null,
    accumulatedDepreciation: book.accumulatedDepreciation,
    taxValue: roundAmount(book.cost - book.accumulatedDepreciation),
    depreciatedThrough: book.depreciatedThrough ? toIsoDate(book.depreciatedThrough) : null,
    closedOn: book.closedOn ? toIsoDate(book.closedOn) : null,
    chargedMonths,
  };
}

function rowOf(row: Record<string, unknown>): TaxDepreciationRow {
  return {
    assetId: String(row['asset_id']),
    number: String(row['number']),
    name: String(row['name']),
    categoryCode: (row['category_code'] as string | null) ?? null,
    categoryName: (row['category_name'] as string | null) ?? null,
    categoryNameTranslations: (row['category_name_translations'] as LocalizedName | null) ?? null,
    taxCategoryCode: (row['tax_category_code'] as string | null) ?? null,
    method: row['depreciation_method'] as FixedAssetBook['depreciationMethod'],
    annualRate: Number(row['annual_rate']),
    inServiceDate: toIsoDate(row['in_service_date'] as Date | string),
    disposalDate: row['disposal_date'] ? toIsoDate(row['disposal_date'] as Date | string) : null,
    basis: amount(row['basis']),
    openingAccumulated: amount(row['opening_accumulated']),
    deduction: amount(row['deduction']),
    retired: amount(row['retired']),
    closingAccumulated: amount(row['closing_accumulated']),
    taxValue: amount(row['tax_value']),
    accountingDepreciation: amount(row['accounting_depreciation']),
    accountingCarrying: row['accounting_carrying'] === null ? null : amount(row['accounting_carrying']),
    difference: row['difference'] === null ? null : amount(row['difference']),
  };
}

function totalsOf(row: Record<string, unknown> | undefined): TaxDepreciationTotals {
  return {
    basis: amount(row?.['basis']),
    openingAccumulated: amount(row?.['opening_accumulated']),
    deduction: amount(row?.['deduction']),
    retired: amount(row?.['retired']),
    closingAccumulated: amount(row?.['closing_accumulated']),
    taxValue: amount(row?.['tax_value']),
    accountingDepreciation: amount(row?.['accounting_depreciation']),
    accountingCarrying: amount(row?.['accounting_carrying']),
    difference: amount(row?.['difference']),
  };
}

function amount(value: unknown): number {
  return roundAmount(Number(value ?? 0));
}

function total(charges: ScheduledCharge[]): number {
  return roundAmount(charges.reduce((sum, charge) => sum + toCents(charge.amount), 0) / 100);
}
