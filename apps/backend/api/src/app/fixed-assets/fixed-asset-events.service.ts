import { AccountRole } from '../contracts/accounting/account-role.contract';
import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In, IsNull } from 'typeorm';
import { FixedAsset, FixedAssetStatus } from './entities/fixed-asset.entity';
import { FixedAssetCategory, MeasurementModel, SurplusTransfer } from './entities/fixed-asset-category.entity';
import { FixedAssetEvent, FixedAssetEventCapitalization, FixedAssetEventType } from './entities/fixed-asset-event.entity';
import { AssetPostingService } from './asset-posting.service';
import { DepreciationService } from './depreciation.service';
import { TaxBookService, type TaxBookPart } from './tax-book.service';
import { FixedAssetCapitalizationService, type CapitalizationRequest } from './capitalization.service';
import { assertPostableAccount } from './fixed-asset-accounts';
import { chargesDue, disposalMonthCharge, serviceMonthsBefore, type DepreciableAsset } from './depreciation-schedule';
import { REGISTER_REASON } from './register-reasons';
import { valuationOrigin } from './valuation-origin';
import { JournalLookupService } from '../journal-entries/services/journal-lookup.service';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { CreateJournalEntryDto, CreateJournalEntryLineDto } from '../journal-entries/dto/create-journal-entry.dto';
import { ModuleSlug } from '../journal-entries/accounting-posting.port';
import { Ledger } from '../accounting/entities/ledger.entity';
import { resolvePostingPeriod } from '../accounting/period-status';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { determineAccounts } from '../chart-of-accounts/services/account-determination.service';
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
  /** `ADDITION`: the later cost, in the books' currency — or what `transactionAmount` comes to at `transactionRate`. */
  amount?: number;
  /** `ADDITION`: bought in another currency (IAS 21.21) — its code, what it cost in it, the rate of its day. */
  transactionCurrency?: string;
  transactionAmount?: number;
  transactionRate?: number;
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
  /**
   * `PARTIAL_DISPOSAL`: what leaves, by one measure — units of the ones it groups, the part's cost
   * (IAS 16.70: the replacement's cost where the part's is not known), or a share of the asset.
   */
  units?: number;
  costPortion?: number;
  fraction?: number;
  /** `PARTIAL_DISPOSAL`: what the part was sold for — zero for one scrapped —, where it went, where its gain or loss goes. */
  proceeds?: number;
  cashAccountId?: string;
  gainAccountId?: string;
  lossAccountId?: string;
  /** `TRANSFER`: the branch it moves to; null for none. */
  toBranchId?: string | null;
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
  /** A part leaving: its share, the units left, what it was sold for, its month's charge, and what it carried. */
  fraction: number | null;
  quantityAfter: number;
  proceeds: number | null;
  depreciationCharged: number;
  partCarrying: number | null;
  /** A transfer: from which branch, to which. */
  fromBranchId: string | null;
  toBranchId: string | null;
  /** An addition bought in another currency: which, for how much in it, at which rate (IAS 21.21). */
  transactionCurrency: string | null;
  transactionAmount: number | null;
  transactionRate: number | null;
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
  /** An addition bought in another currency: which, for how much in it, at which rate. */
  transactionCurrency: string | null;
  transactionAmount: number | null;
  transactionRate: number | null;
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
  fraction: number | null;
  quantityBefore: number;
  quantityAfter: number;
  proceeds: number | null;
  cashAccountId: string | null;
  depreciationCharged: number;
  taxBasisRemoved: number;
  taxAccumulatedRemoved: number;
  fromBranchId: string | null;
  toBranchId: string | null;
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
  /** A part leaving: where its proceeds go, its month's accounts, the retained earnings its surplus goes to, its tax book's share. */
  cashAccountId: string | null;
  partExpense: { expenseAccountId: string; accumulatedAccountId: string } | null;
  retainedEarningsAccountId: string | null;
  taxPart: TaxBookPart | null;
  source: { vendorBillId: string | null; sourceEntryId: string | null } | null;
  lifeExtensionMonths: number;
  addToTaxBasis: boolean;
  recoverableAmount: number | null;
  valuer: string | null;
  valuerIndependent: boolean | null;
  /** A purchase posted here whose offset account takes it in its currency: that line keeps it too. */
  offsetInForeign?: boolean;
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
  /** What an event is — which never changes —, so who may void it is known before it is voided. */
  async typeOf(assetId: string, eventId: string, organizationId: string): Promise<FixedAssetEventType> {
    const event = await this.dataSource.manager.findOne(FixedAssetEvent, {
      where: { id: eventId, fixedAssetId: assetId, organizationId },
      select: { id: true, type: true },
    });
    if (!event) throw new NotFoundError('fixed_assets.event_not_found', { id: eventId });
    return event.type;
  }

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
      // A transfer valued nothing: it goes back whatever was charged since.
      if (event.type !== FixedAssetEventType.TRANSFER && asset.depreciatedThrough && toIsoDate(asset.depreciatedThrough) >= endOfMonthIso(event.date)) {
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
      } else if (event.type === FixedAssetEventType.TRANSFER) {
        asset.branchId = event.fromBranchId;
      } else {
        // A revaluation or a part leaving: the cost, the depreciation — less the part's own month,
        // charged and gone with it — and the impairment back by what it eliminated.
        asset.cost = roundAmount(asset.cost - event.costChange);
        asset.accumulatedDepreciation = roundAmount(asset.accumulatedDepreciation + event.accumulatedEliminated - event.depreciationCharged);
        asset.accumulatedImpairment = roundAmount((asset.accumulatedImpairment ?? 0) + event.impairmentEliminated);
        if (toCents(asset.residualValue) === toCents(event.residualAfter)) asset.residualValue = event.residualBefore;
        if (asset.usefulLifeMonths === event.lifeAfter) asset.usefulLifeMonths = event.lifeBefore;
        asset.revaluedOn = event.revaluedOnBefore ? toIsoDate(event.revaluedOnBefore) : null;
        asset.quantity = roundQuantity(asset.quantity + event.quantityBefore - event.quantityAfter);
        if (event.type === FixedAssetEventType.PARTIAL_DISPOSAL && toCents(event.taxBasisRemoved) > 0) {
          await this.taxBooks.movePart(
            manager,
            asset.id,
            {
              basis: event.taxBasisRemoved,
              residual: event.taxResidualRemoved,
              accumulated: event.taxAccumulatedRemoved,
              opening: event.taxOpeningRemoved,
              charged: event.taxDepreciationCharged,
            },
            'back',
          );
        }
      }
      // What the event left the surplus and the deficit at — a transfer moved neither, and months
      // charged since may have.
      if (event.type !== FixedAssetEventType.ADDITION && event.type !== FixedAssetEventType.TRANSFER) {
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
      quantityBefore: roundQuantity(asset.quantity ?? 1),
    };
    Object.assign(asset, {
      quantity: assessed.quantityAfter,
      branchId: assessed.type === FixedAssetEventType.TRANSFER ? assessed.toBranchId : asset.branchId,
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

    // The part's share of its tax book leaves with it.
    if (assessed.taxPart) await this.taxBooks.movePart(manager, asset.id, assessed.taxPart, 'out');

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
      transactionCurrency: assessed.transactionCurrency,
      transactionAmount: assessed.transactionAmount,
      transactionRate: assessed.transactionRate,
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
      fraction: assessed.fraction,
      quantityAfter: assessed.quantityAfter,
      proceeds: assessed.proceeds,
      cashAccountId: assessed.cashAccountId,
      depreciationCharged: assessed.depreciationCharged,
      taxBasisRemoved: assessed.taxPart?.basis ?? 0,
      taxResidualRemoved: assessed.taxPart?.residual ?? 0,
      taxAccumulatedRemoved: assessed.taxPart?.accumulated ?? 0,
      taxOpeningRemoved: assessed.taxPart?.opening ?? 0,
      taxDepreciationCharged: assessed.taxPart?.charged ?? 0,
      fromBranchId: assessed.fromBranchId,
      toBranchId: assessed.toBranchId,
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
    const transfer = request.type === FixedAssetEventType.TRANSFER;
    const earliest = toIsoDate(request.type === FixedAssetEventType.ADDITION || transfer ? asset.acquisitionDate : asset.inServiceDate);
    if (date < earliest) throw new BadRequestError('fixed_assets.event_before_service', { date: earliest });
    // A transfer values nothing: it may fall in a month already charged.
    if (!transfer && asset.depreciatedThrough && toIsoDate(asset.depreciatedThrough) >= endOfMonthIso(date)) {
      throw new ConflictError('fixed_assets.event_month_charged', { number: asset.number, through: toIsoDate(asset.depreciatedThrough) });
    }
    // An event is measured on the carrying amount it finds: every month before its own, charged.
    const monthBefore = previousDay(startOfMonthIso(date));
    const depreciable: DepreciableAsset = (await this.depreciation.depreciables(manager, organizationId, [asset])).get(asset.id) ?? asset;
    if (!transfer && chargesDue(depreciable, monthBefore).length > 0) {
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
    const counter = async (needed: boolean, missing: string, accountId: string | undefined = request.counterAccountId): Promise<string | null> => {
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
      fraction: null,
      quantityAfter: roundQuantity(asset.quantity ?? 1),
      proceeds: null,
      depreciationCharged: 0,
      partCarrying: null,
      fromBranchId: null,
      toBranchId: null,
      transactionCurrency: null,
      transactionAmount: null,
      transactionRate: null,
      surplusAccountId: null,
      cashAccountId: null,
      partExpense: null,
      retainedEarningsAccountId: null,
      taxPart: null,
      source: null,
      lifeExtensionMonths: 0,
      addToTaxBasis: false,
      recoverableAmount: null,
      valuer: null,
      valuerIndependent: null,
    } satisfies Omit<Assessed, 'amount' | 'carryingAfter' | 'accountId' | 'counterAccountId'>;

    if (transfer) return this.assessTransfer(manager, asset, request, base);

    if (request.type === FixedAssetEventType.ADDITION) {
      const extension = Math.trunc(Number(request.lifeExtensionMonths ?? 0));
      if (!Number.isFinite(extension) || extension < 0) throw new BadRequestError('fixed_assets.addition_extension_invalid');
      const capitalization = request.capitalization;
      if (!capitalization) throw new BadRequestError('fixed_assets.capitalization_required');
      // Bought in another currency, its amount is what it cost in it at the rate of its day (IAS 21.21).
      const stated = request.amount !== undefined && request.amount !== null;
      if (!stated && (request.transactionAmount === undefined || request.transactionAmount === null)) {
        throw new BadRequestError('fixed_assets.addition_amount_required');
      }
      const bought = await this.capitalization.settleTransaction(
        manager,
        organizationId,
        { currency: request.transactionCurrency, amount: request.transactionAmount, rate: request.transactionRate, cost: stated ? request.amount : null, date },
        { method: capitalization.method as unknown as CapitalizationRequest['method'], vendorBillId: capitalization.vendorBillId, journalEntryId: capitalization.journalEntryId },
      );
      const amount = roundAmount(bought.cost);
      if (!(toCents(amount) > 0)) throw new BadRequestError('fixed_assets.addition_amount_required');
      let source: Assessed['source'] = null;
      let counterAccountId: string | null = null;
      let offsetInForeign = false;
      if (capitalization.method === FixedAssetEventCapitalization.POSTED) {
        const offset = capitalization.offsetAccountId;
        if (!offset) throw new BadRequestError('fixed_assets.capitalization_offset_required');
        if (registerAccounts.has(offset)) throw new BadRequestError('fixed_assets.event_counter_is_register_account');
        await assertPostableAccount(manager, organizationId, offset);
        offsetInForeign = await this.capitalization.offsetInTransactionCurrency(manager, organizationId, offset, bought.currency);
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
        transactionCurrency: bought.currency,
        transactionAmount: bought.amount,
        transactionRate: bought.rate,
        offsetInForeign,
      };
    }

    if (request.type === FixedAssetEventType.REVALUATION) return this.assessRevaluation(manager, asset, request, mode, { base, policy, depreciable, counter });
    if (request.type === FixedAssetEventType.PARTIAL_DISPOSAL) return this.assessPart(manager, asset, request, mode, { base, policy, depreciable, counter });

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
      counter: (needed: boolean, missing: string, accountId?: string) => Promise<string | null>;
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
   * A part of the asset leaving (IAS 16.67-72): its share — by units, by the part's cost, or as a
   * share — of the cost, the depreciation, the impairment and the residual, charged first for the
   * days of its month it was still used, by the asset's convention; the gain or the loss on what it
   * was sold for; its share of the surplus to retained earnings (16.41), unless the class keeps it;
   * and its share of the tax book. What stays is depreciated as it was, over the life it had.
   */
  private async assessPart(
    manager: EntityManager,
    asset: FixedAsset,
    request: RecordEventRequest,
    mode: Mode,
    context: {
      base: Omit<Assessed, 'amount' | 'carryingAfter' | 'accountId' | 'counterAccountId'>;
      policy: ClassPolicy;
      depreciable: DepreciableAsset;
      counter: (needed: boolean, missing: string, accountId?: string) => Promise<string | null>;
    },
  ): Promise<Assessed> {
    const { base, policy, depreciable, counter } = context;
    const organizationId = asset.organizationId;
    const cost = base.costAfter;
    const quantity = roundQuantity(asset.quantity ?? 1);
    const given = (value: number | null | undefined) => value !== undefined && value !== null && String(value) !== '';
    const measures = [request.units, request.costPortion, request.fraction].filter(given);
    if (measures.length !== 1) throw new BadRequestError('fixed_assets.partial_disposal_measure_required');
    let fraction: number;
    let quantityAfter = quantity;
    let costPart: number | null = null;
    if (given(request.units)) {
      const units = roundQuantity(Number(request.units));
      if (!(units > 0) || !(units < quantity)) throw new BadRequestError('fixed_assets.partial_disposal_units_invalid', { quantity });
      fraction = units / quantity;
      quantityAfter = roundQuantity(quantity - units);
    } else if (given(request.costPortion)) {
      costPart = roundAmount(Number(request.costPortion));
      if (!(toCents(costPart) > 0) || !(toCents(costPart) < toCents(cost))) throw new BadRequestError('fixed_assets.partial_disposal_cost_invalid', { cost });
      fraction = costPart / cost;
    } else {
      fraction = Number(request.fraction);
    }
    fraction = Math.round(fraction * 1e8) / 1e8;
    if (!(fraction > 0 && fraction < 1)) throw new BadRequestError('fixed_assets.partial_disposal_fraction_invalid');
    const share = (value: number) => roundAmount(value * fraction);
    costPart = costPart ?? share(cost);
    const residualPart = share(base.residualAfter);
    const accumulatedPart = share(base.accumulatedAfter);
    const impairmentPart = share(base.impairmentAfter);

    // The part's own month, through the day it leaves, on its share of the asset as it stands.
    const opening = depreciable.yearOpeningAccumulated;
    const part: DepreciableAsset = {
      ...depreciable,
      cost: costPart,
      residualValue: residualPart,
      accumulatedDepreciation: accumulatedPart,
      accumulatedImpairment: impairmentPart,
      yearOpeningAccumulated: opening === null || opening === undefined ? null : share(opening),
    };
    const charged = disposalMonthCharge(part, base.date)?.amount ?? 0;
    let partExpense: Assessed['partExpense'] = null;
    if (toCents(charged) > 0) {
      partExpense = await this.depreciation.accountsFor(manager, organizationId, asset);
      if (!partExpense) throw new BadRequestError('fixed_assets.disposal_depreciation_accounts_missing', { number: asset.number });
    }
    const partCarrying = roundAmount(costPart - accumulatedPart - charged - impairmentPart);

    const proceeds = given(request.proceeds) ? roundAmount(Number(request.proceeds)) : 0;
    if (!(proceeds >= 0)) throw new BadRequestError('fixed_assets.partial_disposal_proceeds_invalid');
    let cashAccountId: string | null = null;
    if (toCents(proceeds) > 0) {
      if (request.cashAccountId) {
        await assertPostableAccount(manager, organizationId, request.cashAccountId);
        cashAccountId = request.cashAccountId;
      } else if (mode === 'record') {
        throw new BadRequestError('fixed_assets.proceeds_account_required');
      }
    }
    const result = roundAmount(proceeds - partCarrying);
    const gain = result > 0;
    const counterAccountId = await counter(
      toCents(result) !== 0,
      gain ? 'fixed_assets.gain_account_required' : 'fixed_assets.loss_account_required',
      gain ? request.gainAccountId : request.lossAccountId,
    );

    // Its share of the surplus is realized as it leaves (16.41) — unless the class keeps it in equity.
    const surplusPart = policy.transfer !== SurplusTransfer.NONE ? share(base.surplusBefore) : 0;
    const retainedEarningsAccountId = toCents(surplusPart) > 0 ? await this.requireRetainedEarnings(manager, organizationId) : null;
    const taxPart = await this.taxBooks.planPart(manager, asset, fraction, base.date, mode === 'record');
    return {
      ...base,
      amount: costPart,
      fraction,
      quantityAfter,
      proceeds,
      depreciationCharged: charged,
      partCarrying,
      costAfter: roundAmount(cost - costPart),
      residualAfter: roundAmount(base.residualAfter - residualPart),
      accumulatedAfter: roundAmount(base.accumulatedAfter - accumulatedPart),
      impairmentAfter: roundAmount(base.impairmentAfter - impairmentPart),
      carryingAfter: roundAmount(base.carryingBefore - (costPart - accumulatedPart - impairmentPart)),
      costChange: -costPart,
      accumulatedEliminated: roundAmount(accumulatedPart + charged),
      impairmentEliminated: impairmentPart,
      surplusChange: -surplusPart || 0,
      surplusAfter: roundAmount(base.surplusBefore - surplusPart),
      deficitAfter: roundAmount(base.deficitAfter * (1 - fraction)),
      resultChange: result || 0,
      resultAccountRequired: toCents(result) !== 0,
      accountId: asset.assetAccountId as string,
      counterAccountId,
      surplusAccountId: toCents(surplusPart) > 0 ? policy.surplusAccountId : null,
      cashAccountId,
      partExpense,
      retainedEarningsAccountId,
      taxPart,
    };
  }

  /**
   * A move to another branch, on a day: after every event of the asset that stands, so its history
   * reads in order. It values nothing and posts nothing — the ledger keeps no branch on its lines.
   */
  private async assessTransfer(
    manager: EntityManager,
    asset: FixedAsset,
    request: RecordEventRequest,
    base: Omit<Assessed, 'amount' | 'carryingAfter' | 'accountId' | 'counterAccountId'>,
  ): Promise<Assessed> {
    const from = asset.branchId ?? null;
    const to = request.toBranchId ?? null;
    if (to === from) throw new BadRequestError('fixed_assets.transfer_same_branch');
    if (to) {
      const [branch] = await manager.query<Array<{ id: string }>>(
        `SELECT "id" FROM "branches" WHERE "id" = $1 AND "organization_id" = $2 AND "is_active" = true`,
        [to, asset.organizationId],
      );
      if (!branch) throw new BadRequestError('fixed_assets.branch_not_found');
    }
    const [latest] = await manager.query<Array<{ date: string | null }>>(
      `SELECT MAX("date")::text AS date FROM "fixed_asset_events" WHERE "organization_id" = $1 AND "fixed_asset_id" = $2 AND "voided_at" IS NULL`,
      [asset.organizationId, asset.id],
    );
    if (latest?.date && base.date < latest.date) throw new ConflictError('fixed_assets.transfer_before_latest_event', { date: latest.date });
    return {
      ...base,
      amount: 0,
      carryingAfter: base.carryingBefore,
      accountId: asset.assetAccountId as string,
      counterAccountId: null,
      fromBranchId: from,
      toBranchId: to,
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
      if (event.type === FixedAssetEventType.PARTIAL_DISPOSAL && event.fraction) {
        // What left took its share of the asset that was never impaired, too.
        charge(previousDay(startOfMonthIso(event.date)));
        const kept = 1 - event.fraction;
        state.cost = roundAmount(state.cost * kept);
        state.residualValue = roundAmount(state.residualValue * kept);
        state.accumulatedDepreciation = roundAmount(state.accumulatedDepreciation * kept);
        continue;
      }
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
    if (assessed.type === FixedAssetEventType.TRANSFER) return null;
    const organizationId = asset.organizationId;
    const label = `${asset.number} ${asset.name}`;
    const keys: Readonly<Record<string, string>> = NARRATIVES[assessed.type as Exclude<FixedAssetEventType, FixedAssetEventType.TRANSFER>];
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
    // A line that keeps what a purchase cost in its own currency, and at which rate (IAS 21.21).
    type Foreign = { currencyCode: string; amount: number; exchangeRate: number };
    const push = async (accountId: string | null, signed: number, text: LedgerText, originDate?: string, foreign?: Foreign) => {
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
        ...(foreign
          ? { currencyCode: foreign.currencyCode, exchangeRate: foreign.exchangeRate, ...(debit > 0 ? { foreignCurrencyDebit: foreign.amount } : { foreignCurrencyCredit: foreign.amount }) }
          : {}),
        valuations: [{ ledgerId: await ledger(), debit, credit }],
      });
    };
    // What the event's figures consume was measured when the asset's value last was: its
    // acquisition, or its latest revaluation (FIN-AC-04, IAS 29.18).
    const origin = valuationOrigin(asset);
    const counterAccountId = assessed.counterAccountId;
    const surplusAccountId = assessed.surplusAccountId;
    switch (assessed.type) {
      case FixedAssetEventType.ADDITION: {
        // An addition is a cost of its own day; bought in another currency, its lines say so.
        const bought: Foreign | undefined = assessed.transactionCurrency
          ? { currencyCode: assessed.transactionCurrency, amount: roundAmount(Number(assessed.transactionAmount)), exchangeRate: roundAmount(Number(assessed.transactionRate), 6) }
          : undefined;
        await push(assessed.accountId, assessed.amount, words.register, assessed.date, bought);
        await push(counterAccountId, -assessed.amount, words.counter, undefined, assessed.offsetInForeign ? bought : undefined);
        break;
      }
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
      case FixedAssetEventType.PARTIAL_DISPOSAL: {
        // The part's own month first, as a disposal charges the month an asset leaves in; then its
        // share leaves from where it was measured, and what it was sold for comes in.
        if (toCents(assessed.depreciationCharged) > 0 && assessed.partExpense) {
          lines.push(
            ...(await this.depreciation.chargeLines(
              manager,
              organizationId,
              asset,
              { periodEnd: endOfMonthIso(assessed.date), amount: assessed.depreciationCharged },
              assessed.partExpense,
              await ledger(),
            )),
          );
        }
        const impairmentAccountId = asset.impairmentAccountId ?? asset.accumulatedDepreciationAccountId;
        await push(assessed.cashAccountId, assessed.proceeds ?? 0, words.proceeds);
        await push(asset.accumulatedDepreciationAccountId, assessed.accumulatedEliminated, words.accumulated, origin);
        await push(impairmentAccountId, assessed.impairmentEliminated, words.impairment, origin);
        await push(assessed.accountId, assessed.costChange, words.cost, origin);
        await push(counterAccountId, -assessed.resultChange, assessed.resultChange > 0 ? words.gain : words.loss);
        if (toCents(assessed.surplusChange) < 0 && surplusAccountId && assessed.retainedEarningsAccountId) {
          lines.push(
            ...(await this.depreciation.surplusTransferLines(manager, organizationId, asset, null, -assessed.surplusChange, surplusAccountId, assessed.retainedEarningsAccountId, await ledger())),
          );
        }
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
    const retainedEarnings = (await determineAccounts(manager, organizationId, [AccountRole.RETAINED_EARNINGS]))[AccountRole.RETAINED_EARNINGS];
    if (!retainedEarnings) throw new BadRequestError('fixed_assets.retained_earnings_account_required');
    return retainedEarnings;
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
      transactionCurrency: event.transactionCurrency,
      transactionAmount: event.transactionAmount,
      transactionRate: event.transactionRate,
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
      fraction: event.fraction,
      quantityBefore: event.quantityBefore,
      quantityAfter: event.quantityAfter,
      proceeds: event.proceeds,
      cashAccountId: event.cashAccountId,
      depreciationCharged: event.depreciationCharged,
      taxBasisRemoved: event.taxBasisRemoved,
      taxAccumulatedRemoved: event.taxAccumulatedRemoved,
      fromBranchId: event.fromBranchId,
      toBranchId: event.toBranchId,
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
  [FixedAssetEventType.PARTIAL_DISPOSAL]: {
    header: 'ledger.fixed_asset.partial_disposal_entry',
    proceeds: 'ledger.fixed_asset.partial_proceeds',
    accumulated: 'ledger.fixed_asset.partial_accumulated',
    impairment: 'ledger.fixed_asset.partial_impairment',
    cost: 'ledger.fixed_asset.partial_cost',
    gain: 'ledger.fixed_asset.partial_gain',
    loss: 'ledger.fixed_asset.partial_loss',
  },
} as const satisfies Record<Exclude<FixedAssetEventType, FixedAssetEventType.TRANSFER>, Record<string, string>>;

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
    fraction: assessed.fraction,
    quantityAfter: assessed.quantityAfter,
    proceeds: assessed.proceeds,
    depreciationCharged: assessed.depreciationCharged,
    partCarrying: assessed.partCarrying,
    fromBranchId: assessed.fromBranchId,
    toBranchId: assessed.toBranchId,
    transactionCurrency: assessed.transactionCurrency,
    transactionAmount: assessed.transactionAmount,
    transactionRate: assessed.transactionRate,
  };
}

/** Units as the register keeps them: four decimals. */
function roundQuantity(value: number): number {
  return Math.round(Number(value) * 10_000) / 10_000;
}
