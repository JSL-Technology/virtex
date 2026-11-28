import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { FixedAsset, FixedAssetStatus } from './entities/fixed-asset.entity';
import { FixedAssetEvent, FixedAssetEventCapitalization, FixedAssetEventType } from './entities/fixed-asset-event.entity';
import { AssetPostingService } from './asset-posting.service';
import { DepreciationService } from './depreciation.service';
import { TaxBookService } from './tax-book.service';
import { FixedAssetCapitalizationService } from './capitalization.service';
import { assertPostableAccount } from './fixed-asset-accounts';
import { chargesDue, type DepreciableAsset } from './depreciation-schedule';
import { REGISTER_REASON } from './register-reasons';
import { JournalLookupService } from '../journal-entries/services/journal-lookup.service';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { CreateJournalEntryDto, CreateJournalEntryLineDto } from '../journal-entries/dto/create-journal-entry.dto';
import { ModuleSlug } from '../journal-entries/accounting-posting.port';
import { Ledger } from '../accounting/entities/ledger.entity';
import { resolvePostingPeriod } from '../accounting/period-status';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';
import { LedgerText, narrated } from '../contracts/ledger-posting/ledger-text';
import { BadRequestError, ConflictError, NotFoundError } from '../i18n/localized.exception';
import { roundAmount, toCents } from '../common/money';
import { endOfMonthIso, previousDay, startOfMonthIso, toIsoDate, type IsoDate } from '../common/dates';

/** An event as a request states it (FINB-16). */
export interface RecordEventRequest {
  type: FixedAssetEventType;
  /** The day it happened: in a month not yet charged, the months before it charged. */
  date: string;
  /** Why: the record a reviewer reads. */
  reason: string;
  /** `ADDITION`: the later cost. */
  amount?: number;
  /** `ADDITION`: months it extends the useful life by. */
  lifeExtensionMonths?: number;
  /** `ADDITION`: whether its tax book's basis grows by it too — yes when it keeps an open one. */
  addToTaxBasis?: boolean;
  /** `ADDITION`: how its cost entered the ledger, as an acquisition's does (FINB-15). */
  capitalization?: { method: FixedAssetEventCapitalization; vendorBillId?: string; journalEntryId?: string; offsetAccountId?: string };
  /** `IMPAIRMENT` and its reversal: the recoverable amount measured (IAS 36.18). */
  recoverableAmount?: number;
  /** `IMPAIRMENT`: the residual value revised with it, when the recoverable amount is below it. */
  residualValue?: number;
  /** `IMPAIRMENT`: the loss account; its reversal: the income account. */
  counterAccountId?: string;
}

/** What an event will record, worked out the way recording it does. */
export interface EventAssessment {
  type: FixedAssetEventType;
  date: string;
  carryingBefore: number;
  amount: number;
  carryingAfter: number;
  costAfter: number;
  lifeAfter: number;
  residualAfter: number;
  impairmentAfter: number;
  /** A reversal: what the asset would carry had it never been impaired (IAS 36.117), and so the most it can write back. */
  carryingWithoutImpairment: number | null;
  reversalCap: number | null;
}

/** An event as the register shows it. */
export interface FixedAssetEventView {
  id: string;
  type: FixedAssetEventType;
  date: string;
  amount: number;
  recoverableAmount: number | null;
  lifeExtensionMonths: number;
  taxBasisIncrease: number;
  accountId: string;
  capitalizationMethod: FixedAssetEventCapitalization | null;
  vendorBillId: string | null;
  sourceEntryId: string | null;
  counterAccountId: string | null;
  journalEntryId: string | null;
  journalEntryNumber: string | null;
  costBefore: number;
  accumulatedBefore: number;
  impairmentBefore: number;
  residualBefore: number;
  residualAfter: number;
  lifeBefore: number;
  carryingAfter: number;
  reason: string;
  createdByUserId: string | null;
  createdAt: Date;
  voidedAt: Date | null;
  voidedByUserId: string | null;
  voidReason: string | null;
  voidJournalEntryId: string | null;
  voidJournalEntryNumber: string | null;
  /** The one that can be voided now: the latest standing, with nothing charged since its month. */
  voidable: boolean;
}

type Assessed = EventAssessment & {
  accountId: string;
  counterAccountId: string | null;
  source: { vendorBillId: string | null; sourceEntryId: string | null } | null;
  lifeExtensionMonths: number;
  addToTaxBasis: boolean;
};

/**
 * What happens to an asset's value after it is registered (audit 2026-11-07, FINB-16): a later cost
 * that is part of it (IAS 16.13), an impairment (IAS 36.59) and its reversal (IAS 36.117). Each is a
 * document of the register with the entry it posts, applied from the next month on: the depreciation
 * after it is charged on what is left, over what remains of the life.
 *
 * The register knew an asset's acquisition, its depreciation and its disposal, and nothing in
 * between: an improvement or a write-down could only be booked by hand beside a register that kept
 * valuing the asset as bought.
 */
@Injectable()
export class FixedAssetEventsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly assetPosting: AssetPostingService,
    private readonly journalLookup: JournalLookupService,
    private readonly depreciation: DepreciationService,
    private readonly taxBooks: TaxBookService,
    private readonly capitalization: FixedAssetCapitalizationService,
    private readonly narrative: LedgerNarrativeService,
  ) {}

  /** The asset's events, oldest first, each with its entry and whether it can be voided now. */
  async list(assetId: string, organizationId: string): Promise<FixedAssetEventView[]> {
    const manager = this.dataSource.manager;
    const asset = await this.requireAsset(manager, assetId, organizationId);
    const events = await manager.find(FixedAssetEvent, { where: { fixedAssetId: assetId, organizationId }, order: { date: 'ASC', createdAt: 'ASC' } });
    return this.views(manager, asset, events);
  }

  /** What an event would record, without recording it: what the form shows before it is saved. */
  async preview(assetId: string, request: RecordEventRequest, organizationId: string): Promise<EventAssessment> {
    const manager = this.dataSource.manager;
    const asset = await this.requireAsset(manager, assetId, organizationId);
    return publicAssessment(await this.assess(manager, asset, request));
  }

  /** Record an event: its entry posted, the asset revalued, its tax book's basis moved for an addition. */
  async record(assetId: string, request: RecordEventRequest, organizationId: string, actorUserId: string | null): Promise<FixedAssetEventView> {
    const eventId = await this.dataSource.transaction(async (manager) => {
      const asset = await manager.findOne(FixedAsset, { where: { id: assetId, organizationId }, lock: { mode: 'pessimistic_write' } });
      if (!asset) throw new NotFoundError('fixed_assets.fixed_asset_id_not_found', { id: assetId });
      const assessed = await this.assess(manager, asset, request);
      const id = randomUUID();
      const entryId = await this.post(manager, asset, id, assessed, request.reason.trim(), actorUserId);

      const before = {
        costBefore: roundAmount(asset.cost),
        accumulatedBefore: roundAmount(asset.accumulatedDepreciation),
        impairmentBefore: roundAmount(asset.accumulatedImpairment ?? 0),
        residualBefore: roundAmount(asset.residualValue),
        lifeBefore: asset.usefulLifeMonths,
      };
      Object.assign(asset, {
        cost: assessed.costAfter,
        usefulLifeMonths: assessed.lifeAfter,
        residualValue: assessed.residualAfter,
        accumulatedImpairment: assessed.impairmentAfter,
        bookValue: assessed.carryingAfter,
      });
      await manager.save(asset);

      let taxBasisIncrease = 0;
      if (assessed.type === FixedAssetEventType.ADDITION && assessed.addToTaxBasis) {
        const book = await this.taxBooks.bookOf(manager, asset.id, true);
        if (book && !book.closedOn) {
          await this.taxBooks.adjustBasis(manager, book, assessed.amount, asset.number);
          taxBasisIncrease = assessed.amount;
        }
      }

      await manager.insert(FixedAssetEvent, {
        id,
        organizationId,
        fixedAssetId: asset.id,
        type: assessed.type,
        date: assessed.date,
        amount: assessed.amount,
        recoverableAmount: assessed.type === FixedAssetEventType.ADDITION ? null : roundAmount(Number(request.recoverableAmount)),
        lifeExtensionMonths: assessed.lifeExtensionMonths,
        taxBasisIncrease,
        accountId: assessed.accountId,
        capitalizationMethod: assessed.type === FixedAssetEventType.ADDITION ? (request.capitalization?.method ?? null) : null,
        vendorBillId: assessed.source?.vendorBillId ?? null,
        sourceEntryId: assessed.source?.sourceEntryId ?? null,
        counterAccountId: assessed.counterAccountId,
        journalEntryId: entryId,
        ...before,
        residualAfter: assessed.residualAfter,
        carryingAfter: assessed.carryingAfter,
        reason: request.reason.trim(),
        createdByUserId: actorUserId,
      });
      return id;
    });
    return this.viewOf(assetId, eventId, organizationId);
  }

  /**
   * Void the latest event of an asset — while nothing was charged after its month: its entry is
   * reversed — on its own date while that month is open, today otherwise — and the asset goes back
   * to what it was valued on before it. An event is never edited.
   */
  async void(assetId: string, eventId: string, reason: string, organizationId: string, actorUserId: string | null): Promise<FixedAssetEventView> {
    await this.dataSource.transaction(async (manager) => {
      const asset = await manager.findOne(FixedAsset, { where: { id: assetId, organizationId }, lock: { mode: 'pessimistic_write' } });
      if (!asset) throw new NotFoundError('fixed_assets.fixed_asset_id_not_found', { id: assetId });
      const event = await manager.findOne(FixedAssetEvent, { where: { id: eventId, fixedAssetId: assetId, organizationId } });
      if (!event) throw new NotFoundError('fixed_assets.event_not_found', { id: eventId });
      if (event.voidedAt) throw new ConflictError('fixed_assets.event_already_voided', { number: asset.number });
      const why = reason?.trim();
      if (!why) throw new BadRequestError('fixed_assets.event_reason_required');
      if (asset.status !== FixedAssetStatus.IN_USE) throw new ConflictError('fixed_assets.event_asset_retired', { number: asset.number });
      const standing = await manager.find(FixedAssetEvent, {
        where: { fixedAssetId: assetId, organizationId, voidedAt: IsNull() },
        order: { date: 'ASC', createdAt: 'ASC' },
      });
      if (standing.at(-1)?.id !== event.id) throw new ConflictError('fixed_assets.event_not_latest', { number: asset.number });
      if (asset.depreciatedThrough && toIsoDate(asset.depreciatedThrough) >= endOfMonthIso(event.date)) {
        throw new ConflictError('fixed_assets.event_void_after_depreciation', { number: asset.number, through: toIsoDate(asset.depreciatedThrough) });
      }

      let voidEntryId: string | null = null;
      if (event.journalEntryId) {
        const label = `${asset.number} ${asset.name}`;
        const text = await this.narrative.describe(manager, organizationId, 'ledger.fixed_asset.event_voided', { asset: label, reason: why });
        const reversalDate = (await this.isPostable(manager, organizationId, event.date)) ? toIsoDate(event.date) : await organizationToday(manager, organizationId);
        const reversal = await this.assetPosting.reverse(manager, event.journalEntryId, organizationId, { reversalDate, reason: text.text }, {
          actorUserId,
          systemReason: REGISTER_REASON.event,
          idempotencyKey: `fixed-asset-event:${asset.id}:${event.id}:void`,
        });
        voidEntryId = reversal.id;
      }

      // Back by what the event moved: an estimate revised since stays revised.
      if (event.type === FixedAssetEventType.ADDITION) {
        asset.cost = roundAmount(asset.cost - event.amount);
        asset.usefulLifeMonths = Math.max(1, asset.usefulLifeMonths - event.lifeExtensionMonths);
        if (toCents(event.taxBasisIncrease) > 0) {
          const book = await this.taxBooks.bookOf(manager, asset.id, true);
          if (book && !book.closedOn) await this.taxBooks.adjustBasis(manager, book, -event.taxBasisIncrease, asset.number);
        }
      } else if (event.type === FixedAssetEventType.IMPAIRMENT) {
        asset.accumulatedImpairment = roundAmount((asset.accumulatedImpairment ?? 0) - event.amount);
        if (toCents(asset.residualValue) === toCents(event.residualAfter)) asset.residualValue = event.residualBefore;
      } else {
        asset.accumulatedImpairment = roundAmount((asset.accumulatedImpairment ?? 0) + event.amount);
      }
      asset.bookValue = roundAmount(asset.cost - asset.accumulatedDepreciation - (asset.accumulatedImpairment ?? 0));
      await manager.save(asset);
      await manager.update(
        FixedAssetEvent,
        { id: event.id, organizationId },
        { voidedAt: new Date(), voidedByUserId: actorUserId, voidReason: why, voidJournalEntryId: voidEntryId },
      );
    });
    return this.viewOf(assetId, eventId, organizationId);
  }

  /**
   * What an event will record, and whether it can: the checks recording it makes, and the figures
   * it leaves the asset at.
   */
  private async assess(manager: EntityManager, asset: FixedAsset, request: RecordEventRequest): Promise<Assessed> {
    const organizationId = asset.organizationId;
    if (asset.status !== FixedAssetStatus.IN_USE) throw new ConflictError('fixed_assets.event_asset_retired', { number: asset.number });
    if (!Object.values(FixedAssetEventType).includes(request.type)) throw new BadRequestError('fixed_assets.event_type_unknown');
    if (!request.reason?.trim()) throw new BadRequestError('fixed_assets.event_reason_required');
    const date = toIsoDate(request.date);
    const today = await organizationToday(manager, organizationId);
    if (date > today) throw new BadRequestError('fixed_assets.event_in_future', { today });
    const earliest = toIsoDate(request.type === FixedAssetEventType.ADDITION ? asset.acquisitionDate : asset.inServiceDate);
    if (date < earliest) throw new BadRequestError('fixed_assets.event_before_service', { date: earliest });
    if (asset.depreciatedThrough && toIsoDate(asset.depreciatedThrough) >= endOfMonthIso(date)) {
      throw new ConflictError('fixed_assets.event_month_charged', { number: asset.number, through: toIsoDate(asset.depreciatedThrough) });
    }
    // An event is measured on the carrying amount it finds: every month before its own, charged.
    const monthBefore = previousDay(startOfMonthIso(date));
    const depreciable: DepreciableAsset = (await this.depreciation.depreciables(manager, organizationId, [asset])).get(asset.id) ?? asset;
    if (chargesDue(depreciable, monthBefore).length > 0) {
      throw new ConflictError('fixed_assets.event_depreciation_due', { number: asset.number, through: monthBefore });
    }
    if (!asset.assetAccountId || !asset.accumulatedDepreciationAccountId) throw new BadRequestError('fixed_assets.accounts_required');

    const cost = roundAmount(asset.cost);
    const accumulated = roundAmount(asset.accumulatedDepreciation);
    const impairment = roundAmount(asset.accumulatedImpairment ?? 0);
    const residual = roundAmount(asset.residualValue);
    const carrying = roundAmount(cost - accumulated - impairment);
    const impairmentAccountId = asset.impairmentAccountId ?? asset.accumulatedDepreciationAccountId;
    const registerAccounts = new Set([asset.assetAccountId, asset.accumulatedDepreciationAccountId, impairmentAccountId]);
    const counter = async (accountId: string | undefined, missing: string) => {
      if (!accountId) throw new BadRequestError(missing);
      if (registerAccounts.has(accountId)) throw new BadRequestError('fixed_assets.event_counter_is_register_account');
      await assertPostableAccount(manager, organizationId, accountId);
      return accountId;
    };
    const base = { type: request.type, date, carryingBefore: carrying, costAfter: cost, lifeAfter: asset.usefulLifeMonths, residualAfter: residual, impairmentAfter: impairment };

    if (request.type === FixedAssetEventType.ADDITION) {
      const amount = roundAmount(Number(request.amount ?? 0));
      if (!(toCents(amount) > 0)) throw new BadRequestError('fixed_assets.addition_amount_required');
      const extension = Math.trunc(Number(request.lifeExtensionMonths ?? 0));
      if (!Number.isFinite(extension) || extension < 0) throw new BadRequestError('fixed_assets.addition_extension_invalid');
      const capitalization = request.capitalization;
      if (!capitalization) throw new BadRequestError('fixed_assets.capitalization_required');
      let source: Assessed['source'] = null;
      let counterAccountId: string | null = null;
      if (capitalization.method === FixedAssetEventCapitalization.POSTED) {
        counterAccountId = await counter(capitalization.offsetAccountId, 'fixed_assets.capitalization_offset_required');
      } else {
        const resolved = await this.capitalization.resolveSource(manager, organizationId, capitalization);
        await this.capitalization.assertAvailable(manager, {
          organizationId,
          accountId: asset.assetAccountId,
          entryId: resolved.entryId,
          label: resolved.label,
          amount,
          excludeAssetId: null,
          excludeEventId: null,
        });
        source = {
          vendorBillId: resolved.vendorBillId,
          sourceEntryId: capitalization.method === FixedAssetEventCapitalization.JOURNAL_ENTRY ? resolved.entryId : null,
        };
      }
      return {
        ...base,
        amount,
        costAfter: roundAmount(cost + amount),
        lifeAfter: asset.usefulLifeMonths + extension,
        carryingAfter: roundAmount(carrying + amount),
        carryingWithoutImpairment: null,
        reversalCap: null,
        accountId: asset.assetAccountId,
        counterAccountId,
        source,
        lifeExtensionMonths: extension,
        addToTaxBasis: request.addToTaxBasis !== false,
      };
    }

    if (request.recoverableAmount === undefined || request.recoverableAmount === null) throw new BadRequestError('fixed_assets.recoverable_amount_required');
    const recoverable = roundAmount(Number(request.recoverableAmount));
    if (!(recoverable >= 0)) throw new BadRequestError('fixed_assets.recoverable_amount_required');

    if (request.type === FixedAssetEventType.IMPAIRMENT) {
      const loss = roundAmount(carrying - recoverable);
      if (!(toCents(loss) > 0)) throw new ConflictError('fixed_assets.impairment_not_below_carrying', { carrying });
      // What is left to depreciate after it is the recoverable amount less the residual value: a
      // residual above it is revised with it, or there would be nothing — less than nothing — left.
      const residualAfter = request.residualValue === undefined || request.residualValue === null ? residual : roundAmount(Number(request.residualValue));
      if (!(residualAfter >= 0)) throw new BadRequestError('fixed_assets.impairment_residual_invalid');
      if (toCents(residualAfter) > toCents(recoverable)) {
        throw new BadRequestError(request.residualValue === undefined || request.residualValue === null ? 'fixed_assets.impairment_below_residual' : 'fixed_assets.impairment_residual_above_recoverable', {
          residual,
          recoverable,
        });
      }
      return {
        ...base,
        amount: loss,
        residualAfter,
        impairmentAfter: roundAmount(impairment + loss),
        carryingAfter: recoverable,
        carryingWithoutImpairment: null,
        reversalCap: null,
        accountId: impairmentAccountId,
        counterAccountId: await counter(request.counterAccountId, 'fixed_assets.impairment_loss_account_required'),
        source: null,
        lifeExtensionMonths: 0,
        addToTaxBasis: false,
      };
    }

    // A reversal: never more than was impaired, nor above what the asset would carry had it never been.
    if (!(toCents(impairment) > 0)) throw new ConflictError('fixed_assets.reversal_without_impairment', { number: asset.number });
    const increase = roundAmount(recoverable - carrying);
    if (!(toCents(increase) > 0)) throw new ConflictError('fixed_assets.reversal_not_above_carrying', { carrying });
    const without = await this.carryingWithoutImpairment(manager, asset);
    const cap = roundAmount(Math.max(0, Math.min(impairment, without - carrying)));
    const amount = roundAmount(Math.min(increase, cap));
    if (!(toCents(amount) > 0)) throw new ConflictError('fixed_assets.reversal_capped', { cap, without });
    return {
      ...base,
      amount,
      impairmentAfter: roundAmount(impairment - amount),
      carryingAfter: roundAmount(carrying + amount),
      carryingWithoutImpairment: without,
      reversalCap: cap,
      accountId: impairmentAccountId,
      counterAccountId: await counter(request.counterAccountId, 'fixed_assets.reversal_income_account_required'),
      source: null,
      lifeExtensionMonths: 0,
      addToTaxBasis: false,
    };
  }

  /**
   * What the asset would carry now had it never been impaired (IAS 36.117): taken back to how it
   * stood before its first impairment that stands, and depreciated from there without one — the
   * additions since added on their months — through the month it is charged through now.
   */
  private async carryingWithoutImpairment(manager: EntityManager, asset: FixedAsset): Promise<number> {
    const events = await manager.find(FixedAssetEvent, {
      where: { fixedAssetId: asset.id, organizationId: asset.organizationId, voidedAt: IsNull() },
      order: { date: 'ASC', createdAt: 'ASC' },
    });
    const first = events.findIndex((event) => event.type === FixedAssetEventType.IMPAIRMENT);
    if (first < 0) return roundAmount(asset.cost - asset.accumulatedDepreciation);
    const impairedAt = events[first];
    const [{ through }] = await manager.query<{ through: string | null }[]>(
      `SELECT MAX("period_end")::text AS through FROM "fixed_asset_depreciations"
        WHERE "organization_id" = $1 AND "fixed_asset_id" = $2 AND "period_end" < $3::date`,
      [asset.organizationId, asset.id, startOfMonthIso(impairedAt.date)],
    );
    const depreciable = (await this.depreciation.depreciables(manager, asset.organizationId, [asset])).get(asset.id) ?? asset;
    const state: DepreciableAsset = {
      ...depreciable,
      cost: impairedAt.costBefore,
      residualValue: impairedAt.residualBefore,
      usefulLifeMonths: impairedAt.lifeBefore,
      accumulatedDepreciation: impairedAt.accumulatedBefore,
      accumulatedImpairment: 0,
      depreciatedThrough: through ?? (asset.openingAccumulatedDepreciation > 0 ? asset.depreciatedThrough : null),
      yearOpeningAccumulated: null,
    };
    const charge = (until: IsoDate) => {
      for (const month of chargesDue(state, until)) {
        state.accumulatedDepreciation = month.accumulatedAfter;
        state.depreciatedThrough = month.periodEnd;
      }
    };
    for (const event of events.slice(first + 1)) {
      if (event.type !== FixedAssetEventType.ADDITION) continue;
      charge(previousDay(startOfMonthIso(event.date)));
      state.cost = roundAmount(state.cost + event.amount);
      state.usefulLifeMonths += event.lifeExtensionMonths;
    }
    if (asset.depreciatedThrough) charge(toIsoDate(asset.depreciatedThrough));
    return roundAmount(state.cost - state.accumulatedDepreciation);
  }

  /** The entry an event posts, or null for an addition another document brought in. */
  private async post(manager: EntityManager, asset: FixedAsset, eventId: string, assessed: Assessed, reason: string, actorUserId: string | null): Promise<string | null> {
    if (assessed.type === FixedAssetEventType.ADDITION && !assessed.counterAccountId) return null;
    const organizationId = asset.organizationId;
    const ledger = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
    if (!ledger) throw new BadRequestError('fixed_assets.no_default_ledger_has_configured_organization');
    const journal = await this.journalLookup.requireByCode(organizationId, SYSTEM_JOURNALS.fixedAssets.code, manager);
    const label = `${asset.number} ${asset.name}`;
    const keys =
      assessed.type === FixedAssetEventType.ADDITION
        ? { header: 'ledger.fixed_asset.addition_entry', register: 'ledger.fixed_asset.addition_cost', counter: 'ledger.fixed_asset.addition_offset' }
        : assessed.type === FixedAssetEventType.IMPAIRMENT
          ? { header: 'ledger.fixed_asset.impairment_entry', register: 'ledger.fixed_asset.impairment_accumulated', counter: 'ledger.fixed_asset.impairment_loss' }
          : {
              header: 'ledger.fixed_asset.impairment_reversal_entry',
              register: 'ledger.fixed_asset.impairment_reversal_accumulated',
              counter: 'ledger.fixed_asset.impairment_reversal_gain',
            };
    const words = await this.narrative.describeAll(manager, organizationId, {
      header: { key: keys.header, params: { asset: label, reason } },
      register: { key: keys.register, params: { asset: label } },
      counter: { key: keys.counter, params: { asset: label } },
    });
    const line = (accountId: string, debit: number, credit: number, text: LedgerText, originDate?: string): CreateJournalEntryLineDto => ({
      accountId,
      debit,
      credit,
      ...narrated(text),
      ...(originDate ? { originDate } : {}),
      valuations: [{ ledgerId: ledger.id, debit, credit }],
    });
    const amount = assessed.amount;
    const counterAccountId = assessed.counterAccountId as string;
    // An addition is a cost of its own day; an impairment belongs to the asset's acquisition, as its
    // depreciation does (FIN-AC-04: restated from where it came in).
    const lines =
      assessed.type === FixedAssetEventType.ADDITION
        ? [line(assessed.accountId, amount, 0, words.register, assessed.date), line(counterAccountId, 0, amount, words.counter)]
        : assessed.type === FixedAssetEventType.IMPAIRMENT
          ? [line(counterAccountId, amount, 0, words.counter), line(assessed.accountId, 0, amount, words.register, toIsoDate(asset.acquisitionDate))]
          : [line(assessed.accountId, amount, 0, words.register, toIsoDate(asset.acquisitionDate)), line(counterAccountId, 0, amount, words.counter)];
    const entry = await this.assetPosting.createWithManager(
      manager,
      { date: assessed.date, ...narrated(words.header), journalId: journal.id, lines } as CreateJournalEntryDto,
      organizationId,
      // A document of the register: locked in the journal, leading back to the asset.
      { actorUserId, systemReason: REGISTER_REASON.event, idempotencyKey: `fixed-asset-event:${asset.id}:${eventId}` },
    );
    return entry.id;
  }

  private async viewOf(assetId: string, eventId: string, organizationId: string): Promise<FixedAssetEventView> {
    const views = await this.list(assetId, organizationId);
    const view = views.find((row) => row.id === eventId);
    if (!view) throw new NotFoundError('fixed_assets.event_not_found', { id: eventId });
    return view;
  }

  private async views(manager: EntityManager, asset: FixedAsset, events: FixedAssetEvent[]): Promise<FixedAssetEventView[]> {
    const entryIds = events.flatMap((event) => [event.journalEntryId, event.voidJournalEntryId]).filter((id): id is string => Boolean(id));
    const numbers = new Map<string, string | null>();
    if (entryIds.length > 0) {
      const rows: Array<{ id: string; entry_number: string | null }> = await manager.query(
        `SELECT "id", "entry_number" FROM "journal_entries" WHERE "organization_id" = $1 AND "id" = ANY($2::uuid[])`,
        [asset.organizationId, entryIds],
      );
      for (const row of rows) numbers.set(row.id, row.entry_number);
    }
    const standing = events.filter((event) => !event.voidedAt);
    const latest = standing.at(-1);
    const voidableId =
      latest &&
      asset.status === FixedAssetStatus.IN_USE &&
      !(asset.depreciatedThrough && toIsoDate(asset.depreciatedThrough) >= endOfMonthIso(latest.date))
        ? latest.id
        : null;
    return events.map((event) => ({
      id: event.id,
      type: event.type,
      date: toIsoDate(event.date),
      amount: event.amount,
      recoverableAmount: event.recoverableAmount,
      lifeExtensionMonths: event.lifeExtensionMonths,
      taxBasisIncrease: event.taxBasisIncrease,
      accountId: event.accountId,
      capitalizationMethod: event.capitalizationMethod,
      vendorBillId: event.vendorBillId,
      sourceEntryId: event.sourceEntryId,
      counterAccountId: event.counterAccountId,
      journalEntryId: event.journalEntryId,
      journalEntryNumber: event.journalEntryId ? (numbers.get(event.journalEntryId) ?? null) : null,
      costBefore: event.costBefore,
      accumulatedBefore: event.accumulatedBefore,
      impairmentBefore: event.impairmentBefore,
      residualBefore: event.residualBefore,
      residualAfter: event.residualAfter,
      lifeBefore: event.lifeBefore,
      carryingAfter: event.carryingAfter,
      reason: event.reason,
      createdByUserId: event.createdByUserId,
      createdAt: event.createdAt,
      voidedAt: event.voidedAt,
      voidedByUserId: event.voidedByUserId,
      voidReason: event.voidReason,
      voidJournalEntryId: event.voidJournalEntryId,
      voidJournalEntryNumber: event.voidJournalEntryId ? (numbers.get(event.voidJournalEntryId) ?? null) : null,
      voidable: event.id === voidableId,
    }));
  }

  private async requireAsset(manager: EntityManager, id: string, organizationId: string): Promise<FixedAsset> {
    const asset = await manager.findOne(FixedAsset, { where: { id, organizationId } });
    if (!asset) throw new NotFoundError('fixed_assets.fixed_asset_id_not_found', { id });
    return asset;
  }

  private async isPostable(manager: EntityManager, organizationId: string, date: Date | string): Promise<boolean> {
    try {
      await resolvePostingPeriod(manager, organizationId, toIsoDate(date), ModuleSlug.GL);
      return true;
    } catch {
      return false;
    }
  }
}

/** What the form shows of an assessment: the figures, not how they will be posted. */
function publicAssessment(assessed: Assessed): EventAssessment {
  return {
    type: assessed.type,
    date: assessed.date,
    carryingBefore: assessed.carryingBefore,
    amount: assessed.amount,
    carryingAfter: assessed.carryingAfter,
    costAfter: assessed.costAfter,
    lifeAfter: assessed.lifeAfter,
    residualAfter: assessed.residualAfter,
    impairmentAfter: assessed.impairmentAfter,
    carryingWithoutImpairment: assessed.carryingWithoutImpairment,
    reversalCap: assessed.reversalCap,
  };
}
