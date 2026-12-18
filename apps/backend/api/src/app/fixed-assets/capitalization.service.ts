import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import type { LocalizedName } from '@virtex/shared/types';
import { FixedAsset, FixedAssetCapitalization } from './entities/fixed-asset.entity';
import { AssetPostingService } from './asset-posting.service';
import { assertPostableAccount } from './fixed-asset-accounts';
import { ExchangeRates } from '../contracts/exchange-rates/exchange-rates.contract';
import { JournalLookupService } from '../journal-entries/services/journal-lookup.service';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { CreateJournalEntryDto, CreateJournalEntryLineDto } from '../journal-entries/dto/create-journal-entry.dto';
import { ModuleSlug } from '../journal-entries/accounting-posting.port';
import { Ledger } from '../accounting/entities/ledger.entity';
import { resolvePostingPeriod } from '../accounting/period-status';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { LEDGER_STATUSES_SQL } from '../contracts/accounting/ledger-statuses.contract';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';
import { LedgerText, narrated } from '../contracts/ledger-posting/ledger-text';
import { BadRequestError, ConflictError } from '../i18n/localized.exception';
import { convert, roundAmount, toCents } from '../common/money';
import { toIsoDate, type IsoDate } from '../common/dates';
import { Page, Paging, toPage } from '../common/pagination';
import { REGISTER_REASON, REGISTER_REASONS, TRACED_REASONS, reasonsSql, type RegisterReason } from './register-reasons';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** How an asset's cost entered the ledger, as a request states it. */
export interface CapitalizationRequest {
  method: Exclude<FixedAssetCapitalization, FixedAssetCapitalization.UNLINKED>;
  /** `VENDOR_BILL`: the posted bill that bought it. */
  vendorBillId?: string;
  /** `JOURNAL_ENTRY`: the entry already in the books that brought its cost in. */
  journalEntryId?: string;
  /** `POSTED`: what the acquisition is credited to, and its date — the acquisition's by default. */
  offsetAccountId?: string;
  date?: string;
}

/**
 * What a purchase was made in, as the request states it (FINB-16): its currency, its amount in it,
 * the rate of its day, and the cost in the books' currency — any of them, as far as it knows them.
 */
export interface TransactionRequest {
  currency?: string | null;
  amount?: number | null;
  rate?: number | null;
  /** The cost in the books' currency. */
  cost?: number | null;
  /** The day it was bought: where the rate is read when none is stated. */
  date: string;
}

/**
 * A purchase settled: its cost in the books' currency and, bought in another, that currency, the
 * amount in it and the rate — all three, or none.
 */
export interface SettledTransaction {
  cost: number;
  currency: string | null;
  amount: number | null;
  rate: number | null;
}

/** A bill or an entry already in the books, checked as a source of cost: posted, and not the register's own. */
export interface ResolvedSource {
  vendorBillId: string | null;
  /** The bill's entry, or the entry itself. */
  entryId: string;
  /** How a message names it: the supplier and the bill's number, or the entry's. */
  label: string;
}

/** A purchase or an entry that debited a fixed-asset account, with what is left to register. */
export interface CapitalizationSource {
  kind: 'VENDOR_BILL' | 'JOURNAL_ENTRY';
  /** The bill's id for a bill; the entry's for an entry. */
  id: string;
  journalEntryId: string;
  entryNumber: string | null;
  date: string;
  /** The supplier's document number, or the entry's description. */
  reference: string | null;
  supplier: string | null;
  accountId: string;
  accountCode: string;
  accountName: LocalizedName;
  debited: number;
  registered: number;
  available: number;
}

/**
 * What an account of the register keeps: assets' cost, their accumulated depreciation, their
 * impairment, or cost and a contra account both — a register that credits them to the asset
 * account itself —; or, in equity, the revaluation surplus of the assets of a class carried at fair
 * value (FINB-16).
 */
export type ReconciliationRole = 'COST' | 'ACCUMULATED' | 'IMPAIRMENT' | 'BOTH' | 'SURPLUS';

/**
 * One account of the register against the ledger on a day, in the sense the account keeps: a debit
 * for cost, a credit for accumulated depreciation, impairment and surplus.
 */
export interface ReconciliationAccount {
  accountId: string;
  code: string;
  name: LocalizedName;
  role: ReconciliationRole;
  /** The assets standing on it that day: acquired, and not disposed of. */
  assets: number;
  register: number;
  ledger: number;
  /** The ledger less the register — `untraced − unlinked`, to the cent. */
  difference: number;
  /** What the ledger has here that no asset of the register is behind. */
  untraced: number;
  /** What the register has here, or took out, with no source in the ledger that day. */
  unlinked: number;
}

export interface ReconciliationReport {
  asOf: string;
  accounts: ReconciliationAccount[];
  /** Every account in debit terms: the register's net carrying amount against the ledger's. */
  totals: { register: number; ledger: number; difference: number; untraced: number; unlinked: number };
  /** How many costs and ledger movements explain the difference — each listed apart, by page. */
  counts: { unlinkedAssets: number; untracedPostings: number };
}

/**
 * Why a cost is not in the ledger on the day: nobody said how it got there; the bill or entry it
 * names is not posted, or was reversed — a bill voided — by then; or it was posted later, as a bill
 * that arrives after the asset entered service.
 */
export type UnlinkedReason = 'NEVER_LINKED' | 'SOURCE_NOT_POSTED' | 'SOURCE_REVERSED' | 'SOURCE_LATER';

/**
 * A cost the register carries, or carried and disposed of, with no source in the ledger that day:
 * an asset's own, or one of its additions.
 */
export interface UnlinkedAsset {
  id: string;
  number: string;
  name: string;
  /** The asset's own cost, or a later one added to it (FINB-16). */
  kind: 'ASSET' | 'ADDITION';
  /** The addition, for one. */
  eventId: string | null;
  /** When it was capitalized: the acquisition, or the addition. */
  date: string;
  accountId: string | null;
  accumulatedAccountId: string | null;
  cost: number;
  openingAccumulated: number;
  reason: UnlinkedReason;
  /** The entry it names — its own acquisition, or its bill's or entry's —, when it names one. */
  entryId: string | null;
  entryNumber: string | null;
  entryDate: string | null;
  /** Disposed of by the day: the register took out a cost the ledger never had. */
  disposalDate: string | null;
}

/** A movement of the ledger on the register's accounts that no asset is behind. */
export interface UntracedPosting {
  entryId: string;
  entryNumber: string | null;
  date: string;
  description: string;
  accountId: string;
  /** In the sense the account keeps, as its row in the report. */
  amount: number;
}

const REGISTER_REASONS_SQL = reasonsSql(REGISTER_REASONS);
const TRACED_REASONS_SQL = reasonsSql(TRACED_REASONS);
/** Bill statuses whose entry is in the books. */
const UNPOSTED_BILL_STATUSES = new Set(['DRAFT', 'PENDING_APPROVAL', 'REJECTED', 'VOID']);
/** No row has it: what an exclusion is compared against when there is nothing to exclude. */
const NO_ID = '00000000-0000-0000-0000-000000000000';

/**
 * How an asset's cost entered the ledger, and whether the register and the ledger agree (audit
 * 2026-11-07, FINB-15).
 *
 * Registering an asset posted nothing and said nothing of how its cost had reached the books: the
 * register carried 122 800 of cost while the asset account stood at zero, and no report put them
 * side by side. Every asset now names its source — the supplier bill that bought it, an entry
 * already in the books, or the acquisition the register posts itself — and so does every cost
 * added to it later (FINB-16). A source must have debited the asset account by at least what is
 * registered from it. The reconciliation puts each account's register against its ledger balance,
 * and names what explains the difference.
 */
@Injectable()
export class FixedAssetCapitalizationService {
  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly assetPosting: AssetPostingService,
    private readonly journalLookup: JournalLookupService,
    private readonly narrative: LedgerNarrativeService,
    private readonly rates: ExchangeRates,
  ) {}

  /** The company's books' currency. */
  async baseCurrency(manager: EntityManager, organizationId: string): Promise<string> {
    const [row] = await manager.query<Array<{ base_currency: string | null }>>(
      `SELECT "base_currency" FROM "organization_settings" WHERE "organization_id" = $1`,
      [organizationId],
    );
    return (row?.base_currency ?? 'USD').toUpperCase();
  }

  /**
   * Settle what a purchase was made in (FINB-16, IAS 21.21-23): an asset, or a cost added to one,
   * bought in a currency other than the books' is recorded at the spot rate of its day, and that
   * cost is never restated for exchange.
   *
   * - Bought through a bill or an entry already in the books, the source decides: it is in a
   *   foreign currency or not, and at its rate. A request may restate them, never contradict them.
   * - Posted here, the request names the currency; the rate is the company's for that day unless
   *   stated — and a stated one is checked against it, as any posting's is.
   * - The cost is the amount at the rate, to the cent the ledger converts to: a request may state
   *   either, or both when they agree. Only the cost, from a foreign source, gives the amount back
   *   when it is exactly some amount at the rate; else the amount must be stated.
   */
  async settleTransaction(
    manager: EntityManager,
    organizationId: string,
    request: TransactionRequest,
    source: Pick<CapitalizationRequest, 'method' | 'vendorBillId' | 'journalEntryId'> | null,
  ): Promise<SettledTransaction> {
    const base = await this.baseCurrency(manager, organizationId);
    const given = (value: number | null | undefined): value is number => value !== undefined && value !== null && Number.isFinite(Number(value));
    const requested = request.currency?.trim() ? request.currency.trim().toUpperCase() : null;
    if (requested === base) throw new BadRequestError('fixed_assets.transaction_currency_is_functional', { currency: base });

    // What the source says it was bought in.
    let currency = requested;
    let rate = given(request.rate) ? roundAmount(Number(request.rate), 6) : null;
    if (source && (source.method === FixedAssetCapitalization.VENDOR_BILL || source.method === FixedAssetCapitalization.JOURNAL_ENTRY)) {
      const resolved = await this.resolveSource(manager, organizationId, source);
      const [entry] = await manager.query<Array<{ currency_code: string | null; exchange_rate: string | null }>>(
        `SELECT "currency_code", "exchange_rate"::text AS exchange_rate FROM "journal_entries" WHERE "id" = $1`,
        [resolved.entryId],
      );
      const sourceCurrency = (entry?.currency_code ?? base).toUpperCase();
      if (sourceCurrency === base) {
        if (requested) throw new BadRequestError('fixed_assets.transaction_currency_differs_from_source', { source: resolved.label, currency: base });
      } else {
        const sourceRate = roundAmount(Number(entry?.exchange_rate ?? 0), 6);
        if (requested && requested !== sourceCurrency) {
          throw new BadRequestError('fixed_assets.transaction_currency_differs_from_source', { source: resolved.label, currency: sourceCurrency });
        }
        if (rate !== null && Math.abs(rate - sourceRate) > 0.0000005) {
          throw new BadRequestError('fixed_assets.transaction_rate_differs_from_source', { source: resolved.label, rate: sourceRate });
        }
        currency = sourceCurrency;
        rate = sourceRate;
      }
    }

    if (!currency) {
      if (given(request.amount) || given(request.rate)) throw new BadRequestError('fixed_assets.transaction_currency_required');
      if (!given(request.cost)) throw new BadRequestError('fixed_assets.cost_required');
      return { cost: roundAmount(Number(request.cost)), currency: null, amount: null, rate: null };
    }
    const [known] = await manager.query<Array<{ code: string }>>(`SELECT "code" FROM "currency" WHERE "code" = $1 AND "deletedAt" IS NULL`, [currency]);
    if (!known) throw new BadRequestError('fixed_assets.currency_not_found', { currency });
    if (rate === null) {
      rate = roundAmount((await this.rates.resolveForPosting(manager, organizationId, currency, base, toIsoDate(request.date), null)).rate, 6);
    } else if (!source || source.method === FixedAssetCapitalization.POSTED) {
      // A rate stated for a purchase posted here is held to the company's quote of the day.
      await this.rates.resolveForPosting(manager, organizationId, currency, base, toIsoDate(request.date), rate);
    }
    if (!(rate > 0)) throw new BadRequestError('journal_entries.positive_exchange_rate_required_foreign_currency');

    let amount = given(request.amount) ? roundAmount(Number(request.amount)) : null;
    if (amount === null) {
      // From the cost back, only when it is exactly some amount at the rate.
      const cost = given(request.cost) ? roundAmount(Number(request.cost)) : null;
      const candidate = cost !== null ? roundAmount(cost / rate) : null;
      if (cost === null || candidate === null || !(candidate > 0) || Math.abs(toCents(convert(candidate, rate)) - toCents(cost)) > 1) {
        throw new BadRequestError('fixed_assets.transaction_amount_required', { currency });
      }
      amount = candidate;
    }
    if (!(amount > 0)) throw new BadRequestError('fixed_assets.transaction_amount_required', { currency });
    const expected = convert(amount, rate);
    if (given(request.cost) && Math.abs(toCents(Number(request.cost)) - toCents(expected)) > 1) {
      throw new BadRequestError('fixed_assets.transaction_cost_mismatch', { cost: roundAmount(Number(request.cost)), amount, currency, rate, expected });
    }
    return { cost: given(request.cost) ? roundAmount(Number(request.cost)) : expected, currency, amount, rate };
  }

  /**
   * Record how `asset` entered the ledger: check a link to a bill or an entry, or post its
   * acquisition. A capitalization the register posted before is reversed first. What it covers is
   * the asset's own cost — later additions have sources of their own.
   */
  async capitalize(manager: EntityManager, asset: FixedAsset, request: CapitalizationRequest, actorUserId: string | null): Promise<void> {
    const organizationId = asset.organizationId;
    const own = await this.ownCost(manager, asset);
    if (request.method === FixedAssetCapitalization.VENDOR_BILL || request.method === FixedAssetCapitalization.JOURNAL_ENTRY) {
      const source = await this.resolveSource(manager, organizationId, request);
      if (!asset.assetAccountId) throw new BadRequestError('fixed_assets.accounts_required');
      // What it was bought in is the source's: its currency and its rate (IAS 21.21-22).
      const bought = await this.settleTransaction(
        manager,
        organizationId,
        { currency: asset.transactionCurrency, amount: asset.transactionAmount, rate: asset.transactionRate, cost: own, date: toIsoDate(asset.acquisitionDate) },
        request,
      );
      Object.assign(asset, { transactionCurrency: bought.currency, transactionAmount: bought.amount, transactionRate: bought.rate });
      await this.assertAvailable(manager, {
        organizationId,
        accountId: asset.assetAccountId,
        entryId: source.entryId,
        label: source.label,
        amount: own,
        excludeAssetId: asset.id ?? null,
        excludeEventId: null,
      });
      await this.release(manager, asset, 'ledger.fixed_asset.capitalization_replaced', actorUserId);
      Object.assign(asset, {
        capitalizationMethod: request.method,
        vendorBillId: source.vendorBillId,
        capitalizationEntryId: request.method === FixedAssetCapitalization.JOURNAL_ENTRY ? source.entryId : null,
        capitalizationOffsetAccountId: null,
      });
      return;
    }
    if (!request.offsetAccountId) throw new BadRequestError('fixed_assets.capitalization_offset_required');
    if (request.offsetAccountId === asset.assetAccountId || request.offsetAccountId === asset.accumulatedDepreciationAccountId) {
      throw new BadRequestError('fixed_assets.capitalization_offset_is_asset_account');
    }
    await assertPostableAccount(manager, organizationId, request.offsetAccountId);
    const date = toIsoDate(request.date ?? asset.acquisitionDate);
    if (date < toIsoDate(asset.acquisitionDate)) throw new BadRequestError('fixed_assets.capitalization_before_acquisition');
    const previous = asset.capitalizationMethod === FixedAssetCapitalization.POSTED ? asset.capitalizationEntryId : null;
    await this.release(manager, asset, 'ledger.fixed_asset.capitalization_replaced', actorUserId);
    const entry = await this.postAcquisition(manager, asset, own, request.offsetAccountId, date, actorUserId, previous);
    Object.assign(asset, {
      capitalizationMethod: FixedAssetCapitalization.POSTED,
      vendorBillId: null,
      capitalizationEntryId: entry.id,
      capitalizationOffsetAccountId: request.offsetAccountId,
    });
  }

  /**
   * After an edit of what values the asset — before anything was charged — its capitalization
   * follows: the acquisition posted here is posted again on the new figures, and a link to a bill
   * or an entry is checked again against what it debited.
   */
  async refresh(manager: EntityManager, asset: FixedAsset, actorUserId: string | null): Promise<void> {
    if (asset.capitalizationMethod === FixedAssetCapitalization.POSTED && asset.capitalizationEntryId && asset.capitalizationOffsetAccountId) {
      const [entry] = await manager.query<{ date: string }[]>(`SELECT "date"::text AS "date" FROM "journal_entries" WHERE "id" = $1`, [
        asset.capitalizationEntryId,
      ]);
      const date = entry && entry.date >= toIsoDate(asset.acquisitionDate) ? entry.date : toIsoDate(asset.acquisitionDate);
      await this.capitalize(manager, asset, { method: FixedAssetCapitalization.POSTED, offsetAccountId: asset.capitalizationOffsetAccountId, date }, actorUserId);
      return;
    }
    const sourced = asset.capitalizationMethod === FixedAssetCapitalization.VENDOR_BILL || asset.capitalizationMethod === FixedAssetCapitalization.JOURNAL_ENTRY;
    if (!sourced || !asset.assetAccountId) return;
    const bill =
      asset.capitalizationMethod === FixedAssetCapitalization.VENDOR_BILL && asset.vendorBillId
        ? await this.billOf(manager, asset.organizationId, asset.vendorBillId)
        : null;
    const entryId = bill ? bill.journalEntryId : asset.capitalizationEntryId;
    if (!entryId) return;
    const entry = bill ? null : await this.entryOf(manager, asset.organizationId, entryId);
    await this.assertAvailable(manager, {
      organizationId: asset.organizationId,
      accountId: asset.assetAccountId,
      entryId,
      label: bill?.label ?? entry?.entryNumber ?? entryId.slice(0, 8),
      amount: await this.ownCost(manager, asset),
      excludeAssetId: asset.id,
      excludeEventId: null,
    });
  }

  /**
   * Undo what the register posted to capitalize `asset`: its acquisition is reversed — on its own
   * date while that month is open, today otherwise. A link to a bill or an entry posted nothing
   * here, and undoing it posts nothing.
   */
  async release(manager: EntityManager, asset: FixedAsset, reasonKey: string, actorUserId: string | null): Promise<void> {
    if (asset.capitalizationMethod !== FixedAssetCapitalization.POSTED || !asset.capitalizationEntryId) return;
    const [entry] = await manager.query<{ date: string; is_reversed: boolean }[]>(
      `SELECT "date"::text AS "date", "is_reversed" FROM "journal_entries" WHERE "id" = $1 AND "organization_id" = $2`,
      [asset.capitalizationEntryId, asset.organizationId],
    );
    if (!entry || entry.is_reversed) return;
    const reason = await this.narrative.describe(manager, asset.organizationId, reasonKey, { asset: `${asset.number} ${asset.name}` });
    const reversalDate = (await this.isPostable(manager, asset.organizationId, entry.date)) ? entry.date : await organizationToday(manager, asset.organizationId);
    await this.assetPosting.reverse(manager, asset.capitalizationEntryId, asset.organizationId, { reversalDate, reason: reason.text }, {
      actorUserId,
      systemReason: REGISTER_REASON.acquisition,
      idempotencyKey: `fixed-asset-acquisition:${asset.id}:reversal:${asset.capitalizationEntryId}`,
    });
  }

  /**
   * A bill or an entry named as where a cost came from, checked: it exists, is posted and not
   * reversed, and is not one of the register's own entries — its accounting, not a purchase.
   */
  async resolveSource(
    manager: EntityManager,
    organizationId: string,
    request: { method: string; vendorBillId?: string | null; journalEntryId?: string | null },
  ): Promise<ResolvedSource> {
    if (request.method === FixedAssetCapitalization.VENDOR_BILL) {
      if (!request.vendorBillId) throw new BadRequestError('fixed_assets.capitalization_bill_required');
      const bill = await this.billOf(manager, organizationId, request.vendorBillId);
      if (!bill) throw new BadRequestError('fixed_assets.vendor_bill_not_found');
      if (!bill.journalEntryId || UNPOSTED_BILL_STATUSES.has(bill.status)) {
        throw new ConflictError('fixed_assets.capitalization_bill_not_posted', { bill: bill.label });
      }
      return { vendorBillId: bill.id, entryId: bill.journalEntryId, label: bill.label };
    }
    if (!request.journalEntryId) throw new BadRequestError('fixed_assets.capitalization_entry_required');
    const entry = await this.entryOf(manager, organizationId, request.journalEntryId);
    if (!entry) throw new BadRequestError('fixed_assets.capitalization_entry_not_found');
    const label = entry.entryNumber ?? entry.id.slice(0, 8);
    if (!entry.inLedger || entry.isReversed) throw new ConflictError('fixed_assets.capitalization_entry_not_posted', { entry: label });
    if (entry.systemReason && REGISTER_REASONS.includes(entry.systemReason as RegisterReason)) {
      throw new BadRequestError('fixed_assets.capitalization_entry_of_register', { entry: label });
    }
    return { vendorBillId: null, entryId: entry.id, label };
  }

  /**
   * The source has debited the account by at least what is registered from it there, `amount`
   * included: one bill of 200 000 cannot capitalize two assets of 150 000 — nor an asset of 150 000
   * and an addition of 60 000. What is being replaced is left out: the asset's own capitalization
   * when it is linked again, the addition being checked.
   */
  async assertAvailable(
    manager: EntityManager,
    check: { organizationId: string; accountId: string; entryId: string; label: string; amount: number; excludeAssetId: string | null; excludeEventId: string | null },
  ): Promise<void> {
    const ledgerId = await this.defaultLedgerId(manager, check.organizationId);
    const [{ debited }] = await manager.query<{ debited: string }[]>(
      `SELECT COALESCE(SUM(v."debit" - v."credit"), 0)::text AS debited
         FROM "journal_entry_lines" l
         JOIN "journal_entry_line_valuations" v ON v."journal_entry_line_id" = l."id" AND v."ledger_id" = $3
        WHERE l."journal_entry_id" = $1 AND l."account_id" = $2`,
      [check.entryId, check.accountId, ledgerId],
    );
    const [account] = await manager.query<{ code: string }[]>(`SELECT "code" FROM "accounts" WHERE "id" = $1`, [check.accountId]);
    if (toCents(Number(debited)) <= 0) {
      throw new BadRequestError('fixed_assets.capitalization_source_not_on_account', { source: check.label, account: account?.code ?? '' });
    }
    const [{ registered }] = await manager.query<{ registered: string }[]>(
      `SELECT COALESCE(SUM(c.amount), 0)::text AS registered
         FROM (${capitalizationsSql(false)}) c
        WHERE c.method IN ('VENDOR_BILL', 'JOURNAL_ENTRY') AND c.entry_id = $2 AND c.account_id = $3
          AND NOT (c.kind = 'ASSET' AND c.asset_id = $4) AND NOT (c.kind = 'ADDITION' AND c.event_id = $5)`,
      [check.organizationId, check.entryId, check.accountId, check.excludeAssetId ?? NO_ID, check.excludeEventId ?? NO_ID],
    );
    const available = roundAmount(Number(debited) - Number(registered));
    if (toCents(check.amount) > toCents(available)) {
      throw new ConflictError('fixed_assets.capitalization_exceeds_source', {
        source: check.label,
        account: account?.code ?? '',
        available: Math.max(0, available),
      });
    }
  }

  /**
   * The asset's own cost — what its acquisition brought in —: its cost less what later additions
   * brought, each with a source of its own, and what revaluations and parts leaving moved it by (FINB-16).
   */
  async ownCost(manager: EntityManager, asset: FixedAsset): Promise<number> {
    if (!asset.id) return roundAmount(asset.cost);
    const [{ added }] = await manager.query<{ added: string }[]>(
      `SELECT COALESCE(SUM(CASE "type" WHEN 'ADDITION' THEN "amount" ELSE "cost_change" END), 0)::text AS added FROM "fixed_asset_events"
        WHERE "organization_id" = $1 AND "fixed_asset_id" = $2 AND "type" IN ('ADDITION', 'REVALUATION', 'PARTIAL_DISPOSAL') AND "voided_at" IS NULL`,
      [asset.organizationId, asset.id],
    );
    return roundAmount(asset.cost - Number(added));
  }

  /**
   * The purchases and entries that debited a fixed-asset account and still have cost to register:
   * what is waiting to become an asset, or an addition to one. Bills first by date, then entries.
   */
  async sources(
    organizationId: string,
    paging: Paging,
    filter: { accountId?: string; search?: string; vendorBillId?: string; journalEntryId?: string } = {},
  ): Promise<Page<CapitalizationSource>> {
    const manager = this.db.manager;
    const ledgerId = await this.defaultLedgerId(manager, organizationId);
    const search = filter.search?.trim() ? `%${filter.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const scope = `
      WITH cost_accounts AS (${COST_ACCOUNTS_SQL}),
      debits AS (
        SELECT e."id" AS entry_id, e."entry_number", e."date", e."description", l."account_id",
               SUM(v."debit" - v."credit") AS debited
          FROM "journal_entries" e
          JOIN "journal_entry_lines" l ON l."journal_entry_id" = e."id"
          JOIN "journal_entry_line_valuations" v ON v."journal_entry_line_id" = l."id" AND v."ledger_id" = $2
         WHERE e."organization_id" = $1 AND e."status" IN ${LEDGER_STATUSES_SQL} AND NOT e."is_reversed" AND e."reverses_entry_id" IS NULL
           AND COALESCE(e."system_reason", '') NOT IN ${REGISTER_REASONS_SQL}
           AND l."account_id" IN (SELECT "id" FROM cost_accounts)
           AND ($3::uuid IS NULL OR l."account_id" = $3::uuid)
         GROUP BY e."id", l."account_id"
        HAVING SUM(v."debit" - v."credit") > 0
      ),
      registered AS (
        SELECT c.entry_id, c.account_id, SUM(c.amount) AS registered
          FROM (${capitalizationsSql(false)}) c
         WHERE c.method IN ('VENDOR_BILL', 'JOURNAL_ENTRY') AND c.entry_id IS NOT NULL AND c.account_id IS NOT NULL
         GROUP BY c.entry_id, c.account_id
      ),
      source AS (
        SELECT d.*, COALESCE(r.registered, 0) AS registered, d.debited - COALESCE(r.registered, 0) AS available,
               b."id" AS bill_id, b."supplier_invoice_number", b."supplier_fiscal_number", s."name" AS supplier,
               a."code" AS account_code, a."name" AS account_name
          FROM debits d
          JOIN "accounts" a ON a."id" = d."account_id"
          LEFT JOIN registered r ON r.entry_id = d.entry_id AND r.account_id = d.account_id
          LEFT JOIN "vendor_bills" b ON b."journal_entry_id" = d.entry_id AND b."organization_id" = $1
          LEFT JOIN "suppliers" s ON s."id" = b."vendor_id"
         WHERE d.debited - COALESCE(r.registered, 0) > 0.004
           AND ($4::text IS NULL OR d."entry_number" ILIKE $4 OR d."description" ILIKE $4 OR b."supplier_invoice_number" ILIKE $4
                OR b."supplier_fiscal_number" ILIKE $4 OR s."name" ILIKE $4)
           AND ($5::uuid IS NULL OR b."id" = $5::uuid)
           AND ($6::uuid IS NULL OR d.entry_id = $6::uuid)
      )`;
    const params = [organizationId, ledgerId, filter.accountId ?? null, search, filter.vendorBillId ?? null, filter.journalEntryId ?? null];
    const rows: Array<Record<string, unknown>> = await manager.query(
      `${scope} SELECT * FROM source ORDER BY "date" DESC, "entry_number" DESC NULLS LAST LIMIT $7 OFFSET $8`,
      [...params, paging.take, paging.skip],
    );
    const [{ total }] = await manager.query<{ total: number }[]>(`${scope} SELECT COUNT(*)::int AS total FROM source`, params);
    return toPage(
      rows.map((row) => ({
        kind: row['bill_id'] ? 'VENDOR_BILL' : 'JOURNAL_ENTRY',
        id: String(row['bill_id'] ?? row['entry_id']),
        journalEntryId: String(row['entry_id']),
        entryNumber: (row['entry_number'] as string | null) ?? null,
        date: toIsoDate(row['date'] as string | Date),
        reference: ((row['supplier_invoice_number'] ?? row['supplier_fiscal_number'] ?? row['description']) as string | null) ?? null,
        supplier: (row['supplier'] as string | null) ?? null,
        accountId: String(row['account_id']),
        accountCode: String(row['account_code']),
        accountName: row['account_name'] as LocalizedName,
        debited: amount(row['debited']),
        registered: amount(row['registered']),
        available: amount(row['available']),
      })),
      Number(total),
      paging,
    );
  }

  /**
   * The register against the ledger on `asOf`, account by account — every asset, accumulated
   * depreciation and impairment account the register or its categories use: what the register
   * holds there that day (the assets acquired and not disposed of, with what was added to them,
   * charged and impaired by then), what the ledger says, the difference, and what explains it to
   * the cent — the register's costs with no source in the ledger that day, and the ledger's
   * movements with no asset behind them. Those two are listed apart, by page.
   */
  async reconciliation(organizationId: string, asOf: IsoDate): Promise<ReconciliationReport> {
    const manager = this.db.manager;
    const ledgerId = await this.defaultLedgerId(manager, organizationId);
    const scope = await this.accountScope(manager, organizationId);
    const counts = { unlinkedAssets: 0, untracedPostings: 0 };
    if (scope.length === 0) return { asOf, accounts: [], totals: { register: 0, ledger: 0, difference: 0, untraced: 0, unlinked: 0 }, counts };
    const accountIds = scope.map((account) => account.id);

    // The register, in debit terms: each standing asset's capitalizations on its asset account, and
    // what revaluations moved its cost by; its accumulated depreciation — the opening and every
    // charge in the ledger by the day, less what revaluations eliminated — on its accumulated
    // account; its impairment on the account each event credited; its revaluation surplus — the
    // asset gone or not: a class may keep it in equity — on its account; and what of any of them has
    // no source in the ledger that day.
    const registerRows: Array<{ account_id: string; assets: number; register: string; unlinked: string }> = await manager.query(
      `${ASSETS_AS_OF}
       SELECT x.account_id, (COUNT(DISTINCT x.asset_id) FILTER (WHERE x.standing))::int AS assets,
              COALESCE(SUM(x.register), 0) AS register, COALESCE(SUM(x.unlinked), 0) AS unlinked
         FROM (
           SELECT c.account_id, c.asset_id, c.standing,
                  CASE WHEN c.standing THEN c.amount ELSE 0 END AS register,
                  CASE WHEN c.unlinked_reason IS NOT NULL THEN c.amount ELSE 0 END AS unlinked
             FROM classified c WHERE c.account_id IS NOT NULL
           UNION ALL
           SELECT a."accumulated_depreciation_account_id", a."id", a.standing,
                  CASE WHEN a.standing THEN -(a."opening_accumulated_depreciation" + COALESCE(ch.amount, 0) + COALESCE(rv.charged_on_leaving, 0) - COALESCE(rv.accumulated_eliminated, 0)) ELSE 0 END,
                  CASE WHEN own.unlinked_reason IS NOT NULL THEN -a."opening_accumulated_depreciation" ELSE 0 END
             FROM held a
             LEFT JOIN charged ch ON ch."fixed_asset_id" = a."id"
             LEFT JOIN (SELECT "fixed_asset_id", SUM(accumulated_eliminated) AS accumulated_eliminated, SUM(charged_on_leaving) AS charged_on_leaving
                          FROM revalued GROUP BY "fixed_asset_id") rv
               ON rv."fixed_asset_id" = a."id"
             LEFT JOIN classified own ON own.asset_id = a."id" AND own.kind = 'ASSET'
            WHERE a."accumulated_depreciation_account_id" IS NOT NULL
           UNION ALL
           SELECT i."account_id", i."fixed_asset_id", a.standing, CASE WHEN a.standing THEN -i.amount ELSE 0 END, 0
             FROM impaired i JOIN held a ON a."id" = i."fixed_asset_id"
           UNION ALL
           SELECT r."account_id", r."fixed_asset_id", a.standing, CASE WHEN a.standing THEN r.cost_change ELSE 0 END, 0
             FROM revalued r JOIN held a ON a."id" = r."fixed_asset_id"
           UNION ALL
           SELECT su."account_id", su."fixed_asset_id", a.standing, -su.amount, 0
             FROM surplus su JOIN held a ON a."id" = su."fixed_asset_id"
            WHERE su."account_id" IS NOT NULL
         ) x
        GROUP BY x.account_id`,
      [organizationId, asOf],
    );
    // The ledger, in debit terms: each account's balance, and what of it no asset is behind.
    const ledgerRows: Array<{ account_id: string; balance: string; untraced: string }> = await manager.query(
      `${MOVEMENT_AS_OF} SELECT "account_id", SUM(net) AS balance, SUM(amount) AS untraced FROM untraced GROUP BY "account_id"`,
      [organizationId, asOf, ledgerId, accountIds],
    );
    const [{ untracedCount }] = await manager.query<{ untracedCount: number }[]>(
      `${MOVEMENT_AS_OF} SELECT COUNT(*)::int AS "untracedCount" FROM untraced WHERE ${LISTED}`,
      [organizationId, asOf, ledgerId, accountIds],
    );
    const [{ unlinkedCount }] = await manager.query<{ unlinkedCount: number }[]>(
      `${ASSETS_AS_OF} SELECT COUNT(*)::int AS "unlinkedCount" FROM classified WHERE unlinked_reason IS NOT NULL`,
      [organizationId, asOf],
    );
    counts.untracedPostings = Number(untracedCount);
    counts.unlinkedAssets = Number(unlinkedCount);

    const registerOf = new Map(registerRows.map((row) => [row.account_id, row]));
    const ledgerOf = new Map(ledgerRows.map((row) => [row.account_id, row]));
    const totals = { register: 0, ledger: 0, untraced: 0, unlinked: 0 };
    const accounts: ReconciliationAccount[] = [];
    for (const account of scope) {
      const registerRow = registerOf.get(account.id);
      const ledgerRow = ledgerOf.get(account.id);
      const debit = {
        register: toCents(Number(registerRow?.register ?? 0)),
        ledger: toCents(Number(ledgerRow?.balance ?? 0)),
        untraced: toCents(Number(ledgerRow?.untraced ?? 0)),
        unlinked: toCents(Number(registerRow?.unlinked ?? 0)),
      };
      const assets = Number(registerRow?.assets ?? 0);
      // An account the register uses but nothing reached, nor stands on, says nothing.
      if (assets === 0 && Object.values(debit).every((cents) => cents === 0)) continue;
      totals.register += debit.register;
      totals.ledger += debit.ledger;
      totals.untraced += debit.untraced;
      totals.unlinked += debit.unlinked;
      const sign = creditRole(account.role) ? -1 : 1;
      accounts.push({
        accountId: account.id,
        code: account.code,
        name: account.name,
        role: account.role,
        assets,
        register: fromCents(sign * debit.register),
        ledger: fromCents(sign * debit.ledger),
        difference: fromCents(sign * (debit.ledger - debit.register)),
        untraced: fromCents(sign * debit.untraced),
        unlinked: fromCents(sign * debit.unlinked),
      });
    }
    const order: Record<ReconciliationRole, number> = { COST: 0, BOTH: 1, ACCUMULATED: 2, IMPAIRMENT: 3, SURPLUS: 4 };
    accounts.sort((a, b) => order[a.role] - order[b.role] || a.code.localeCompare(b.code));
    return {
      asOf,
      accounts,
      totals: {
        register: fromCents(totals.register),
        ledger: fromCents(totals.ledger),
        difference: fromCents(totals.ledger - totals.register),
        untraced: fromCents(totals.untraced),
        unlinked: fromCents(totals.unlinked),
      },
      counts,
    };
  }

  /**
   * The costs not in the ledger on `asOf` — of assets held still, or disposed of since —, each
   * with why: never linked, its source not posted or reversed by then, or posted later. An asset's
   * own cost and each addition to it are listed apart: each came in its own way.
   */
  async unlinkedAssets(organizationId: string, asOf: IsoDate, paging: Paging): Promise<Page<UnlinkedAsset>> {
    const manager = this.db.manager;
    const rows: Array<Record<string, unknown>> = await manager.query(
      `${ASSETS_AS_OF}
       SELECT c.asset_id, c."number", c."name", c.kind, c.event_id, c.date::text AS date, c.account_id, c.accumulated_account_id, c.amount,
              CASE WHEN c.kind = 'ASSET' THEN c.opening ELSE 0 END AS opening, c.unlinked_reason, c.entry_id, c."entry_number",
              c.entry_date::text AS entry_date, CASE WHEN NOT c.standing THEN c."disposal_date"::text END AS disposal_date
         FROM classified c WHERE c.unlinked_reason IS NOT NULL
        ORDER BY c."number", c.date, c.event_id NULLS FIRST LIMIT $3 OFFSET $4`,
      [organizationId, asOf, paging.take, paging.skip],
    );
    const [{ total }] = await manager.query<{ total: number }[]>(
      `${ASSETS_AS_OF} SELECT COUNT(*)::int AS total FROM classified WHERE unlinked_reason IS NOT NULL`,
      [organizationId, asOf],
    );
    return toPage(
      rows.map((row) => ({
        id: String(row['asset_id']),
        number: String(row['number']),
        name: String(row['name']),
        kind: row['kind'] as UnlinkedAsset['kind'],
        eventId: (row['event_id'] as string | null) ?? null,
        date: String(row['date']),
        accountId: (row['account_id'] as string | null) ?? null,
        accumulatedAccountId: (row['accumulated_account_id'] as string | null) ?? null,
        cost: amount(row['amount']),
        openingAccumulated: amount(row['opening']),
        reason: row['unlinked_reason'] as UnlinkedReason,
        entryId: (row['entry_id'] as string | null) ?? null,
        entryNumber: (row['entry_number'] as string | null) ?? null,
        entryDate: (row['entry_date'] as string | null) ?? null,
        disposalDate: (row['disposal_date'] as string | null) ?? null,
      })),
      Number(total),
      paging,
    );
  }

  /**
   * What the ledger moved on the register's accounts by `asOf` with no asset behind it, newest
   * first: a purchase not registered yet, what is left of one registered in part, a posting nobody
   * registered. An entry reversed by then and its reversal cancel, and neither is listed.
   */
  async untracedPostings(organizationId: string, asOf: IsoDate, paging: Paging): Promise<Page<UntracedPosting>> {
    const manager = this.db.manager;
    const scope = await this.accountScope(manager, organizationId);
    if (scope.length === 0) return toPage([], 0, paging);
    const ledgerId = await this.defaultLedgerId(manager, organizationId);
    const params = [organizationId, asOf, ledgerId, scope.map((account) => account.id)];
    const rows: Array<Record<string, unknown>> = await manager.query(
      `${MOVEMENT_AS_OF} SELECT * FROM untraced WHERE ${LISTED} ORDER BY "date" DESC, "entry_number" DESC NULLS LAST, "entry_id", "account_id" LIMIT $5 OFFSET $6`,
      [...params, paging.take, paging.skip],
    );
    const [{ total }] = await manager.query<{ total: number }[]>(`${MOVEMENT_AS_OF} SELECT COUNT(*)::int AS total FROM untraced WHERE ${LISTED}`, params);
    const signOf = new Map(scope.map((account) => [account.id, creditRole(account.role) ? -1 : 1]));
    return toPage(
      rows.map((row) => ({
        entryId: String(row['entry_id']),
        entryNumber: (row['entry_number'] as string | null) ?? null,
        date: toIsoDate(row['date'] as string | Date),
        description: String(row['description'] ?? ''),
        accountId: String(row['account_id']),
        amount: amount((signOf.get(String(row['account_id'])) ?? 1) * Number(row['amount'])),
      })),
      Number(total),
      paging,
    );
  }

  /**
   * The accounts the register keeps — those its assets, their events and its categories use — with
   * what each keeps: an account used for cost and for a contra account both is one row, in debit
   * terms.
   */
  private async accountScope(
    manager: EntityManager,
    organizationId: string,
  ): Promise<Array<{ id: string; code: string; name: LocalizedName; role: ReconciliationRole }>> {
    const rows: Array<{
      id: string;
      code: string;
      name: LocalizedName;
      for_cost: boolean;
      for_accumulated: boolean;
      for_impairment: boolean;
      for_surplus: boolean;
    }> =
      await manager.query(
        `SELECT a."id", a."code", a."name",
                bool_or(x.role = 'COST') AS for_cost, bool_or(x.role = 'ACCUMULATED') AS for_accumulated, bool_or(x.role = 'IMPAIRMENT') AS for_impairment,
                bool_or(x.role = 'SURPLUS') AS for_surplus
           FROM (
             SELECT "asset_account_id" AS account_id, 'COST' AS role FROM "fixed_asset" WHERE "organization_id" = $1
             UNION ALL SELECT "accumulated_depreciation_account_id", 'ACCUMULATED' FROM "fixed_asset" WHERE "organization_id" = $1
             UNION ALL SELECT "impairment_account_id", 'IMPAIRMENT' FROM "fixed_asset" WHERE "organization_id" = $1
             UNION ALL SELECT "asset_account_id", 'COST' FROM "fixed_asset_categories" WHERE "organization_id" = $1
             UNION ALL SELECT "accumulated_depreciation_account_id", 'ACCUMULATED' FROM "fixed_asset_categories" WHERE "organization_id" = $1
             UNION ALL SELECT "impairment_account_id", 'IMPAIRMENT' FROM "fixed_asset_categories" WHERE "organization_id" = $1
             UNION ALL SELECT "account_id", CASE WHEN "type" IN ('IMPAIRMENT', 'IMPAIRMENT_REVERSAL') THEN 'IMPAIRMENT' ELSE 'COST' END
                         FROM "fixed_asset_events" WHERE "organization_id" = $1
             UNION ALL SELECT "revaluation_surplus_account_id", 'SURPLUS' FROM "fixed_asset_categories" WHERE "organization_id" = $1
             UNION ALL SELECT "surplus_account_id", 'SURPLUS' FROM "fixed_asset_events" WHERE "organization_id" = $1
           ) x
           JOIN "accounts" a ON a."id" = x.account_id
          GROUP BY a."id", a."code", a."name"`,
        [organizationId],
      );
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      role: row.for_surplus
        ? 'SURPLUS'
        : row.for_cost && (row.for_accumulated || row.for_impairment)
          ? 'BOTH'
          : row.for_cost
            ? 'COST'
            : row.for_accumulated
              ? 'ACCUMULATED'
              : 'IMPAIRMENT',
    }));
  }

  /** The acquisition, posted by the register: `cost` in, the opening depreciation with it, the rest against `offsetAccountId`. */
  private async postAcquisition(
    manager: EntityManager,
    asset: FixedAsset,
    cost: number,
    offsetAccountId: string,
    date: IsoDate,
    actorUserId: string | null,
    previousEntryId: string | null,
  ) {
    const organizationId = asset.organizationId;
    if (!asset.assetAccountId) throw new BadRequestError('fixed_assets.accounts_required');
    const opening = roundAmount(asset.openingAccumulatedDepreciation);
    if (opening > 0 && !asset.accumulatedDepreciationAccountId) throw new BadRequestError('fixed_assets.accounts_required');
    const ledger = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
    if (!ledger) throw new BadRequestError('fixed_assets.no_default_ledger_has_configured_organization');
    const journal = await this.journalLookup.requireByCode(organizationId, SYSTEM_JOURNALS.fixedAssets.code, manager);
    const label = `${asset.number} ${asset.name}`;
    const words = await this.narrative.describeAll(manager, organizationId, {
      header: { key: 'ledger.fixed_asset.acquisition_entry', params: { asset: label } },
      cost: { key: 'ledger.fixed_asset.acquisition_cost', params: { asset: label } },
      accumulated: { key: 'ledger.fixed_asset.acquisition_accumulated', params: { asset: label } },
      offset: { key: 'ledger.fixed_asset.acquisition_offset', params: { asset: label } },
    });
    const acquired = toIsoDate(asset.acquisitionDate);
    const line = (accountId: string, debit: number, credit: number, text: LedgerText, originDate?: string): CreateJournalEntryLineDto => ({
      accountId,
      debit,
      credit,
      ...narrated(text),
      ...(originDate ? { originDate } : {}),
      valuations: [{ ledgerId: ledger.id, debit, credit }],
    });
    // Bought in another currency, the asset's line keeps what it cost in it and at which rate; so does
    // the offset when its account is in that currency — a dollar bank takes dollar lines only.
    const bought = asset.transactionCurrency
      ? { currencyCode: asset.transactionCurrency, amount: roundAmount(Number(asset.transactionAmount)), exchangeRate: roundAmount(Number(asset.transactionRate), 6) }
      : null;
    const offsetInForeign = await this.offsetInTransactionCurrency(manager, organizationId, offsetAccountId, bought?.currencyCode ?? null, opening);
    const lines: CreateJournalEntryLineDto[] = [
      {
        ...line(asset.assetAccountId, roundAmount(cost), 0, words.cost, acquired),
        ...(bought ? { currencyCode: bought.currencyCode, foreignCurrencyDebit: bought.amount, exchangeRate: bought.exchangeRate } : {}),
      },
    ];
    if (opening > 0 && asset.accumulatedDepreciationAccountId) {
      lines.push(line(asset.accumulatedDepreciationAccountId, 0, opening, words.accumulated, acquired));
    }
    const net = roundAmount(cost - opening);
    if (net > 0) {
      lines.push({
        ...line(offsetAccountId, 0, net, words.offset),
        ...(bought && offsetInForeign ? { currencyCode: bought.currencyCode, foreignCurrencyCredit: bought.amount, exchangeRate: bought.exchangeRate } : {}),
      });
    }
    return this.assetPosting.createWithManager(
      manager,
      { date, ...narrated(words.header), journalId: journal.id, lines } as CreateJournalEntryDto,
      organizationId,
      // A document of the register: locked in the journal, leading back to the asset.
      { actorUserId, systemReason: REGISTER_REASON.acquisition, idempotencyKey: `fixed-asset-acquisition:${asset.id}:${previousEntryId ?? 'first'}` },
    );
  }

  /**
   * Whether the account a purchase posted here is offset to takes it in the purchase's currency —
   * a dollar bank for an asset bought in dollars. An account locked to another foreign currency is
   * refused; so is a foreign one for an asset that arrives with depreciation already accumulated,
   * whose net is not an amount of the purchase.
   */
  async offsetInTransactionCurrency(
    manager: EntityManager,
    organizationId: string,
    offsetAccountId: string,
    transactionCurrency: string | null,
    opening = 0,
  ): Promise<boolean> {
    const offsetCurrency = await this.accountCurrency(manager, organizationId, offsetAccountId);
    const base = await this.baseCurrency(manager, organizationId);
    if (offsetCurrency === null || offsetCurrency === base) return false;
    if (offsetCurrency !== transactionCurrency) {
      throw new BadRequestError('fixed_assets.offset_account_currency', {
        code: await this.accountCode(manager, offsetAccountId),
        currency: offsetCurrency,
        transactionCurrency: transactionCurrency ?? base,
      });
    }
    if (toCents(opening) > 0) {
      throw new BadRequestError('fixed_assets.transaction_currency_opening_offset', { code: await this.accountCode(manager, offsetAccountId), currency: offsetCurrency });
    }
    return true;
  }

  /** The currency an account is locked to, if any. */
  async accountCurrency(manager: EntityManager, organizationId: string, accountId: string): Promise<string | null> {
    const [account] = await manager.query<Array<{ currency: string | null }>>(`SELECT "currency" FROM "accounts" WHERE "id" = $1 AND "organization_id" = $2`, [
      accountId,
      organizationId,
    ]);
    return account?.currency ? account.currency.toUpperCase() : null;
  }

  private async accountCode(manager: EntityManager, accountId: string): Promise<string> {
    const [account] = await manager.query<Array<{ code: string }>>(`SELECT "code" FROM "accounts" WHERE "id" = $1`, [accountId]);
    return account?.code ?? '';
  }

  private async billOf(
    manager: EntityManager,
    organizationId: string,
    billId: string,
  ): Promise<{ id: string; status: string; journalEntryId: string | null; label: string } | null> {
    const [bill] = await manager.query<Array<{ id: string; status: string; journal_entry_id: string | null; reference: string | null; supplier: string | null }>>(
      `SELECT b."id", b."status", b."journal_entry_id", COALESCE(b."supplier_invoice_number", b."supplier_fiscal_number") AS reference, s."name" AS supplier
         FROM "vendor_bills" b LEFT JOIN "suppliers" s ON s."id" = b."vendor_id"
        WHERE b."id" = $1 AND b."organization_id" = $2`,
      [billId, organizationId],
    );
    if (!bill) return null;
    const label = [bill.supplier, bill.reference].filter(Boolean).join(' · ') || bill.id.slice(0, 8);
    return { id: bill.id, status: bill.status, journalEntryId: bill.journal_entry_id, label };
  }

  private async entryOf(
    manager: EntityManager,
    organizationId: string,
    entryId: string,
  ): Promise<{ id: string; entryNumber: string | null; inLedger: boolean; isReversed: boolean; systemReason: string | null } | null> {
    const [entry] = await manager.query<Array<{ id: string; entry_number: string | null; in_ledger: boolean; is_reversed: boolean; system_reason: string | null }>>(
      `SELECT "id", "entry_number", "status" IN ${LEDGER_STATUSES_SQL} AS in_ledger, "is_reversed", "system_reason"
         FROM "journal_entries" WHERE "id" = $1 AND "organization_id" = $2`,
      [entryId, organizationId],
    );
    return entry
      ? { id: entry.id, entryNumber: entry.entry_number, inLedger: entry.in_ledger, isReversed: entry.is_reversed, systemReason: entry.system_reason }
      : null;
  }

  private async defaultLedgerId(manager: EntityManager, organizationId: string): Promise<string> {
    const ledger = await manager.findOne(Ledger, { where: { organizationId, isDefault: true }, select: ['id'] });
    if (!ledger) throw new BadRequestError('fixed_assets.no_default_ledger_has_configured_organization');
    return ledger.id;
  }

  private async isPostable(manager: EntityManager, organizationId: string, date: IsoDate): Promise<boolean> {
    try {
      await resolvePostingPeriod(manager, organizationId, date, ModuleSlug.GL);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * The accounts a fixed asset's cost lives in: those the register and its categories use, and every
 * postable non-current asset account of debit nature — where a purchase of one is booked.
 */
const COST_ACCOUNTS_SQL = `
  SELECT a."id" FROM "accounts" a
   WHERE a."organization_id" = $1 AND (
         a."id" IN (SELECT "asset_account_id" FROM "fixed_asset" WHERE "organization_id" = $1 AND "asset_account_id" IS NOT NULL)
      OR a."id" IN (SELECT "asset_account_id" FROM "fixed_asset_categories" WHERE "organization_id" = $1 AND "asset_account_id" IS NOT NULL)
      OR (a."type" = 'ASSET' AND a."category" = 'NON_CURRENT_ASSET' AND a."nature" = 'DEBIT' AND a."isPostable" AND a."isActive"))`;

/**
 * Every cost that entered the register, with what brought it into the ledger (`$1` the company):
 * each asset's own — its cost less what later additions brought and revaluations and parts leaving moved — and each
 * addition not voided, for its own amount (FINB-16). `entry_id` is the entry it names: the bill's, the entry itself, or the
 * acquisition or the addition the register posted. With `byDay`, only what was capitalized by `$2`.
 */
function capitalizationsSql(byDay: boolean): string {
  return `
    SELECT fa."id" AS asset_id, NULL::uuid AS event_id, 'ASSET' AS kind, fa."acquisition_date" AS date,
           fa."cost" - COALESCE(ad.total, 0) AS amount, fa."opening_accumulated_depreciation" AS opening,
           fa."capitalization_method" AS method,
           CASE WHEN fa."capitalization_method" = 'VENDOR_BILL' THEN b."journal_entry_id" ELSE fa."capitalization_entry_id" END AS entry_id,
           fa."asset_account_id" AS account_id, fa."accumulated_depreciation_account_id" AS accumulated_account_id
      FROM "fixed_asset" fa
      LEFT JOIN "vendor_bills" b ON b."id" = fa."vendor_bill_id" AND fa."capitalization_method" = 'VENDOR_BILL'
      LEFT JOIN (SELECT "fixed_asset_id", SUM(CASE "type" WHEN 'ADDITION' THEN "amount" ELSE "cost_change" END) AS total FROM "fixed_asset_events"
                  WHERE "organization_id" = $1 AND "type" IN ('ADDITION', 'REVALUATION', 'PARTIAL_DISPOSAL') AND "voided_at" IS NULL GROUP BY "fixed_asset_id") ad
        ON ad."fixed_asset_id" = fa."id"
     WHERE fa."organization_id" = $1${byDay ? ` AND fa."acquisition_date" <= $2::date` : ''}
    UNION ALL
    SELECT e."fixed_asset_id", e."id", 'ADDITION', e."date", e."amount", 0, e."capitalization_method",
           CASE e."capitalization_method" WHEN 'VENDOR_BILL' THEN eb."journal_entry_id" WHEN 'JOURNAL_ENTRY' THEN e."source_entry_id" ELSE e."journal_entry_id" END,
           e."account_id", fa."accumulated_depreciation_account_id"
      FROM "fixed_asset_events" e
      JOIN "fixed_asset" fa ON fa."id" = e."fixed_asset_id"
      LEFT JOIN "vendor_bills" eb ON eb."id" = e."vendor_bill_id"
     WHERE e."organization_id" = $1 AND e."type" = 'ADDITION' AND e."voided_at" IS NULL${byDay ? ` AND e."date" <= $2::date` : ''}`;
}

/**
 * The register on `$2` (`$1` the company). `held`: every asset acquired by then, `standing` if not
 * disposed of. `classified`: each of their capitalizations — the asset's own, each addition — with
 * the entry it names and, when that source is not in the ledger that day, why. `charged`: each
 * asset's depreciation in the ledger by then, on its entries' dates — a month charged before its
 * bill arrived counts from its month. `impaired`: its impairment by then, net of reversals and of
 * what revaluations eliminated or parts took, on the account each event credited. `revalued`: what
 * revaluations and parts leaving by then moved its cost by, on the asset account, eliminated of its
 * depreciation, and charged for a part's last days. `surplus`: its
 * revaluation surplus by then, on its account — what events credited or debited, less what its
 * months and its disposal moved to retained earnings.
 */
const ASSETS_AS_OF = `
  WITH held AS (
    SELECT fa."id", fa."number", fa."name", fa."disposal_date", fa."asset_account_id", fa."accumulated_depreciation_account_id",
           fa."opening_accumulated_depreciation", (fa."disposal_date" IS NULL OR fa."disposal_date" > $2::date) AS standing
      FROM "fixed_asset" fa
     WHERE fa."organization_id" = $1 AND fa."acquisition_date" <= $2::date
  ),
  classified AS (
    SELECT c.*, h."number", h."name", h.standing, h."disposal_date", je."entry_number", je."date" AS entry_date,
           CASE
             WHEN c.method = 'UNLINKED' THEN 'NEVER_LINKED'
             WHEN c.entry_id IS NULL OR je."id" IS NULL OR je."status" NOT IN ${LEDGER_STATUSES_SQL} THEN 'SOURCE_NOT_POSTED'
             WHEN EXISTS (SELECT 1 FROM "journal_entries" r
                           WHERE r."reverses_entry_id" = c.entry_id AND r."date" <= $2::date AND r."status" IN ${LEDGER_STATUSES_SQL}) THEN 'SOURCE_REVERSED'
             WHEN je."date" > $2::date THEN 'SOURCE_LATER'
           END AS unlinked_reason
      FROM (${capitalizationsSql(true)}) c
      JOIN held h ON h."id" = c.asset_id
      LEFT JOIN "journal_entries" je ON je."id" = c.entry_id
  ),
  charged AS (
    SELECT d."fixed_asset_id", SUM(d."amount") AS amount
      FROM "fixed_asset_depreciations" d
      JOIN "journal_entries" e ON e."id" = d."journal_entry_id"
     WHERE d."organization_id" = $1 AND e."date" <= $2::date AND e."status" IN ${LEDGER_STATUSES_SQL}
     GROUP BY d."fixed_asset_id"
  ),
  impaired AS (
    SELECT x."fixed_asset_id", x."account_id", SUM(x.amount) AS amount FROM (
      SELECT e."fixed_asset_id", e."account_id", CASE e."type" WHEN 'IMPAIRMENT' THEN e."amount" ELSE -e."amount" END AS amount
        FROM "fixed_asset_events" e
       WHERE e."organization_id" = $1 AND e."type" IN ('IMPAIRMENT', 'IMPAIRMENT_REVERSAL') AND e."voided_at" IS NULL AND e."date" <= $2::date
      UNION ALL
      -- Eliminated against the cost by a revaluation (IAS 16.35(b)), or gone with a part, from the account it stood on.
      SELECT e."fixed_asset_id", COALESCE(fa."impairment_account_id", fa."accumulated_depreciation_account_id"), -e."impairment_eliminated"
        FROM "fixed_asset_events" e JOIN "fixed_asset" fa ON fa."id" = e."fixed_asset_id"
       WHERE e."organization_id" = $1 AND e."type" IN ('REVALUATION', 'PARTIAL_DISPOSAL') AND e."voided_at" IS NULL AND e."date" <= $2::date AND e."impairment_eliminated" <> 0
    ) x
     GROUP BY x."fixed_asset_id", x."account_id"
  ),
  revalued AS (
    SELECT e."fixed_asset_id", e."account_id", SUM(e."cost_change") AS cost_change, SUM(e."accumulated_eliminated") AS accumulated_eliminated,
           SUM(e."depreciation_charged") AS charged_on_leaving
      FROM "fixed_asset_events" e
     WHERE e."organization_id" = $1 AND e."type" IN ('REVALUATION', 'PARTIAL_DISPOSAL') AND e."voided_at" IS NULL AND e."date" <= $2::date
     GROUP BY e."fixed_asset_id", e."account_id"
  ),
  surplus AS (
    SELECT x."fixed_asset_id", x."account_id", SUM(x.amount) AS amount FROM (
      SELECT e."fixed_asset_id", e."surplus_account_id" AS account_id, e."surplus_change" AS amount
        FROM "fixed_asset_events" e
       WHERE e."organization_id" = $1 AND e."voided_at" IS NULL AND e."date" <= $2::date AND e."surplus_change" <> 0
      UNION ALL
      -- What left it went from the account its revaluations credited: an asset's surplus has one.
      SELECT d."fixed_asset_id", acct."surplus_account_id", -d."surplus_transfer"
        FROM "fixed_asset_depreciations" d
        JOIN "journal_entries" je ON je."id" = d."journal_entry_id"
        JOIN LATERAL (SELECT r."surplus_account_id" FROM "fixed_asset_events" r
                       WHERE r."fixed_asset_id" = d."fixed_asset_id" AND r."type" = 'REVALUATION' AND r."voided_at" IS NULL
                       ORDER BY r."date" DESC, r."created_at" DESC LIMIT 1) acct ON true
       WHERE d."organization_id" = $1 AND d."surplus_transfer" <> 0 AND je."date" <= $2::date AND je."status" IN ${LEDGER_STATUSES_SQL}
      UNION ALL
      SELECT fa."id", acct."surplus_account_id", -fa."disposal_surplus_transfer"
        FROM "fixed_asset" fa
        JOIN LATERAL (SELECT r."surplus_account_id" FROM "fixed_asset_events" r
                       WHERE r."fixed_asset_id" = fa."id" AND r."type" = 'REVALUATION' AND r."voided_at" IS NULL
                       ORDER BY r."date" DESC, r."created_at" DESC LIMIT 1) acct ON true
       WHERE fa."organization_id" = $1 AND fa."disposal_surplus_transfer" <> 0 AND fa."disposal_date" <= $2::date
    ) x
     GROUP BY x."fixed_asset_id", x."account_id"
  )`;

/**
 * The ledger on the register's accounts (`$4`) by `$2`, in the default ledger (`$3`), entry by
 * entry and account by account, in debit terms — and what of each no asset is behind (`amount`):
 *
 *  - the register's own accounting is traced by construction: each asset's current acquisition,
 *    its events not voided, its disposal, its depreciation runs, and the reversal of any of them;
 *  - a bill or an entry still in the ledger is traced for what was capitalized from it by then —
 *    an asset's cost or an addition's on the asset account, an asset's opening depreciation on the
 *    accumulated one;
 *  - an entry reversed by then is nobody's source: it and its reversal cancel;
 *  - anything else — an acquisition replaced since, an event voided, a purchase nobody registered —
 *    is untraced.
 */
const MOVEMENT_AS_OF = `
  WITH lines AS (
    SELECT e."id" AS entry_id, e."entry_number", e."date", e."description", e."reverses_entry_id", e."system_reason",
           o."system_reason" AS reversed_reason, l."account_id", SUM(v."debit" - v."credit") AS net
      FROM "journal_entries" e
      LEFT JOIN "journal_entries" o ON o."id" = e."reverses_entry_id"
      JOIN "journal_entry_lines" l ON l."journal_entry_id" = e."id"
      JOIN "journal_entry_line_valuations" v ON v."journal_entry_line_id" = l."id" AND v."ledger_id" = $3
     WHERE e."organization_id" = $1 AND e."status" IN ${LEDGER_STATUSES_SQL} AND e."date" <= $2::date
       AND l."account_id" = ANY($4::uuid[])
     GROUP BY e."id", o."system_reason", l."account_id"
  ),
  reversed AS (
    SELECT DISTINCT r."reverses_entry_id" AS "id" FROM "journal_entries" r
     WHERE r."organization_id" = $1 AND r."reverses_entry_id" IN (SELECT entry_id FROM lines)
       AND r."date" <= $2::date AND r."status" IN ${LEDGER_STATUSES_SQL}
  ),
  posted_by_register AS (
    SELECT fa."capitalization_entry_id" AS "id" FROM "fixed_asset" fa
     WHERE fa."organization_id" = $1 AND fa."capitalization_method" = 'POSTED' AND fa."capitalization_entry_id" IS NOT NULL
    UNION
    SELECT e."journal_entry_id" FROM "fixed_asset_events" e
     WHERE e."organization_id" = $1 AND e."voided_at" IS NULL AND e."journal_entry_id" IS NOT NULL
  ),
  registered AS (
    SELECT x.entry_id, x.account_id, SUM(x.amount) AS amount FROM (
      SELECT c.entry_id, c.account_id, c.amount FROM (${capitalizationsSql(true)}) c WHERE c.method IN ('VENDOR_BILL', 'JOURNAL_ENTRY')
      UNION ALL
      SELECT c.entry_id, c.accumulated_account_id, -c.opening FROM (${capitalizationsSql(true)}) c
       WHERE c.method IN ('VENDOR_BILL', 'JOURNAL_ENTRY') AND c.kind = 'ASSET' AND c.opening <> 0
    ) x
     WHERE x.entry_id IS NOT NULL AND x.account_id IS NOT NULL
     GROUP BY x.entry_id, x.account_id
  ),
  untraced AS (
    SELECT l.*,
           CASE
             WHEN l."system_reason" IN ${TRACED_REASONS_SQL} OR l.reversed_reason IN ${TRACED_REASONS_SQL} THEN 0
             WHEN l.entry_id IN (SELECT "id" FROM posted_by_register) OR l."reverses_entry_id" IN (SELECT "id" FROM posted_by_register) THEN 0
             WHEN l.entry_id IN (SELECT "id" FROM reversed) THEN l.net
             ELSE l.net - COALESCE(r.amount, 0)
           END AS amount
      FROM lines l
      LEFT JOIN registered r ON r.entry_id = l.entry_id AND r.account_id = l.account_id
  )`;

/**
 * Listed: what no asset is behind. An entry reversed by the day and its reversal cancel to the
 * cent, and neither is listed — listed, they would read as two movements nobody explained.
 */
const LISTED = `abs(untraced.amount) > 0.004 AND untraced."reverses_entry_id" IS NULL AND untraced.entry_id NOT IN (SELECT "id" FROM reversed)`;

/** A role whose account keeps a credit balance: shown as it reads, the register's debits turned round. */
function creditRole(role: ReconciliationRole): boolean {
  return role === 'ACCUMULATED' || role === 'IMPAIRMENT' || role === 'SURPLUS';
}

function amount(value: unknown): number {
  return roundAmount(Number(value ?? 0)) || 0;
}

/** An amount from its cents, a credit shown as a debit's opposite never reading «-0». */
function fromCents(cents: number): number {
  return cents / 100 || 0;
}
