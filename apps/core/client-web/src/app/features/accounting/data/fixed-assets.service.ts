import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { Page } from '../../../core/api/page';
import type { DepreciationConvention, LocalizedName } from '@virtex/shared/types';
import { toCents } from '@virtex/shared/money';

export type FixedAssetStatus = 'IN_USE' | 'DISPOSED' | 'SOLD';
export type DepreciationMethod = 'STRAIGHT_LINE' | 'DOUBLE_DECLINING_BALANCE' | 'SUM_OF_YEARS_DIGITS' | 'DECLINING_BALANCE';

export const DEPRECIATION_METHODS: readonly DepreciationMethod[] = [
  'STRAIGHT_LINE',
  'DOUBLE_DECLINING_BALANCE',
  'SUM_OF_YEARS_DIGITS',
  // A yearly rate on what is left at the start of each fiscal year, as tax laws state it.
  'DECLINING_BALANCE',
];

/** How an asset's cost entered the ledger (FINB-15). */
export type CapitalizationMethod = 'VENDOR_BILL' | 'JOURNAL_ENTRY' | 'POSTED' | 'UNLINKED';

/** How a registration, or a correction, says the cost entered the ledger. */
export interface CapitalizationInput {
  method: Exclude<CapitalizationMethod, 'UNLINKED'>;
  vendorBillId?: string;
  journalEntryId?: string;
  /** `POSTED`: what the acquisition is credited to. */
  offsetAccountId?: string;
  /** `POSTED`: the entry's date; the acquisition's when left out. */
  date?: string;
}

/** A purchase or an entry that debited a fixed-asset account, with what is left to register. */
export interface CapitalizationSource {
  kind: 'VENDOR_BILL' | 'JOURNAL_ENTRY';
  /** The bill's id for a bill; the entry's for an entry. */
  id: string;
  journalEntryId: string;
  entryNumber: string | null;
  date: string;
  reference: string | null;
  supplier: string | null;
  accountId: string;
  accountCode: string;
  accountName: LocalizedName;
  debited: number;
  registered: number;
  available: number;
}

export interface CapitalizationSourceQuery {
  accountId?: string | null;
  vendorBillId?: string | null;
  journalEntryId?: string | null;
  search?: string | null;
  page?: number;
  pageSize?: number;
}

/**
 * What an account of the register keeps: assets' cost, their accumulated depreciation, or both — a
 * register that credits depreciation to the asset account itself.
 */
export type ReconciliationRole = 'COST' | 'ACCUMULATED' | 'IMPAIRMENT' | 'BOTH' | 'SURPLUS';

/** One account of the register against the ledger on a day, in the sense the account keeps. */
export interface ReconciliationAccount {
  accountId: string;
  code: string;
  name: LocalizedName;
  role: ReconciliationRole;
  /** The assets standing on it that day: acquired, and not disposed of. */
  assets: number;
  register: number;
  ledger: number;
  /** The ledger less the register: `untraced − unlinked`, to the cent. */
  difference: number;
  /** What the ledger has here that no asset is behind. */
  untraced: number;
  /** What the register has here, or took out, with no source in the ledger that day. */
  unlinked: number;
}

export interface ReconciliationReport {
  asOf: string;
  accounts: ReconciliationAccount[];
  /** Every account in debit terms: the register's net carrying amount against the ledger's. */
  totals: { register: number; ledger: number; difference: number; untraced: number; unlinked: number };
  counts: { unlinkedAssets: number; untracedPostings: number };
}

/** Why an asset's cost is not in the ledger on the day. */
export type UnlinkedReason = 'NEVER_LINKED' | 'SOURCE_NOT_POSTED' | 'SOURCE_REVERSED' | 'SOURCE_LATER';

/** An asset the register carries, or carried and disposed of, with no source in the ledger that day. */
export interface UnlinkedAsset {
  id: string;
  number: string;
  name: string;
  /** The asset's own cost, or a later one added to it (FINB-16). */
  kind: 'ASSET' | 'ADDITION';
  eventId: string | null;
  /** When it was capitalized: the acquisition, or the addition. */
  date: string;
  accountId: string | null;
  accumulatedAccountId: string | null;
  cost: number;
  openingAccumulated: number;
  reason: UnlinkedReason;
  entryId: string | null;
  entryNumber: string | null;
  entryDate: string | null;
  disposalDate: string | null;
}

/** A movement of the ledger on the register's accounts that no asset is behind. */
export interface UntracedPosting {
  entryId: string;
  entryNumber: string | null;
  date: string;
  description: string;
  accountId: string;
  amount: number;
}

/** How a tax book depreciates: what tax laws state (FINB-16). */
export type TaxDepreciationMethod = 'STRAIGHT_LINE' | 'DECLINING_BALANCE';
export const TAX_DEPRECIATION_METHODS: readonly TaxDepreciationMethod[] = ['STRAIGHT_LINE', 'DECLINING_BALANCE'];

/** An asset's tax book, as the register shows it: kept beside the accounting book, posted nowhere. */
export interface TaxBookSummary {
  id: string;
  /** The authority's category: `DO-2`. */
  taxCategoryCode: string | null;
  method: TaxDepreciationMethod;
  /** The yearly rate, as a fraction: 0.25 for 25 %. */
  annualRate: number;
  convention: DepreciationConvention;
  /** The basis it depreciates. */
  cost: number;
  openingAccumulated: number;
  /** `YYYY-MM`, the last month the opening balance covers. */
  openingThrough: string | null;
  accumulatedDepreciation: number;
  taxValue: number;
  depreciatedThrough: string | null;
  closedOn: string | null;
  /** Once it has charged a month, its basis, opening and convention are fixed. */
  chargedMonths: number;
}

/** The terms a tax book is opened or edited with; what is left out comes from the category. */
export interface TaxBookInput {
  taxCategoryCode?: string | null;
  method?: TaxDepreciationMethod;
  annualRate?: number;
  convention?: DepreciationConvention;
  cost?: number;
  openingAccumulated?: number;
  /** `YYYY-MM`. */
  openingThrough?: string | null;
}

/** How a class of assets is carried after it is recognised (IAS 16.29): one model for the whole class. */
export type MeasurementModel = 'COST' | 'REVALUATION';
export const MEASUREMENT_MODELS: readonly MeasurementModel[] = ['COST', 'REVALUATION'];

/** When a revalued asset's surplus passes to retained earnings (IAS 16.41). */
export type SurplusTransfer = 'NONE' | 'ON_USE' | 'ON_DISPOSAL';
export const SURPLUS_TRANSFERS: readonly SurplusTransfer[] = ['ON_USE', 'ON_DISPOSAL', 'NONE'];

/** A category of assets and what an asset of it starts with (FINB-16). */
export interface FixedAssetCategory {
  id: string;
  code: string;
  name: string;
  nameTranslations: LocalizedName;
  description: string | null;
  usefulLifeMonths: number | null;
  depreciationMethod: DepreciationMethod | null;
  decliningAnnualRate: number | null;
  depreciationConvention: DepreciationConvention | null;
  /** The share of the cost left at the end, as a fraction. */
  residualRate: number;
  assetAccountId: string | null;
  accumulatedDepreciationAccountId: string | null;
  depreciationExpenseAccountId: string | null;
  gainOnDisposalAccountId: string | null;
  lossOnDisposalAccountId: string | null;
  /** Where its assets' impairments are credited; their accumulated depreciation account when null. */
  impairmentAccountId: string | null;
  /** How the class is carried, the equity account of its revaluation surplus, and when the surplus is realized. */
  measurementModel: MeasurementModel;
  revaluationSurplusAccountId: string | null;
  surplusTransfer: SurplusTransfer;
  taxCategoryCode: string | null;
  taxMethod: TaxDepreciationMethod | null;
  taxAnnualRate: number | null;
  isActive: boolean;
}

export type FixedAssetCategoryInput = Partial<Omit<FixedAssetCategory, 'id'>>;

/** The tax categories the company's market fixes, at the authority's rates. */
export interface TaxCategoryCatalogue {
  authority: string;
  caveatKey: string;
  categories: Array<{ code: string; nameKey: string; method: TaxDepreciationMethod; annualRate: number; legalBasis: string }>;
}

/** One asset in a period's tax depreciation. */
export interface TaxDepreciationRow {
  assetId: string;
  number: string;
  name: string;
  categoryCode: string | null;
  categoryName: string | null;
  categoryNameTranslations: LocalizedName | null;
  taxCategoryCode: string | null;
  method: TaxDepreciationMethod;
  annualRate: number;
  inServiceDate: string;
  disposalDate: string | null;
  basis: number;
  openingAccumulated: number;
  deduction: number;
  /** What parts that left in the period took of what had been deducted: opening + deduction − retired = closing. */
  retired: number;
  closingAccumulated: number;
  taxValue: number;
  accountingDepreciation: number;
  accountingCarrying: number | null;
  /** The carrying amount less the tax value (IAS 12); null for an asset that left. */
  difference: number | null;
}

export interface TaxDepreciationTotals {
  basis: number;
  openingAccumulated: number;
  deduction: number;
  /** What parts that left in the period took of what had been deducted: opening + deduction − retired = closing. */
  retired: number;
  closingAccumulated: number;
  taxValue: number;
  accountingDepreciation: number;
  accountingCarrying: number;
  difference: number;
}

export interface TaxDepreciationReport {
  period: { from: string; to: string };
  totals: TaxDepreciationTotals & { assets: number };
  byTaxCategory: Array<TaxDepreciationTotals & { taxCategoryCode: string | null; method: TaxDepreciationMethod; annualRate: number; assets: number }>;
  assets: Page<TaxDepreciationRow>;
}

export interface TaxDepreciationQuery {
  /** `YYYY-MM` through `YYYY-MM`. */
  from: string;
  to: string;
  taxCategoryCode?: string | null;
  page?: number;
  pageSize?: number;
}

/** One asset of the register, as the server returns it. */
export interface FixedAsset {
  id: string;
  number: string;
  name: string;
  description: string | null;
  branchId: string | null;
  acquisitionDate: string;
  inServiceDate: string;
  cost: number;
  /** Bought in another currency (IAS 21.21): which, for how much in it, at the rate of its day. */
  transactionCurrency: string | null;
  transactionAmount: number | null;
  transactionRate: number | null;
  /** The units it groups — a hundred chairs as one asset —; one for a single thing. */
  quantity: number;
  residualValue: number;
  usefulLifeMonths: number;
  depreciationMethod: DepreciationMethod;
  /** The yearly rate of a `DECLINING_BALANCE` method, as a fraction. */
  decliningAnnualRate: number | null;
  /** How the month it entered service, and the month it leaves, are charged (FINB-12). */
  depreciationConvention: DepreciationConvention;
  categoryId: string | null;
  /** Present on one asset — with how its class is carried; the list carries it too. */
  category?: {
    id: string;
    code: string;
    name: string;
    nameTranslations: LocalizedName;
    measurementModel?: MeasurementModel;
    surplusTransfer?: SurplusTransfer;
  } | null;
  /** Present on one asset read on its own; null when it keeps none. */
  taxBook?: TaxBookSummary | null;
  /** How its cost entered the ledger, and the entry or the bill that carried it (FINB-15). */
  capitalizationMethod: CapitalizationMethod;
  capitalizationEntryId: string | null;
  capitalizationOffsetAccountId: string | null;
  bookValue: number;
  accumulatedDepreciation: number;
  /** What impairments wrote it down by, net of their reversals (IAS 36, FINB-16). */
  accumulatedImpairment: number;
  /** The day its carrying amount is measured from: its latest revaluation; null while carried at cost. */
  revaluedOn: string | null;
  /** Its revaluation surplus in equity (IAS 16.39). */
  revaluationSurplus: number;
  /** What an increase would reverse in the result first: the decreases the result took, less what the depreciation gave back. */
  revaluationDeficit: number;
  /** What its disposal moved from the surplus to retained earnings. */
  disposalSurplusTransfer: number;
  openingAccumulatedDepreciation: number;
  depreciatedThrough: string | null;
  status: FixedAssetStatus;
  assetAccountId: string | null;
  accumulatedDepreciationAccountId: string | null;
  /** Where its impairments are credited; its accumulated depreciation account when null. */
  impairmentAccountId: string | null;
  depreciationExpenseAccountId: string | null;
  vendorBillId: string | null;
  disposalDate: string | null;
  disposalProceeds: number | null;
  disposalReason: string | null;
  disposalJournalEntryId: string | null;
  createdAt: string;
  /** Listed as the register stood on a day (`asOf`): its figures then, and where it was. */
  onDay?: AssetOnDay;
}

/** An asset as the register stood on a day (FINB-16): its figures then, and where it was. */
export interface AssetOnDay {
  date: string;
  cost: number;
  accumulatedDepreciation: number;
  accumulatedImpairment: number;
  bookValue: number;
  branchId: string | null;
}

/** What happened to an asset's value after it was registered (FINB-16). */
export type FixedAssetEventType = 'ADDITION' | 'IMPAIRMENT' | 'IMPAIRMENT_REVERSAL' | 'REVALUATION' | 'PARTIAL_DISPOSAL' | 'TRANSFER';

/** An event of an asset, as the register shows it. */
export interface FixedAssetEvent {
  id: string;
  type: FixedAssetEventType;
  date: string;
  /** The addition, the loss, the write-back; for a revaluation, by how much the carrying amount moved. */
  amount: number;
  recoverableAmount: number | null;
  /** A revaluation's fair value on the day. */
  fairValue: number | null;
  lifeExtensionMonths: number;
  taxBasisIncrease: number;
  /** An addition bought in another currency: which, for how much in it, at which rate. */
  transactionCurrency: string | null;
  transactionAmount: number | null;
  transactionRate: number | null;
  accountId: string;
  capitalizationMethod: 'VENDOR_BILL' | 'JOURNAL_ENTRY' | 'POSTED' | null;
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
  /** A revaluation: what it moved the cost by, and eliminated of the depreciation and impairment (IAS 16.35(b)). */
  costChange: number;
  accumulatedEliminated: number;
  impairmentEliminated: number;
  /** What the surplus took (a credit positive) and the result (an income positive). */
  surplusBefore: number;
  surplusChange: number;
  deficitBefore: number;
  resultChange: number;
  valuer: string | null;
  valuerIndependent: boolean | null;
  /** A part leaving: its share, the units before and after, what it was sold for, its last days' charge, what its tax book lost. */
  fraction: number | null;
  quantityBefore: number;
  quantityAfter: number;
  proceeds: number | null;
  cashAccountId: string | null;
  depreciationCharged: number;
  taxBasisRemoved: number;
  taxAccumulatedRemoved: number;
  /** A transfer: from which branch, to which. */
  fromBranchId: string | null;
  toBranchId: string | null;
  reason: string;
  createdByUserId: string | null;
  createdAt: string;
  voidedAt: string | null;
  voidedByUserId: string | null;
  voidReason: string | null;
  voidJournalEntryId: string | null;
  voidJournalEntryNumber: string | null;
  /** The one that can be voided now: the latest standing, with nothing charged since its month. */
  voidable: boolean;
}

/** An event as the form states it; which fields it needs depends on its type. */
export interface FixedAssetEventInput {
  type: FixedAssetEventType;
  date: string;
  reason: string;
  amount?: number;
  /** `ADDITION` bought in another currency: its code, what it cost in it, the rate of its day (the company's when left out). */
  transactionCurrency?: string;
  transactionAmount?: number;
  transactionRate?: number;
  lifeExtensionMonths?: number;
  addToTaxBasis?: boolean;
  capitalization?: Omit<CapitalizationInput, 'date'>;
  recoverableAmount?: number;
  residualValue?: number;
  counterAccountId?: string;
  /** `REVALUATION`: the fair value, the useful life revised with it, the valuer. */
  fairValue?: number;
  usefulLifeMonths?: number;
  valuer?: string;
  valuerIndependent?: boolean;
  /** `PARTIAL_DISPOSAL`: what leaves, by one measure; what it was sold for and where it goes. */
  units?: number;
  costPortion?: number;
  fraction?: number;
  proceeds?: number;
  cashAccountId?: string;
  gainAccountId?: string;
  lossAccountId?: string;
  /** `TRANSFER`: the branch it moves to; null for none. */
  toBranchId?: string | null;
}

/** What an event would record, worked out by the server the way recording it does. */
export interface FixedAssetEventAssessment {
  type: FixedAssetEventType;
  date: string;
  carryingBefore: number;
  amount: number;
  carryingAfter: number;
  costAfter: number;
  accumulatedAfter: number;
  lifeAfter: number;
  residualAfter: number;
  impairmentAfter: number;
  carryingWithoutImpairment: number | null;
  reversalCap: number | null;
  fairValue: number | null;
  costChange: number;
  accumulatedEliminated: number;
  impairmentEliminated: number;
  /** Months of service before the event's month: what a revised life must exceed. */
  monthsElapsed: number;
  surplusBefore: number;
  surplusChange: number;
  surplusAfter: number;
  /** What an increase reverses in the result first, on the day (IAS 16.39, IAS 36.117). */
  reversibleInResult: number;
  resultChange: number;
  deficitAfter: number;
  /** Whether the result takes a part: its account is then required. */
  resultAccountRequired: boolean;
  measurementModel: MeasurementModel;
  revalued: boolean;
  /** A part leaving: its share, the units left, what it was sold for, its last days' charge, what it carried. */
  fraction: number | null;
  quantityAfter: number;
  proceeds: number | null;
  depreciationCharged: number;
  partCarrying: number | null;
  fromBranchId: string | null;
  toBranchId: string | null;
  /** An addition bought in another currency: which, for how much in it, at which rate. */
  transactionCurrency: string | null;
  transactionAmount: number | null;
  transactionRate: number | null;
}

/** An asset of a class, as its revaluation lists it (IAS 16.36). */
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

/**
 * A class revalued at once: every asset of it in use, on one day. What the result takes goes to the
 * gain account where an increase reverses an earlier decrease, to the loss account where a decrease
 * goes beyond the surplus.
 */
export interface ClassRevaluationInput {
  date: string;
  reason: string;
  gainAccountId?: string;
  lossAccountId?: string;
  valuer?: string;
  valuerIndependent?: boolean;
  assets: Array<{ assetId: string; fairValue: number; residualValue?: number; usefulLifeMonths?: number }>;
}

export interface ClassRevaluationAssessment {
  categoryId: string;
  date: string;
  assets: Array<{ id: string; number: string; name: string; assessment: FixedAssetEventAssessment }>;
  totals: { carryingBefore: number; fairValue: number; surplusChange: number; resultChange: number };
  gainAccountRequired: boolean;
  lossAccountRequired: boolean;
}

export interface FixedAssetInput {
  name: string;
  description?: string | null;
  branchId?: string | null;
  categoryId?: string | null;
  acquisitionDate: string;
  inServiceDate?: string;
  /** In the books' currency; left out when bought in another, it is the amount at the rate. */
  cost?: number;
  /** Bought in another currency: its code, what it cost in it, the rate of its day (the company's when left out). */
  transactionCurrency?: string | null;
  transactionAmount?: number | null;
  transactionRate?: number | null;
  /** The units it groups; one when left out. */
  quantity?: number;
  residualValue?: number;
  usefulLifeMonths?: number;
  depreciationMethod?: DepreciationMethod;
  decliningAnnualRate?: number | null;
  /** Left out, the company's convention. */
  depreciationConvention?: DepreciationConvention;
  assetAccountId?: string;
  accumulatedDepreciationAccountId?: string;
  depreciationExpenseAccountId?: string | null;
  /** Where its impairments are credited; its accumulated depreciation account when null. */
  impairmentAccountId?: string | null;
  vendorBillId?: string | null;
  openingAccumulatedDepreciation?: number;
  /** `YYYY-MM`. */
  openingDepreciatedThrough?: string;
  /** Left out, the category's terms; null keeps no tax book (or removes one that has charged nothing). */
  taxBook?: TaxBookInput | null;
  /** How its cost entered the ledger: required to register one, changed on its own afterwards. */
  capitalization?: CapitalizationInput;
}

export interface DisposeAssetInput {
  disposalDate: string;
  salePrice: number;
  disposalReason: string;
  cashAccountId?: string;
  gainOnDisposalAccountId?: string;
  lossOnDisposalAccountId?: string;
}

export interface ScheduledCharge {
  periodEnd: string;
  amount: number;
  accumulatedAfter: number;
  bookValueAfter: number;
}

export interface FixedAssetSchedule {
  posted: Array<ScheduledCharge & { journalEntryId: string; runId: string | null }>;
  projected: ScheduledCharge[];
  /** The tax book's months and the rest of its schedule; null when the asset keeps none. */
  taxBook: {
    book: TaxBookSummary;
    /** The month (1–12) the company's fiscal year starts in. */
    fiscalYearStartMonth: number;
    posted: Array<ScheduledCharge & { runId: string | null }>;
    projected: ScheduledCharge[];
  } | null;
}

export interface DepreciationRunResult {
  periodEnd: string;
  /** The run's record, or null when nothing was due (and for a preview). */
  runId: string | null;
  journalEntryId: string | null;
  total: number;
  /** Each asset charged; what its months move from its revaluation surplus to retained earnings (IAS 16.41). */
  assets: Array<{ id: string; number: string; name: string; months: number; amount: number; surplusTransfer: number }>;
  surplusTransfer: number;
  /** Assets due a charge left out, and why: `missing_accounts`, `missing_retained_earnings`. */
  skipped: Array<{ id: string; number: string; name: string; reason: string }>;
  /** What it charges in the tax books: recorded, posted nowhere (FINB-16). */
  tax: { total: number; assets: Array<{ id: string; number: string; name: string; months: number; amount: number }> };
  /**
   * Whether the run can be posted: a month that has not ended yet in the company's calendar can be
   * previewed, not posted — the reason comes as a message key with its values.
   */
  postable: boolean;
  notPostable: { key: string; params: Record<string, unknown> } | null;
}

/** What set a depreciation run going. */
export type DepreciationRunTrigger = 'SCHEDULE' | 'PERIOD_CLOSE' | 'MANUAL' | 'DISPOSAL';

/** A run that charged something: when, why, who, through which month, and how much. */
export interface DepreciationRunSummary {
  id: string;
  periodEnd: string;
  trigger: DepreciationRunTrigger;
  fixedAsset: { id: string; number: string; name: string } | null;
  ranByUserId: string | null;
  ranByName: string | null;
  assetCount: number;
  chargeCount: number;
  total: number;
  /** The tax book's months it charged, and their total. */
  taxChargeCount: number;
  taxTotal: number;
  createdAt: string;
}

export interface DepreciationRunDetail extends DepreciationRunSummary {
  charges: Array<{
    fixedAssetId: string;
    number: string;
    name: string;
    periodEnd: string;
    amount: number;
    accumulatedAfter: number;
    bookValueAfter: number;
    /** What the month moved from the asset's revaluation surplus to retained earnings. */
    surplusTransfer: number;
    journalEntryId: string;
  }>;
  entries: Array<{ id: string; entryNumber: string | null; date: string; total: number }>;
  taxCharges: Array<{
    fixedAssetId: string;
    number: string;
    name: string;
    periodEnd: string;
    amount: number;
    accumulatedAfter: number;
    bookValueAfter: number;
  }>;
}

export interface DepreciationRunQuery {
  trigger?: DepreciationRunTrigger | null;
  fixedAssetId?: string | null;
  page?: number;
  pageSize?: number;
}

export interface FixedAssetQuery {
  status?: FixedAssetStatus | null;
  search?: string | null;
  /** With `asOf`, the branch it was at that day. */
  branchId?: string | null;
  categoryId?: string | null;
  /** The register on a day: what was held then, at its figures and branch of that day. */
  asOf?: string | null;
  page?: number;
  pageSize?: number;
}

/**
 * Whether a month has been charged here. Once one has, what valued the asset is fixed; see the
 * server's `FixedAssetsService.update`. Every charge is positive and only a run moves the total
 * off its opening balance, so the comparison is exact.
 */
export function hasBeenDepreciated(asset: Pick<FixedAsset, 'accumulatedDepreciation' | 'openingAccumulatedDepreciation'>): boolean {
  return toCents(asset.accumulatedDepreciation) > toCents(asset.openingAccumulatedDepreciation);
}

/** The fixed-asset register (audit H-21). */
@Injectable({ providedIn: 'root' })
export class FixedAssetsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/fixed-assets`;

  list(query: FixedAssetQuery = {}): Observable<Page<FixedAsset>> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== null && value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<Page<FixedAsset>>(this.base, { params });
  }

  get(id: string): Observable<FixedAsset> {
    return this.http.get<FixedAsset>(`${this.base}/${id}`);
  }

  schedule(id: string): Observable<FixedAssetSchedule> {
    return this.http.get<FixedAssetSchedule>(`${this.base}/${id}/schedule`);
  }

  create(input: FixedAssetInput): Observable<FixedAsset> {
    return this.http.post<FixedAsset>(this.base, input);
  }

  update(id: string, input: Partial<FixedAssetInput>): Observable<FixedAsset> {
    return this.http.patch<FixedAsset>(`${this.base}/${id}`, input);
  }

  remove(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${id}`);
  }

  dispose(id: string, input: DisposeAssetInput): Observable<FixedAsset> {
    return this.http.post<FixedAsset>(`${this.base}/${id}/dispose`, input);
  }

  /** What a run through the month (`YYYY-MM`) would charge. */
  previewDepreciation(period: string): Observable<DepreciationRunResult> {
    return this.http.get<DepreciationRunResult>(`${this.base}/depreciation-runs/preview`, { params: { period } });
  }

  runDepreciation(period: string): Observable<DepreciationRunResult> {
    return this.http.post<DepreciationRunResult>(`${this.base}/depreciation-runs`, { period });
  }

  listRuns(query: DepreciationRunQuery = {}): Observable<Page<DepreciationRunSummary>> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== null && value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<Page<DepreciationRunSummary>>(`${this.base}/depreciation-runs`, { params });
  }

  getRun(id: string): Observable<DepreciationRunDetail> {
    return this.http.get<DepreciationRunDetail>(`${this.base}/depreciation-runs/${id}`);
  }

  // ── How the cost entered the ledger, and the register against it (FINB-15) ────────────────

  /** Record, or correct, how an asset's cost entered the ledger. */
  capitalize(id: string, input: CapitalizationInput): Observable<FixedAsset> {
    return this.http.post<FixedAsset>(`${this.base}/${id}/capitalization`, input);
  }

  // ── Events of an asset (FINB-16) ─────────────────────────────────────────────────────────

  /** What happened to the asset's value after it was registered, oldest first. */
  events(id: string): Observable<FixedAssetEvent[]> {
    return this.http.get<FixedAssetEvent[]>(`${this.base}/${id}/events`);
  }

  /** What an event would record, without recording it. */
  previewEvent(id: string, input: FixedAssetEventInput): Observable<FixedAssetEventAssessment> {
    return this.http.post<FixedAssetEventAssessment>(`${this.base}/${id}/events/preview`, input);
  }

  recordEvent(id: string, input: FixedAssetEventInput): Observable<FixedAssetEvent> {
    return this.http.post<FixedAssetEvent>(`${this.base}/${id}/events`, input);
  }

  /** Void the latest event, while nothing was charged after its month. */
  voidEvent(id: string, eventId: string, reason: string): Observable<FixedAssetEvent> {
    return this.http.post<FixedAssetEvent>(`${this.base}/${id}/events/${eventId}/void`, { reason });
  }

  // ── A class revalued at once (IAS 16.36) ───────────────────────────────────────────────────

  /** The class's assets in use, each with its carrying amount. */
  classMembers(categoryId: string): Observable<ClassMember[]> {
    return this.http.get<ClassMember[]>(`${this.base}/categories/${categoryId}/revaluation`);
  }

  previewClassRevaluation(categoryId: string, input: ClassRevaluationInput): Observable<ClassRevaluationAssessment> {
    return this.http.post<ClassRevaluationAssessment>(`${this.base}/categories/${categoryId}/revaluation/preview`, input);
  }

  revalueClass(categoryId: string, input: ClassRevaluationInput): Observable<FixedAssetEvent[]> {
    return this.http.post<FixedAssetEvent[]>(`${this.base}/categories/${categoryId}/revaluation`, input);
  }

  /** The purchases and entries that debited a fixed-asset account and still have cost to register. */
  capitalizationSources(query: CapitalizationSourceQuery = {}): Observable<Page<CapitalizationSource>> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== null && value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<Page<CapitalizationSource>>(`${this.base}/capitalization-sources`, { params });
  }

  /** The register against the ledger on a day, account by account. */
  reconciliation(asOf: string): Observable<ReconciliationReport> {
    return this.http.get<ReconciliationReport>(`${this.base}/reconciliation`, { params: { asOf } });
  }

  /** The assets whose cost is not in the ledger on the day, and why, by page. */
  unlinkedAssets(asOf: string, page = 1, pageSize = 50): Observable<Page<UnlinkedAsset>> {
    return this.http.get<Page<UnlinkedAsset>>(`${this.base}/reconciliation/unlinked-assets`, { params: { asOf, page, pageSize } });
  }

  /** What the ledger moved on the register's accounts by the day with no asset behind it, by page. */
  untracedPostings(asOf: string, page = 1, pageSize = 50): Observable<Page<UntracedPosting>> {
    return this.http.get<Page<UntracedPosting>>(`${this.base}/reconciliation/untraced-postings`, { params: { asOf, page, pageSize } });
  }

  // ── Categories and the tax book (FINB-16) ────────────────────────────────────────────────

  listCategories(includeInactive = false): Observable<FixedAssetCategory[]> {
    const params = includeInactive ? new HttpParams().set('includeInactive', 'true') : undefined;
    return this.http.get<FixedAssetCategory[]>(`${this.base}/categories`, { params });
  }

  getCategory(id: string): Observable<FixedAssetCategory> {
    return this.http.get<FixedAssetCategory>(`${this.base}/categories/${id}`);
  }

  createCategory(input: FixedAssetCategoryInput): Observable<FixedAssetCategory> {
    return this.http.post<FixedAssetCategory>(`${this.base}/categories`, input);
  }

  updateCategory(id: string, input: FixedAssetCategoryInput): Observable<FixedAssetCategory> {
    return this.http.patch<FixedAssetCategory>(`${this.base}/categories/${id}`, input);
  }

  removeCategory(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/categories/${id}`);
  }

  /** The tax categories the company's market fixes; null where it fixes none. */
  taxCategories(): Observable<TaxCategoryCatalogue | null> {
    return this.http.get<TaxCategoryCatalogue | null>(`${this.base}/tax-categories`);
  }

  /** The tax depreciation of a period, asset by asset and by tax category. */
  taxDepreciation(query: TaxDepreciationQuery): Observable<TaxDepreciationReport> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== null && value !== undefined && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<TaxDepreciationReport>(`${this.base}/tax-depreciation`, { params });
  }
}

/** A rate kept as a fraction, as the form reads it: 0.25 → 25. */
export function asPercent(rate: number | null | undefined): number | null {
  return rate === null || rate === undefined ? null : Math.round(rate * 1_000_000) / 10_000;
}

/** A percentage typed in the form, as a rate kept: 25 → 0.25 (six decimals). */
export function asRate(percent: number | string | null | undefined): number | null {
  if (percent === null || percent === undefined || percent === '') return null;
  const value = Number(percent);
  return Number.isFinite(value) ? Math.round(value * 10_000) / 1_000_000 : null;
}
