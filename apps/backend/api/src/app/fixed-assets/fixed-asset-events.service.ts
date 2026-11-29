import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import { FixedAsset, FixedAssetStatus } from './entities/fixed-asset.entity';
import { FixedAssetCategory, MeasurementModel, SurplusTransfer } from './entities/fixed-asset-category.entity';
import { FixedAssetEvent, FixedAssetEventCapitalization, FixedAssetEventType } from './entities/fixed-asset-event.entity';
import { AssetPostingService } from './asset-posting.service';
import { DepreciationService } from './depreciation.service';
import { TaxBookService } from './tax-book.service';
import { FixedAssetCapitalizationService } from './capitalization.service';
import { assertPostableAccount } from './fixed-asset-accounts';
import { chargesDue, serviceMonthsBefore, type DepreciableAsset } from './depreciation-schedule';
import { REGISTER_REASON } from './register-reasons';
import { valuationOrigin } from './valuation-origin';
import { JournalLookupService } from '../journal-entries/services/journal-lookup.service';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { CreateJournalEntryDto, CreateJournalEntryLineDto } from '../journal-entries/dto/create-journal-entry.dto';
import { ModuleSlug } from '../journal-entries/accounting-posting.port';
import { Ledger } from '../accounting/entities/ledger.entity';
import { resolvePostingPeriod } from '../accounting/period-status';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { organizationDefaultAccounts } from '../organizations/contracts/default-accounts.contract';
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
  /** `IMPAIRMENT`, `REVALUATION`: the residual value revised with it, when the new value is below it. */
  residualValue?: number;
  /**
   * The account the result's part is booked to: an impairment's loss, a reversal's income, a
   * revaluation's decrease or the reversal of an earlier one. Needed only when the result takes a
   * part — a revalued asset's surplus may take all of it.
   */
  counterAccountId?: string;
  /** `REVALUATION`: the fair value on the day (IAS 16.31, IFRS 13). */
  fairValue?: number;
  /** `REVALUATION`: the useful life revised with it, in months since it entered service (IAS 16.51). */
  usefulLifeMonths?: number;
  /** `REVALUATION`: who measured it, and whether independent of the company (IAS 16.77(b)). */
  valuer?: string;
  valuerIndependent?: boolean;
}

/** What an event will record, worked out the way recording it does. */
export interface EventAssessment {
  type: FixedAssetEventType;
  date: string;
  carryingBefore: number;
  /** The addition, the loss, the write-back; for a revaluation, by how much the carrying amount moves. */
  amount: number;
  carryingAfter: number;
  costAfter: number;
  accumulatedAfter: number;
  lifeAfter: number;
  residualAfter: number;
  impairmentAfter: number;
  /** A reversal: what the asset would carry had it never been impaired (IAS 36.117), and so the most it can write back. */
  carryingWithoutImpairment: number | null;
  reversalCap: number | null;
  /** A revaluation: the fair value, and what it eliminates against the cost (IAS 16.35(b)). */
  fairValue: number | null;
  costChange: number;
  accumulatedEliminated: number;
  impairmentEliminated: number;
  /** Months of service before the event's month: what a revised life must exceed. */
  monthsElapsed: number;
  /** The asset's revaluation surplus before it, what it takes, and after. */
  surplusBefore: number;
  surplusChange: number;
  surplusAfter: number;
  /**
   * What an increase reverses in the result first on the day (IAS 16.39, 36.119): the decreases the
   * result took, less what the depreciation since gave back — for an asset carried at cost until
   * now, what a reversal of its impairment could write back (36.117).
   */
  reversibleInResult: number;
  /** What the result takes: an income positive, a loss negative. */
  resultChange: number;
  deficitAfter: number;
  /** Whether the result takes a part: its account is then required. */
  resultAccountRequired: boolean;
  /** The class's model, and whether the asset has been revalued: what allocates an impairment. */
  measurementModel: MeasurementModel;
  revalued: boolean;
}

/** An event as the register shows it. */
export interface FixedAssetEventView {
  id: string;
  type: FixedAssetEventType;
  date: string;
  amount: number;
  recoverableAmount: number | null;
  fairValue: number | null;
  lifeExtensionMonths: number;
  taxBasisIncrease: number;
  accountId: string;
  capitalizationMethod: FixedAssetEventCapitalization | null;
  vendorBillId: string | null;
  sourceEntryId: string | null;
  counterAccountId: string | null;
  surplusAccountId: string | null;
  journalEntryId: string | null;
  journalEntryNumber: string | null;
  costBefore: number;
  accumulatedBefore: number;
  impairmentBefore: number;
  residualBefore: number;
  residualAfter: number;
  lifeBefore: number;
  lifeAfter: number;
  carryingAfter: number;
  costChange: number;
  accumulatedEliminated: number;
  impairmentEliminated: number;
  surplusBefore: number;
  surplusChange: number;
  deficitBefore: number;
  resultChange: number;
  valuer: string | null;
  valuerIndependent: boolean | null;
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

/**
 * A class revalued at once (IAS 16.36): one fair value for each of its assets in use, on one day.
 * What the result takes is income where an increase reverses an earlier decrease (`gainAccountId`)
 * and an expense where a decrease goes beyond the surplus (`lossAccountId`): each asset's change
 * goes to the one its direction names.
 */
export interface ClassRevaluationRequest {
  date: string;
  reason: string;
  gainAccountId?: string;
  lossAccountId?: string;
  valuer?: string;
  valuerIndependent?: boolean;
  assets: Array<{ assetId: string; fairValue: number; residualValue?: number; usefulLifeMonths?: number }>;
}

/** An asset of a class, as its revaluation screen lists it. */
export interface ClassMember {
  id: string;
  number: string;
  name: string;
  cost: number;
  accumulatedDepreciation: number;
  accumulatedImpairment: number;
  carrying: number;
  residualValue: number;
  usefulLifeMonths: number;
  revaluedOn: string | null;
  revaluationSurplus: number;
}

export interface ClassRevaluationAssessment {
  categoryId: string;
  date: string;
  assets: Array<{ id: string; number: string; name: string; assessment: EventAssessment }>;
  totals: { carryingBefore: number; fairValue: number; surplusChange: number; resultChange: number };
  /** Whether an increase reverses a decrease in the result, and whether a decrease reaches it: each account is then required. */
  gainAccountRequired: boolean;
  lossAccountRequired: boolean;
}

/** How the class an asset belongs to is carried: cost when it belongs to none. */
interface ClassPolicy {
  model: MeasurementModel;
  surplusAccountId: string | null;
  transfer: SurplusTransfer;
}

type Assessed = EventAssessment & {
  accountId: string;
  counterAccountId: string | null;
  surplusAccountId: string | null;
  source: { vendorBillId: string | null; sourceEntryId: string | null } | null;
  lifeExtensionMonths: number;
  addToTaxBasis: boolean;
  recoverableAmount: number | null;
  valuer: string | null;
  valuerIndependent: boolean | null;
};

/** How far an assessment goes: a preview tells what is missing that recording would refuse. */
type Mode = 'preview' | 'record';

/** The most assets a class is revalued in at once: one transaction, one screen. */
const CLASS_REVALUATION_LIMIT = 500;

/**
 * What happens to an asset's value after it is registered (audit 2026-11-07, FINB-16): a later cost
 * that is part of it (IAS 16.13), an impairment (IAS 36.59) and its reversal (IAS 36.117), and — for
 * a class carried at fair value — its revaluation (IAS 16.31-42). Each is a document of the register
 * with the entry it posts, applied from the next month on: the depreciation after it is charged on
 * what is left, over what remains of the life.
 *
 * The register knew an asset's acquisition, its depreciation and its disposal, and nothing in
 * between: an improvement, a write-down or a fair value could only be booked by hand beside a
 * register that kept valuing the asset as bought.
 *
 * ## The revaluation model
 *
 * A revaluation eliminates the depreciation and the impairment against the cost (16.35(b)) and
 * carries the asset at its fair value. The change goes to the asset's surplus and to the result —
 * an increase first reverses in the result what decreases took from it (16.39), a decrease first
 * uses the asset's surplus (16.40) — and an impairment of a revalued asset, and its reversal, are
 * allocated alike (IAS 36.60-61, 36.119-120). What the result took is reversible only for what the
 * depreciation has not given back since: on a lower value each month charged less, as a reversal
 * of an impairment is capped (36.117). The first revaluation of an asset carried at cost measures
 * that by the cap itself.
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
    return publicAssessment(await this.assess(manager, asset, request, 'preview'));
  }

  /** Record an event: its entry posted, the asset revalued, its tax book's basis moved for an addition. */
  async record(assetId: string, request: RecordEventRequest, organizationId: string, actorUserId: string | null): Promise<FixedAssetEventView> {
    const eventId = await this.dataSource.transaction(async (manager) => {
      const asset = await manager.findOne(FixedAsset, { where: { id: assetId, organizationId }, lock: { mode: 'pessimistic_write' } });
      if (!asset) throw new NotFoundError('fixed_assets.fixed_asset_id_not_found', { id: assetId });
      return this.recordOn(manager, asset, request, actorUserId);
    });
    return this.viewOf(assetId, eventId, organizationId);
  }

  /** The assets of a class in use, as its revaluation screen lists them — the whole class (IAS 16.36). */
  async classMembers(categoryId: string, organizationId: string): Promise<ClassMember[]> {
    const manager = this.dataSource.manager;
    await this.requireRevaluationClass(manager, categoryId, organizationId);
    const assets = await manager.find(FixedAsset, {
      where: { organizationId, categoryId, status: FixedAssetStatus.IN_USE },
      order: { number: 'ASC' },
      take: CLASS_REVALUATION_LIMIT + 1,
    });
    if (assets.length > CLASS_REVALUATION_LIMIT) throw new ConflictError('fixed_assets.class_revaluation_too_large', { limit: CLASS_REVALUATION_LIMIT });
    return assets.map((asset) => ({
      id: asset.id,
      number: asset.number,
      name: asset.name,
      cost: roundAmount(asset.cost),
      accumulatedDepreciation: roundAmount(asset.accumulatedDepreciation),
      accumulatedImpairment: roundAmount(asset.accumulatedImpairment ?? 0),
      carrying: carryingOf(asset),
      residualValue: roundAmount(asset.residualValue),
      usefulLifeMonths: asset.usefulLifeMonths,
      revaluedOn: asset.revaluedOn ? toIsoDate(asset.revaluedOn) : null,
      revaluationSurplus: roundAmount(asset.revaluationSurplus ?? 0),
    }));
  }

  /** What revaluing the class would record, asset by asset, without recording it. */
  async previewClass(categoryId: string, request: ClassRevaluationRequest, organizationId: string): Promise<ClassRevaluationAssessment> {
    const manager = this.dataSource.manager;
    const assets = await this.classInRequest(manager, categoryId, request, organizationId, false);
    const assessed: ClassRevaluationAssessment['assets'] = [];
    for (const { asset, line } of assets) {
      const assessment = await this.assess(manager, asset, classEvent(request, line, asset), 'preview');
      assessed.push({ id: asset.id, number: asset.number, name: asset.name, assessment: publicAssessment(assessment) });
    }
    return summariseClass(categoryId, toIsoDate(request.date), assessed);
  }

  /**
   * Revalue a class at once (IAS 16.36): every asset of it in use, each at its fair value, on one
   * day — all of them or none, each event its own document with its own entry.
   */
  async revalueClass(categoryId: string, request: ClassRevaluationRequest, organizationId: string, actorUserId: string | null): Promise<FixedAssetEventView[]> {
    const recorded = await this.dataSource.transaction(async (manager) => {
      const assets = await this.classInRequest(manager, categoryId, request, organizationId, true);
      const ids: Array<{ assetId: string; eventId: string }> = [];
      for (const { asset, line } of assets) {
        ids.push({ assetId: asset.id, eventId: await this.recordOn(manager, asset, classEvent(request, line, asset), actorUserId) });
      }
      return ids;
    });
    const views: FixedAssetEventView[] = [];
    for (const { assetId, eventId } of recorded) views.push(await this.viewOf(assetId, eventId, organizationId));
    return views;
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

      // Back by what the event moved: an estimate revised since stays revised. Nothing was charged
      // since — the surplus and the deficit stand as the event left them, and go back as they were.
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
      } else if (event.type === FixedAssetEventType.IMPAIRMENT_REVERSAL) {
        asset.accumulatedImpairment = roundAmount((asset.accumulatedImpairment ?? 0) + event.amount);
      } else {
        asset.cost = roundAmount(asset.cost - event.costChange);
        asset.accumulatedDepreciation = roundAmount(asset.accumulatedDepreciation + event.accumulatedEliminated);
        asset.accumulatedImpairment = roundAmount((asset.accumulatedImpairment ?? 0) + event.impairmentEliminated);
        if (toCents(asset.residualValue) === toCents(event.residualAfter)) asset.residualValue = event.residualBefore;
        if (asset.usefulLifeMonths === event.lifeAfter) asset.usefulLifeMonths = event.lifeBefore;
        asset.revaluedOn = event.revaluedOnBefore ? toIsoDate(event.revaluedOnBefore) : null;
      }
      if (event.type !== FixedAssetEventType.ADDITION) {
        asset.revaluationSurplus = event.surplusBefore;
        asset.revaluationDeficit = event.deficitBefore;
      }
      asset.bookValue = carryingOf(asset);
      await manager.save(asset);
      await manager.update(
        FixedAssetEvent,
        { id: event.id, organizationId },
        { voidedAt: new Date(), voidedByUserId: actorUserId, voidReason: why, voidJournalEntryId: voidEntryId },
      );
    });
    return this.viewOf(assetId, eventId, organizationId);
  }

  /** Records `request` on `asset`, locked by the caller: the entry, the asset moved on, the event. */
  private async recordOn(manager: EntityManager, asset: FixedAsset, request: RecordEventRequest, actorUserId: string | null): Promise<string> {
    const organizationId = asset.organizationId;
    const assessed = await this.assess(manager, asset, request, 'record');
    const id = randomUUID();
    const entryId = await this.post(manager, asset, id, assessed, request.reason.trim(), actorUserId);

    const before = {
      costBefore: roundAmount(asset.cost),
      accumulatedBefore: roundAmount(asset.accumulatedDepreciation),
      impairmentBefore: roundAmount(asset.accumulatedImpairment ?? 0),
      residualBefore: roundAmount(asset.residualValue),
      lifeBefore: asset.usefulLifeMonths,
      surplusBefore: roundAmount(asset.revaluationSurplus ?? 0),
      deficitBefore: roundAmount(asset.revaluationDeficit ?? 0),
      revaluedOnBefore: asset.revaluedOn ? toIsoDate(asset.revaluedOn) : null,
    };
    Object.assign(asset, {
      cost: assessed.costAfter,
      accumulatedDepreciation: assessed.accumulatedAfter,
      usefulLifeMonths: assessed.lifeAfter,
      residualValue: assessed.residualAfter,
      accumulatedImpairment: assessed.impairmentAfter,
      bookValue: assessed.carryingAfter,
      revaluationSurplus: assessed.surplusAfter,
      revaluationDeficit: assessed.deficitAfter,
      revaluedOn: assessed.type === FixedAssetEventType.REVALUATION ? assessed.date : before.revaluedOnBefore,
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
      recoverableAmount: assessed.recoverableAmount,
      fairValue: assessed.fairValue,
      lifeExtensionMonths: assessed.lifeExtensionMonths,
      lifeAfter: assessed.lifeAfter,
      taxBasisIncrease,
      accountId: assessed.accountId,
      capitalizationMethod: assessed.type === FixedAssetEventType.ADDITION ? (request.capitalization?.method ?? null) : null,
      vendorBillId: assessed.source?.vendorBillId ?? null,
      sourceEntryId: assessed.source?.sourceEntryId ?? null,
      counterAccountId: assessed.counterAccountId,
      surplusAccountId: assessed.surplusAccountId,
      journalEntryId: entryId,
      costChange: assessed.costChange,
      accumulatedEliminated: assessed.accumulatedEliminated,
      impairmentEliminated: assessed.impairmentEliminated,
      surplusChange: assessed.surplusChange,
      resultChange: assessed.resultChange,
      ...before,
      residualAfter: assessed.residualAfter,
      carryingAfter: assessed.carryingAfter,
      valuer: assessed.valuer,
      valuerIndependent: assessed.valuerIndependent,
      reason: request.reason.trim(),
      createdByUserId: actorUserId,
    });
    return id;
  }

  /**
   * What an event will record, and whether it can: the checks recording it makes, and the figures
   * it leaves the asset at. A preview leaves out only the result's account, which the figures say
   * whether it needs.
   */
  private async assess(manager: EntityManager, asset: FixedAsset, request: RecordEventRequest, mode: Mode): Promise<Assessed> {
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
    const policy = await this.policyOf(manager, asset);
    const revalued = asset.revaluedOn !== null && asset.revaluedOn !== undefined;

    const cost = roundAmount(asset.cost);
    const accumulated = roundAmount(asset.accumulatedDepreciation);
    const impairment = roundAmount(asset.accumulatedImpairment ?? 0);
    const residual = roundAmount(asset.residualValue);
    const carrying = roundAmount(cost - accumulated - impairment);
    const surplus = roundAmount(asset.revaluationSurplus ?? 0);
    const deficit = roundAmount(asset.revaluationDeficit ?? 0);
    const impairmentAccountId = asset.impairmentAccountId ?? asset.accumulatedDepreciationAccountId;
    const registerAccounts = new Set([asset.assetAccountId, asset.accumulatedDepreciationAccountId, impairmentAccountId, policy.surplusAccountId].filter(Boolean));
    // The result's account: what the event is balanced against in the income statement — never one
    // of the register's own, nor the surplus.
    const counter = async (needed: boolean, missing: string): Promise<string | null> => {
      const accountId = request.counterAccountId;
      if (!needed) return null;
      if (!accountId) {
        if (mode === 'preview') return null;
        throw new BadRequestError(missing);
      }
      if (registerAccounts.has(accountId)) throw new BadRequestError('fixed_assets.event_counter_is_register_account');
      await assertPostableAccount(manager, organizationId, accountId);
      return accountId;
    };
    const base = {
      type: request.type,
      date,
      carryingBefore: carrying,
      costAfter: cost,
      accumulatedAfter: accumulated,
      lifeAfter: asset.usefulLifeMonths,
      residualAfter: residual,
      impairmentAfter: impairment,
      carryingWithoutImpairment: null,
      reversalCap: null,
      fairValue: null,
      costChange: 0,
      accumulatedEliminated: 0,
      impairmentEliminated: 0,
      monthsElapsed: roundAmount(serviceMonthsBefore(depreciable, date)),
      surplusBefore: surplus,
      surplusChange: 0,
      surplusAfter: surplus,
      reversibleInResult: revalued ? deficit : 0,
      resultChange: 0,
      deficitAfter: deficit,
      resultAccountRequired: false,
      measurementModel: policy.model,
      revalued,
      surplusAccountId: null,
      source: null,
      lifeExtensionMonths: 0,
      addToTaxBasis: false,
      recoverableAmount: null,
      valuer: null,
      valuerIndependent: null,
    } satisfies Omit<Assessed, 'amount' | 'carryingAfter' | 'accountId' | 'counterAccountId'>;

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
        const offset = capitalization.offsetAccountId;
        if (!offset) throw new BadRequestError('fixed_assets.capitalization_offset_required');
        if (registerAccounts.has(offset)) throw new BadRequestError('fixed_assets.event_counter_is_register_account');
        await assertPostableAccount(manager, organizationId, offset);
        counterAccountId = offset;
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
        accountId: asset.assetAccountId,
        counterAccountId,
        source,
        lifeExtensionMonths: extension,
        addToTaxBasis: request.addToTaxBasis !== false,
      };
    }

    if (request.type === FixedAssetEventType.REVALUATION) return this.assessRevaluation(manager, asset, request, mode, { base, policy, depreciable, counter });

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
      // A revalued asset's loss is a revaluation decrease (IAS 36.60-61): against its surplus first.
      const fromSurplus = revalued ? roundAmount(Math.min(loss, surplus)) : 0;
      const toResult = roundAmount(loss - fromSurplus);
      return {
        ...base,
        amount: loss,
        recoverableAmount: recoverable,
        residualAfter,
        impairmentAfter: roundAmount(impairment + loss),
        carryingAfter: recoverable,
        surplusChange: -fromSurplus || 0,
        surplusAfter: roundAmount(surplus - fromSurplus),
        resultChange: -toResult || 0,
        deficitAfter: revalued ? roundAmount(deficit + toResult) : deficit,
        resultAccountRequired: toCents(toResult) > 0,
        accountId: impairmentAccountId,
        counterAccountId: await counter(toCents(toResult) > 0, 'fixed_assets.impairment_loss_account_required'),
        surplusAccountId: toCents(fromSurplus) > 0 ? policy.surplusAccountId : null,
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
    // A revalued asset's reversal is a revaluation increase (IAS 36.119-120): the result first, for
    // what it took; the surplus for the rest.
    const toResult = revalued ? roundAmount(Math.min(amount, deficit)) : amount;
    const toSurplus = roundAmount(amount - toResult);
    return {
      ...base,
      amount,
      recoverableAmount: recoverable,
      impairmentAfter: roundAmount(impairment - amount),
      carryingAfter: roundAmount(carrying + amount),
      carryingWithoutImpairment: without,
      reversalCap: cap,
      surplusChange: toSurplus,
      surplusAfter: roundAmount(surplus + toSurplus),
      resultChange: toResult,
      deficitAfter: revalued ? roundAmount(deficit - toResult) : deficit,
      resultAccountRequired: toCents(toResult) > 0,
      accountId: impairmentAccountId,
      counterAccountId: await counter(toCents(toResult) > 0, 'fixed_assets.reversal_income_account_required'),
      surplusAccountId: toCents(toSurplus) > 0 ? policy.surplusAccountId : null,
    };
  }

  /**
   * A revaluation (IAS 16.31-40): the asset carried at its fair value, its depreciation and
   * impairment eliminated against its cost (16.35(b)), the change allocated between its surplus and
   * the result, and what is left depreciated over the life — revised with it when it was used up.
   */
  private async assessRevaluation(
    manager: EntityManager,
    asset: FixedAsset,
    request: RecordEventRequest,
    mode: Mode,
    context: {
      base: Omit<Assessed, 'amount' | 'carryingAfter' | 'accountId' | 'counterAccountId'>;
      policy: ClassPolicy;
      depreciable: DepreciableAsset;
      counter: (needed: boolean, missing: string) => Promise<string | null>;
    },
  ): Promise<Assessed> {
    const { base, policy, counter } = context;
    const organizationId = asset.organizationId;
    if (policy.model !== MeasurementModel.REVALUATION || !policy.surplusAccountId) {
      throw new ConflictError('fixed_assets.revaluation_needs_model', { number: asset.number });
    }
    await assertPostableAccount(manager, organizationId, policy.surplusAccountId);
    if (request.fairValue === undefined || request.fairValue === null || !Number.isFinite(Number(request.fairValue))) {
      throw new BadRequestError('fixed_assets.revaluation_fair_value_required');
    }
    const fairValue = roundAmount(Number(request.fairValue));
    if (!(fairValue >= 0)) throw new BadRequestError('fixed_assets.revaluation_fair_value_required');

    const residual = base.residualAfter;
    const residualGiven = request.residualValue !== undefined && request.residualValue !== null;
    const residualAfter = residualGiven ? roundAmount(Number(request.residualValue)) : residual;
    if (!(residualAfter >= 0)) throw new BadRequestError('fixed_assets.impairment_residual_invalid');
    if (toCents(residualAfter) > toCents(fairValue)) {
      throw new BadRequestError(residualGiven ? 'fixed_assets.revaluation_residual_above_fair_value' : 'fixed_assets.revaluation_below_residual', {
        residual,
        fairValue,
      });
    }
    const lifeGiven = request.usefulLifeMonths !== undefined && request.usefulLifeMonths !== null;
    const lifeAfter = lifeGiven ? Math.trunc(Number(request.usefulLifeMonths)) : asset.usefulLifeMonths;
    if (!Number.isFinite(lifeAfter) || lifeAfter <= 0) throw new BadRequestError('fixed_assets.revaluation_life_invalid');
    // A value left to depreciate needs months to depreciate it over: an asset at the end of its
    // life, revalued because it is still in use, is given the life it still has (IAS 16.51).
    if (toCents(fairValue - residualAfter) > 0 && lifeAfter - base.monthsElapsed <= 0) {
      throw new BadRequestError('fixed_assets.revaluation_life_required', { elapsed: base.monthsElapsed, life: lifeAfter });
    }

    const carrying = base.carryingBefore;
    const change = roundAmount(fairValue - carrying);
    // What an increase reverses in the result first. Revalued before: the decreases the result
    // took since, less what the depreciation gave back. Carried at cost until now: what reversing
    // its impairment could write back on the day (IAS 36.117) — the rest of it the lower
    // depreciation has given back already.
    let reversible = base.reversibleInResult;
    let without: number | null = null;
    if (!base.revalued && toCents(base.impairmentAfter) > 0) {
      without = await this.carryingWithoutImpairment(manager, asset);
      reversible = roundAmount(Math.max(0, Math.min(base.impairmentAfter, without - carrying)));
    }
    let surplusChange: number;
    let resultChange: number;
    if (change >= 0) {
      resultChange = roundAmount(Math.min(change, reversible));
      surplusChange = roundAmount(change - resultChange);
    } else {
      surplusChange = -roundAmount(Math.min(-change, base.surplusBefore));
      resultChange = roundAmount(change - surplusChange);
    }
    const surplusAfter = roundAmount(base.surplusBefore + surplusChange);
    const deficitAfter = roundAmount(reversible - resultChange);
    if (policy.transfer === SurplusTransfer.ON_USE && toCents(surplusAfter) > 0) {
      // Each month will move its share of the surplus to retained earnings: the account must be there.
      await this.requireRetainedEarnings(manager, organizationId);
    }
    const increase = change >= 0;
    return {
      ...base,
      amount: Math.abs(change),
      fairValue,
      costAfter: fairValue,
      accumulatedAfter: 0,
      impairmentAfter: 0,
      residualAfter,
      lifeAfter,
      carryingAfter: fairValue,
      carryingWithoutImpairment: without,
      costChange: roundAmount(fairValue - base.costAfter),
      accumulatedEliminated: base.accumulatedAfter,
      impairmentEliminated: base.impairmentAfter,
      reversibleInResult: reversible,
      surplusChange: surplusChange || 0,
      surplusAfter,
      resultChange: resultChange || 0,
      deficitAfter,
      resultAccountRequired: toCents(resultChange) !== 0,
      accountId: asset.assetAccountId as string,
      counterAccountId: await counter(
        toCents(resultChange) !== 0,
        increase ? 'fixed_assets.revaluation_income_account_required' : 'fixed_assets.revaluation_loss_account_required',
      ),
      surplusAccountId: policy.surplusAccountId,
      valuer: request.valuer?.trim() || null,
      valuerIndependent: request.valuerIndependent ?? null,
    };
  }

  /**
   * What the asset would carry now had it never been impaired (IAS 36.117): taken back to how it
   * stood before its first impairment that stands since it was last revalued — a revaluation
   * eliminates what came before —, and depreciated from there without one, the additions since
   * added on their months, through the month it is charged through now.
   */
  private async carryingWithoutImpairment(manager: EntityManager, asset: FixedAsset): Promise<number> {
    const events = await manager.find(FixedAssetEvent, {
      where: { fixedAssetId: asset.id, organizationId: asset.organizationId, voidedAt: IsNull() },
      order: { date: 'ASC', createdAt: 'ASC' },
    });
    const lastRevaluation = events.map((event) => event.type).lastIndexOf(FixedAssetEventType.REVALUATION);
    const first = events.findIndex((event, index) => index > lastRevaluation && event.type === FixedAssetEventType.IMPAIRMENT);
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

  /** The entry an event posts, or null for an addition another document brought in, or a revaluation that moved nothing. */
  private async post(manager: EntityManager, asset: FixedAsset, eventId: string, assessed: Assessed, reason: string, actorUserId: string | null): Promise<string | null> {
    if (assessed.type === FixedAssetEventType.ADDITION && !assessed.counterAccountId) return null;
    const organizationId = asset.organizationId;
    const label = `${asset.number} ${asset.name}`;
    const keys: Readonly<Record<string, string>> = NARRATIVES[assessed.type];
    const words: Record<string, LedgerText> = await this.narrative.describeAll(
      manager,
      organizationId,
      Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, { key, params: name === 'header' ? { asset: label, reason } : { asset: label } }])),
    );
    const lines: CreateJournalEntryLineDto[] = [];
    let ledgerId: string | null = null;
    const ledger = async () => {
      if (ledgerId) return ledgerId;
      const found = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
      if (!found) throw new BadRequestError('fixed_assets.no_default_ledger_has_configured_organization');
      ledgerId = found.id;
      return ledgerId;
    };
    const push = async (accountId: string | null, signed: number, text: LedgerText, originDate?: string) => {
      const value = roundAmount(signed);
      if (!accountId || toCents(value) === 0) return;
      const debit = value > 0 ? value : 0;
      const credit = value < 0 ? -value : 0;
      lines.push({
        accountId,
        debit,
        credit,
        ...narrated(text),
        ...(originDate ? { originDate } : {}),
        valuations: [{ ledgerId: await ledger(), debit, credit }],
      });
    };
    // What the event's figures consume was measured when the asset's value last was: its
    // acquisition, or its latest revaluation (FIN-AC-04, IAS 29.18).
    const origin = valuationOrigin(asset);
    const counterAccountId = assessed.counterAccountId;
    const surplusAccountId = assessed.surplusAccountId;
    switch (assessed.type) {
      case FixedAssetEventType.ADDITION:
        // An addition is a cost of its own day.
        await push(assessed.accountId, assessed.amount, words.register, assessed.date);
        await push(counterAccountId, -assessed.amount, words.counter);
        break;
      case FixedAssetEventType.IMPAIRMENT:
        await push(counterAccountId, -assessed.resultChange, words.counter);
        await push(surplusAccountId, -assessed.surplusChange, words.surplus);
        await push(assessed.accountId, -assessed.amount, words.register, origin);
        break;
      case FixedAssetEventType.IMPAIRMENT_REVERSAL:
        await push(assessed.accountId, assessed.amount, words.register, origin);
        await push(counterAccountId, -assessed.resultChange, words.counter);
        await push(surplusAccountId, -assessed.surplusChange, words.surplus);
        break;
      case FixedAssetEventType.REVALUATION: {
        // The gross amount it had leaves from where it was measured; the fair value comes in on the
        // day, as the value the asset is carried at from now on (16.35(b)).
        const impairmentAccountId = asset.impairmentAccountId ?? asset.accumulatedDepreciationAccountId;
        await push(asset.accumulatedDepreciationAccountId, assessed.accumulatedEliminated, words.accumulated, origin);
        await push(impairmentAccountId, assessed.impairmentEliminated, words.impairment, origin);
        await push(assessed.accountId, -(assessed.costAfter - assessed.costChange), words.costOut, origin);
        await push(assessed.accountId, assessed.costAfter, words.costIn, assessed.date);
        await push(surplusAccountId, -assessed.surplusChange, words.surplus);
        await push(counterAccountId, -assessed.resultChange, assessed.resultChange > 0 ? words.counter : words.counterLoss);
        break;
      }
    }
    if (lines.length === 0) return null;
    const journal = await this.journalLookup.requireByCode(organizationId, SYSTEM_JOURNALS.fixedAssets.code, manager);
    const entry = await this.assetPosting.createWithManager(
      manager,
      { date: assessed.date, ...narrated(words.header), journalId: journal.id, lines } as CreateJournalEntryDto,
      organizationId,
      // A document of the register: locked in the journal, leading back to the asset.
      { actorUserId, systemReason: REGISTER_REASON.event, idempotencyKey: `fixed-asset-event:${asset.id}:${eventId}` },
    );
    return entry.id;
  }

  /** How the asset's class is carried: its category's model, surplus account and transfer. */
  private async policyOf(manager: EntityManager, asset: FixedAsset): Promise<ClassPolicy> {
    const category = asset.categoryId
      ? await manager.findOne(FixedAssetCategory, {
          where: { id: asset.categoryId, organizationId: asset.organizationId },
          select: { id: true, measurementModel: true, revaluationSurplusAccountId: true, surplusTransfer: true },
        })
      : null;
    return {
      model: category?.measurementModel ?? MeasurementModel.COST,
      surplusAccountId: category?.revaluationSurplusAccountId ?? null,
      transfer: category?.surplusTransfer ?? SurplusTransfer.ON_DISPOSAL,
    };
  }

  private async requireRetainedEarnings(manager: EntityManager, organizationId: string): Promise<string> {
    const { defaultRetainedEarningsAccountId } = await organizationDefaultAccounts(manager, organizationId, ['defaultRetainedEarningsAccountId']);
    if (!defaultRetainedEarningsAccountId) throw new BadRequestError('fixed_assets.retained_earnings_account_required');
    return defaultRetainedEarningsAccountId;
  }

  private async requireRevaluationClass(manager: EntityManager, categoryId: string, organizationId: string): Promise<FixedAssetCategory> {
    const category = await manager.findOne(FixedAssetCategory, { where: { id: categoryId, organizationId } });
    if (!category) throw new NotFoundError('fixed_assets.category_not_found', { id: categoryId });
    if (category.measurementModel !== MeasurementModel.REVALUATION) throw new ConflictError('fixed_assets.class_not_revaluation_model', { code: category.code });
    return category;
  }

  /**
   * The class's assets in use, each with the line of the request that revalues it: every one of
   * them, once (IAS 16.36) — locked for the revaluation when `lock`.
   */
  private async classInRequest(
    manager: EntityManager,
    categoryId: string,
    request: ClassRevaluationRequest,
    organizationId: string,
    lock: boolean,
  ): Promise<Array<{ asset: FixedAsset; line: ClassRevaluationRequest['assets'][number] }>> {
    await this.requireRevaluationClass(manager, categoryId, organizationId);
    const lines = request.assets ?? [];
    if (lines.length === 0) throw new BadRequestError('fixed_assets.class_revaluation_empty');
    if (lines.length > CLASS_REVALUATION_LIMIT) throw new ConflictError('fixed_assets.class_revaluation_too_large', { limit: CLASS_REVALUATION_LIMIT });
    const byAsset = new Map<string, ClassRevaluationRequest['assets'][number]>();
    for (const line of lines) {
      if (byAsset.has(line.assetId)) throw new BadRequestError('fixed_assets.class_revaluation_duplicate', { id: line.assetId });
      byAsset.set(line.assetId, line);
    }
    const members = await manager.find(FixedAsset, {
      where: { organizationId, categoryId, status: FixedAssetStatus.IN_USE },
      order: { number: 'ASC' },
      ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
    });
    const missing = members.filter((asset) => !byAsset.has(asset.id)).map((asset) => asset.number);
    if (missing.length > 0) throw new ConflictError('fixed_assets.class_revaluation_incomplete', { numbers: missing.slice(0, 10).join(', '), count: missing.length });
    const memberIds = new Set(members.map((asset) => asset.id));
    const strangers = [...byAsset.keys()].filter((id) => !memberIds.has(id));
    if (strangers.length > 0) {
      const outside = await manager.find(FixedAsset, { where: { organizationId, id: In(strangers) }, select: { id: true, number: true } });
      throw new BadRequestError('fixed_assets.class_revaluation_not_member', { numbers: (outside.length ? outside.map((asset) => asset.number) : strangers).join(', ') });
    }
    return members.map((asset) => ({ asset, line: byAsset.get(asset.id)! }));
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
      fairValue: event.fairValue,
      lifeExtensionMonths: event.lifeExtensionMonths,
      taxBasisIncrease: event.taxBasisIncrease,
      accountId: event.accountId,
      capitalizationMethod: event.capitalizationMethod,
      vendorBillId: event.vendorBillId,
      sourceEntryId: event.sourceEntryId,
      counterAccountId: event.counterAccountId,
      surplusAccountId: event.surplusAccountId,
      journalEntryId: event.journalEntryId,
      journalEntryNumber: event.journalEntryId ? (numbers.get(event.journalEntryId) ?? null) : null,
      costBefore: event.costBefore,
      accumulatedBefore: event.accumulatedBefore,
      impairmentBefore: event.impairmentBefore,
      residualBefore: event.residualBefore,
      residualAfter: event.residualAfter,
      lifeBefore: event.lifeBefore,
      lifeAfter: event.lifeAfter,
      carryingAfter: event.carryingAfter,
      costChange: event.costChange,
      accumulatedEliminated: event.accumulatedEliminated,
      impairmentEliminated: event.impairmentEliminated,
      surplusBefore: event.surplusBefore,
      surplusChange: event.surplusChange,
      deficitBefore: event.deficitBefore,
      resultChange: event.resultChange,
      valuer: event.valuer,
      valuerIndependent: event.valuerIndependent,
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

/** The words of each event's entry: its header, and each line it may carry. */
const NARRATIVES = {
  [FixedAssetEventType.ADDITION]: {
    header: 'ledger.fixed_asset.addition_entry',
    register: 'ledger.fixed_asset.addition_cost',
    counter: 'ledger.fixed_asset.addition_offset',
  },
  [FixedAssetEventType.IMPAIRMENT]: {
    header: 'ledger.fixed_asset.impairment_entry',
    register: 'ledger.fixed_asset.impairment_accumulated',
    counter: 'ledger.fixed_asset.impairment_loss',
    surplus: 'ledger.fixed_asset.impairment_surplus',
  },
  [FixedAssetEventType.IMPAIRMENT_REVERSAL]: {
    header: 'ledger.fixed_asset.impairment_reversal_entry',
    register: 'ledger.fixed_asset.impairment_reversal_accumulated',
    counter: 'ledger.fixed_asset.impairment_reversal_gain',
    surplus: 'ledger.fixed_asset.impairment_reversal_surplus',
  },
  [FixedAssetEventType.REVALUATION]: {
    header: 'ledger.fixed_asset.revaluation_entry',
    accumulated: 'ledger.fixed_asset.revaluation_accumulated',
    impairment: 'ledger.fixed_asset.revaluation_impairment',
    costOut: 'ledger.fixed_asset.revaluation_cost_out',
    costIn: 'ledger.fixed_asset.revaluation_cost_in',
    surplus: 'ledger.fixed_asset.revaluation_surplus',
    counter: 'ledger.fixed_asset.revaluation_gain',
    counterLoss: 'ledger.fixed_asset.revaluation_loss',
  },
} as const satisfies Record<FixedAssetEventType, Record<string, string>>;

/** One asset's line of a class revaluation, as an event of its own: the result's account by its direction. */
function classEvent(request: ClassRevaluationRequest, line: ClassRevaluationRequest['assets'][number], asset: FixedAsset): RecordEventRequest {
  const increase = toCents(Number(line.fairValue)) >= toCents(carryingOf(asset));
  return {
    type: FixedAssetEventType.REVALUATION,
    date: request.date,
    reason: request.reason,
    counterAccountId: increase ? request.gainAccountId : request.lossAccountId,
    valuer: request.valuer,
    valuerIndependent: request.valuerIndependent,
    fairValue: line.fairValue,
    residualValue: line.residualValue,
    usefulLifeMonths: line.usefulLifeMonths,
  };
}

function summariseClass(categoryId: string, date: string, assets: ClassRevaluationAssessment['assets']): ClassRevaluationAssessment {
  const cents = { carryingBefore: 0, fairValue: 0, surplusChange: 0, resultChange: 0 };
  for (const { assessment } of assets) {
    cents.carryingBefore += toCents(assessment.carryingBefore);
    cents.fairValue += toCents(assessment.fairValue ?? 0);
    cents.surplusChange += toCents(assessment.surplusChange);
    cents.resultChange += toCents(assessment.resultChange);
  }
  return {
    categoryId,
    date,
    assets,
    totals: {
      carryingBefore: cents.carryingBefore / 100 || 0,
      fairValue: cents.fairValue / 100 || 0,
      surplusChange: cents.surplusChange / 100 || 0,
      resultChange: cents.resultChange / 100 || 0,
    },
    gainAccountRequired: assets.some(({ assessment }) => assessment.resultAccountRequired && assessment.resultChange > 0),
    lossAccountRequired: assets.some(({ assessment }) => assessment.resultAccountRequired && assessment.resultChange < 0),
  };
}

/** Cost less depreciation and impairment. */
function carryingOf(asset: Pick<FixedAsset, 'cost' | 'accumulatedDepreciation' | 'accumulatedImpairment'>): number {
  return roundAmount(asset.cost - asset.accumulatedDepreciation - (asset.accumulatedImpairment ?? 0));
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
    accumulatedAfter: assessed.accumulatedAfter,
    lifeAfter: assessed.lifeAfter,
    residualAfter: assessed.residualAfter,
    impairmentAfter: assessed.impairmentAfter,
    carryingWithoutImpairment: assessed.carryingWithoutImpairment,
    reversalCap: assessed.reversalCap,
    fairValue: assessed.fairValue,
    costChange: assessed.costChange,
    accumulatedEliminated: assessed.accumulatedEliminated,
    impairmentEliminated: assessed.impairmentEliminated,
    monthsElapsed: assessed.monthsElapsed,
    surplusBefore: assessed.surplusBefore,
    surplusChange: assessed.surplusChange,
    surplusAfter: assessed.surplusAfter,
    reversibleInResult: assessed.reversibleInResult,
    resultChange: assessed.resultChange,
    deficitAfter: assessed.deficitAfter,
    resultAccountRequired: assessed.resultAccountRequired,
    measurementModel: assessed.measurementModel,
    revalued: assessed.revalued,
  };
}
