import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';
import { IsIsoDate } from '../../common/validators/is-iso-date.validator';
import { DepreciationMethod, FixedAssetCapitalization, FixedAssetStatus } from '../entities/fixed-asset.entity';
import { DepreciationRunTrigger } from '../entities/fixed-asset-depreciation-run.entity';
import { FixedAssetEventCapitalization, FixedAssetEventType } from '../entities/fixed-asset-event.entity';
import { DEPRECIATION_CONVENTIONS, type DepreciationConvention } from '@virtex/shared/types';

const ISO_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** A yearly rate, as a fraction: more than nothing, at most all of it. */
const RATE = { min: 0.000001, max: 1 };

/**
 * An asset's tax book (audit 2026-11-07, FINB-16): what the tax authority lets the company deduct,
 * kept beside the accounting book and posted nowhere. Each field left out comes from the asset's
 * category, and the category's from the market's tax category.
 */
export class TaxBookDto {
  /** The authority's category: `DO-2`. Where the market fixes its categories, one of them. */
  @IsString()
  @MaxLength(40, { message: 'validation.constraints.max_length|{"max":40}' })
  @IsOptional()
  taxCategoryCode?: string | null;

  @IsIn([DepreciationMethod.STRAIGHT_LINE, DepreciationMethod.DECLINING_BALANCE], { message: 'validation.constraints.is_in' })
  @IsOptional()
  method?: DepreciationMethod.STRAIGHT_LINE | DepreciationMethod.DECLINING_BALANCE;

  /** The yearly rate, as a fraction: 0.25 for 25 %. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(RATE.min, { message: `validation.constraints.min|{"min":${RATE.min}}` })
  @Max(RATE.max, { message: `validation.constraints.max|{"max":${RATE.max}}` })
  @IsOptional()
  annualRate?: number;

  /** The convention the book follows; the asset's when not stated. */
  @IsIn(DEPRECIATION_CONVENTIONS, { message: 'validation.constraints.is_in' })
  @IsOptional()
  convention?: DepreciationConvention;

  /** The basis the book depreciates; the asset's cost when not stated. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  cost?: number;

  /** What was deducted before the asset entered this product — a migration's opening tax balance. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  openingAccumulated?: number;

  /** The last month that opening balance covers, `YYYY-MM`. Required with it. */
  @Matches(ISO_MONTH)
  @IsOptional()
  openingThrough?: string | null;
}

/**
 * How an asset's cost entered the ledger (audit 2026-11-07, FINB-15): the posted supplier bill that
 * bought it, an entry already in the books, or the acquisition the register posts itself against
 * the account named.
 */
export class CapitalizationDto {
  @IsIn([FixedAssetCapitalization.VENDOR_BILL, FixedAssetCapitalization.JOURNAL_ENTRY, FixedAssetCapitalization.POSTED], {
    message: 'validation.constraints.is_in',
  })
  method: FixedAssetCapitalization.VENDOR_BILL | FixedAssetCapitalization.JOURNAL_ENTRY | FixedAssetCapitalization.POSTED;

  @IsUUID()
  @IsOptional()
  vendorBillId?: string;

  @IsUUID()
  @IsOptional()
  journalEntryId?: string;

  /** `POSTED`: what the acquisition is credited to — the bank, a payable, opening equity. */
  @IsUUID()
  @IsOptional()
  offsetAccountId?: string;

  /** `POSTED`: the entry's date; the acquisition's when not stated. */
  @IsIsoDate()
  @IsOptional()
  date?: string;
}

/**
 * Registering an asset.
 *
 * Nothing here was validated: the DTO declared bare fields, so a negative cost, a useful life of
 * zero months or a method nobody implemented reached the database, and an account id was checked
 * by nothing until the depreciation run posted to it.
 */
export class CreateFixedAssetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  /**
   * The asset's category (FINB-16): what is not stated here — life, method, convention, residual
   * share, accounts, tax book — is taken from it, and copied onto the asset.
   */
  @IsUUID()
  @IsOptional()
  categoryId?: string | null;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string | null;

  @IsUUID()
  @IsOptional()
  branchId?: string | null;

  @IsIsoDate()
  acquisitionDate: string;

  /** Defaults to the acquisition date. */
  @IsIsoDate()
  @IsOptional()
  inServiceDate?: string;

  /**
   * In the books' currency. Bought in another (FINB-16), it may be left out: it is what
   * `transactionAmount` comes to at `transactionRate`, and stated, it must be that.
   */
  @ValidateIf((dto: CreateFixedAssetDto) => dto.cost !== undefined || dto.transactionAmount === undefined || dto.transactionAmount === null)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  cost?: number;

  /** The currency it was bought in, when not the books' (IAS 21.21): its ISO code. */
  @IsString()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  @IsOptional()
  transactionCurrency?: string | null;

  /** What it cost in that currency. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  @IsOptional()
  transactionAmount?: number | null;

  /** The rate of the day it was bought, to the books' currency: the company's when left out. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001, { message: 'validation.constraints.min|{"min":0.000001}' })
  @IsOptional()
  transactionRate?: number | null;

  /** The units it groups — a hundred chairs as one asset —; one for a single thing. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001, { message: 'validation.constraints.min|{"min":0.0001}' })
  @Max(999999999, { message: 'validation.constraints.max|{"max":999999999}' })
  @IsOptional()
  quantity?: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  residualValue?: number;

  /** Required unless the category gives it. */
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(1200, { message: 'validation.constraints.max|{"max":1200}' })
  @IsOptional()
  usefulLifeMonths?: number;

  @IsEnum(DepreciationMethod)
  @IsOptional()
  depreciationMethod?: DepreciationMethod;

  /** The yearly rate of a `DECLINING_BALANCE` method, as a fraction. Required with it. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(RATE.min, { message: `validation.constraints.min|{"min":${RATE.min}}` })
  @Max(RATE.max, { message: `validation.constraints.max|{"max":${RATE.max}}` })
  @IsOptional()
  decliningAnnualRate?: number | null;

  /** How the month it enters service, and the month it leaves, are charged. Defaults to the company's. */
  @IsIn(DEPRECIATION_CONVENTIONS, { message: 'validation.constraints.is_in' })
  @IsOptional()
  depreciationConvention?: DepreciationConvention;

  /** Required unless the category gives it. */
  @IsUUID()
  @IsOptional()
  assetAccountId?: string;

  /** The category's, or else the company's default, when not stated. */
  @IsUUID()
  @IsOptional()
  accumulatedDepreciationAccountId?: string;

  /** Null charges the company's default depreciation expense account. */
  @IsUUID()
  @IsOptional()
  depreciationExpenseAccountId?: string | null;

  /** Where its impairments are credited (IAS 36); null credits its accumulated depreciation account. */
  @IsUUID()
  @IsOptional()
  impairmentAccountId?: string | null;

  /** Shorthand for a capitalization from this bill. */
  @IsUUID()
  @IsOptional()
  vendorBillId?: string | null;

  /** How its cost entered the ledger. Required, unless `vendorBillId` names the bill. */
  @ValidateNested()
  @Type(() => CapitalizationDto)
  @IsOptional()
  capitalization?: CapitalizationDto;

  /** Depreciation charged before the asset entered this product — a migration's opening balance. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  openingAccumulatedDepreciation?: number;

  /** The last month that opening balance covers, `YYYY-MM`. Required with it. */
  @Matches(ISO_MONTH)
  @IsOptional()
  openingDepreciatedThrough?: string;

  /**
   * The asset's tax book. Left out, the category's terms open it — or none, where the category has
   * no tax rate; null keeps none.
   */
  @ValidateNested()
  @Type(() => TaxBookDto)
  @IsOptional()
  taxBook?: TaxBookDto | null;
}

/**
 * Editing an asset. Everything is optional; which fields may still change depends on whether the
 * asset has been depreciated here — see `FixedAssetsService.update`.
 */
export class UpdateFixedAssetDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @IsOptional()
  name?: string;

  /** Reclassifies the asset; nothing it was registered with changes. */
  @IsUUID()
  @IsOptional()
  categoryId?: string | null;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string | null;

  @IsUUID()
  @IsOptional()
  branchId?: string | null;

  @IsIsoDate()
  @IsOptional()
  acquisitionDate?: string;

  @IsIsoDate()
  @IsOptional()
  inServiceDate?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  @IsOptional()
  cost?: number;

  /**
   * What it was bought in (FINB-16): fixed, as the cost, once a month has been charged. Null clears
   * them — an asset bought in the books' currency.
   */
  @IsString()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  @IsOptional()
  transactionCurrency?: string | null;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  @IsOptional()
  transactionAmount?: number | null;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001, { message: 'validation.constraints.min|{"min":0.000001}' })
  @IsOptional()
  transactionRate?: number | null;

  /** The units it groups; fixed once a month has been charged (a part leaving by units is measured against it). */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001, { message: 'validation.constraints.min|{"min":0.0001}' })
  @Max(999999999, { message: 'validation.constraints.max|{"max":999999999}' })
  @IsOptional()
  quantity?: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  residualValue?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(1200, { message: 'validation.constraints.max|{"max":1200}' })
  @IsOptional()
  usefulLifeMonths?: number;

  @IsEnum(DepreciationMethod)
  @IsOptional()
  depreciationMethod?: DepreciationMethod;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(RATE.min, { message: `validation.constraints.min|{"min":${RATE.min}}` })
  @Max(RATE.max, { message: `validation.constraints.max|{"max":${RATE.max}}` })
  @IsOptional()
  decliningAnnualRate?: number | null;

  @IsIn(DEPRECIATION_CONVENTIONS, { message: 'validation.constraints.is_in' })
  @IsOptional()
  depreciationConvention?: DepreciationConvention;

  @IsUUID()
  @IsOptional()
  assetAccountId?: string;

  @IsUUID()
  @IsOptional()
  accumulatedDepreciationAccountId?: string;

  /** Fixed once an impairment was credited to it. */
  @IsUUID()
  @IsOptional()
  impairmentAccountId?: string | null;

  @IsUUID()
  @IsOptional()
  depreciationExpenseAccountId?: string | null;

  // How it entered the ledger is changed by `POST /fixed-assets/:id/capitalization`, which checks
  // the new source — not by an edit.

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  openingAccumulatedDepreciation?: number;

  @Matches(ISO_MONTH)
  @IsOptional()
  openingDepreciatedThrough?: string | null;

  /**
   * The asset's tax book: opened when it has none, edited when it has one, removed by null while
   * nothing was charged in it. Once it was, its basis and opening balance are fixed; its method and
   * rate change from the next month on.
   */
  @ValidateNested()
  @Type(() => TaxBookDto)
  @IsOptional()
  taxBook?: TaxBookDto | null;
}

/** How an addition's cost entered the ledger: as an acquisition's does (FINB-15). */
export class EventCapitalizationDto {
  @IsIn(Object.values(FixedAssetEventCapitalization), { message: 'validation.constraints.is_in' })
  method: FixedAssetEventCapitalization;

  @IsUUID()
  @IsOptional()
  vendorBillId?: string;

  @IsUUID()
  @IsOptional()
  journalEntryId?: string;

  /** `POSTED`: what the addition is credited to — the bank, a payable. */
  @IsUUID()
  @IsOptional()
  offsetAccountId?: string;
}

/**
 * An event of an asset (audit 2026-11-07, FINB-16): a later cost that is part of it, an impairment,
 * or its reversal. Which fields it needs depends on its type; the service says which is missing.
 */
export class RecordFixedAssetEventDto {
  @IsIn(Object.values(FixedAssetEventType), { message: 'validation.constraints.is_in' })
  type: FixedAssetEventType;

  @IsIsoDate()
  date: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;

  /** `ADDITION`: the later cost, in the books' currency — or what `transactionAmount` comes to at `transactionRate`. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  @IsOptional()
  amount?: number;

  /** `ADDITION`: bought in another currency (FINB-16) — its ISO code, what it cost in it, the rate of its day. */
  @IsString()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  @IsOptional()
  transactionCurrency?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  @IsOptional()
  transactionAmount?: number;

  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001, { message: 'validation.constraints.min|{"min":0.000001}' })
  @IsOptional()
  transactionRate?: number;

  /** `ADDITION`: months it extends the useful life by. */
  @IsInt()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1200, { message: 'validation.constraints.max|{"max":1200}' })
  @IsOptional()
  lifeExtensionMonths?: number;

  /** `ADDITION`: whether its tax book's basis grows by it too — yes unless false. */
  @IsBoolean()
  @IsOptional()
  addToTaxBasis?: boolean;

  /** `ADDITION`: how its cost entered the ledger. */
  @ValidateNested()
  @Type(() => EventCapitalizationDto)
  @IsOptional()
  capitalization?: EventCapitalizationDto;

  /** `IMPAIRMENT` and its reversal: the recoverable amount measured (IAS 36.18). */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  recoverableAmount?: number;

  /** `IMPAIRMENT`, `REVALUATION`: the residual value revised with it, when the new value is below it. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  residualValue?: number;

  /**
   * The result's account: an impairment's loss, a reversal's income, a revaluation's decrease or
   * the reversal of an earlier one — when the result takes a part (a revalued asset's surplus may
   * take all of it).
   */
  @IsUUID()
  @IsOptional()
  counterAccountId?: string;

  /** `REVALUATION`: the fair value on the day (IAS 16.31). */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  fairValue?: number;

  /** `REVALUATION`: the useful life revised with it, in months since it entered service (IAS 16.51). */
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(1200, { message: 'validation.constraints.max|{"max":1200}' })
  @IsOptional()
  usefulLifeMonths?: number;

  /** `REVALUATION`: who measured the fair value (IAS 16.77(b)). */
  @IsString()
  @MaxLength(200, { message: 'validation.constraints.max_length|{"max":200}' })
  @IsOptional()
  valuer?: string;

  /** `REVALUATION`: whether the valuer is independent of the company. */
  @IsBoolean()
  @IsOptional()
  valuerIndependent?: boolean;

  /** `PARTIAL_DISPOSAL`: units of the ones the asset groups — or `costPortion`, or `fraction`; one of them. */
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001, { message: 'validation.constraints.min|{"min":0.0001}' })
  @IsOptional()
  units?: number;

  /** `PARTIAL_DISPOSAL`: the part's gross cost (IAS 16.70: the replacement's, where the part's is not known). */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  @IsOptional()
  costPortion?: number;

  /** `PARTIAL_DISPOSAL`: the share of the asset that leaves, between nothing and all of it. */
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0.00000001, { message: 'validation.constraints.min|{"min":0.00000001}' })
  @Max(0.99999999, { message: 'validation.constraints.max|{"max":0.99999999}' })
  @IsOptional()
  fraction?: number;

  /** `PARTIAL_DISPOSAL`: what the part was sold for; zero for one scrapped. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  proceeds?: number;

  /** `PARTIAL_DISPOSAL`: where the proceeds go, and where its gain or its loss goes. */
  @IsUUID()
  @IsOptional()
  cashAccountId?: string;

  @IsUUID()
  @IsOptional()
  gainAccountId?: string;

  @IsUUID()
  @IsOptional()
  lossAccountId?: string;

  /** `TRANSFER`: the branch it moves to; null for none. */
  @IsUUID()
  @IsOptional()
  toBranchId?: string | null;
}

/** One asset of a class revaluation: its fair value, and what is revised with it. */
export class ClassRevaluationAssetDto {
  @IsUUID()
  assetId: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  fairValue: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  residualValue?: number;

  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(1200, { message: 'validation.constraints.max|{"max":1200}' })
  @IsOptional()
  usefulLifeMonths?: number;
}

/** A class revalued at once (IAS 16.36): every asset of it in use, on one day. */
export class ClassRevaluationDto {
  @IsIsoDate()
  date: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;

  /** Income: where an increase reverses in the result a decrease it took before (IAS 16.39). */
  @IsUUID()
  @IsOptional()
  gainAccountId?: string;

  /** Expense: where a decrease beyond the asset's surplus goes (IAS 16.40). */
  @IsUUID()
  @IsOptional()
  lossAccountId?: string;

  @IsString()
  @MaxLength(200, { message: 'validation.constraints.max_length|{"max":200}' })
  @IsOptional()
  valuer?: string;

  @IsBoolean()
  @IsOptional()
  valuerIndependent?: boolean;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ClassRevaluationAssetDto)
  assets: ClassRevaluationAssetDto[];
}

/** Voiding an event: why, for the record. */
export class VoidFixedAssetEventDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;
}

/** Retiring an asset: sold, scrapped, lost. */
export class DisposeAssetDto {
  @IsIsoDate()
  disposalDate: string;

  /** What it was sold for. Zero for a write-off. */
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  salePrice: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  disposalReason: string;

  /** Where the proceeds went — a bank, cash or a receivable. Required when there are proceeds. */
  @IsUUID()
  @IsOptional()
  cashAccountId?: string;

  /** Required when the proceeds exceed the carrying amount. */
  @IsUUID()
  @IsOptional()
  gainOnDisposalAccountId?: string;

  /** Required when the proceeds fall short of the carrying amount. */
  @IsUUID()
  @IsOptional()
  lossOnDisposalAccountId?: string;
}

export class FixedAssetsQueryDto extends PaginationQueryDto {
  @IsEnum(FixedAssetStatus)
  @IsOptional()
  status?: FixedAssetStatus;

  /** Number or name. */
  @IsString()
  @MaxLength(100)
  @IsOptional()
  search?: string;

  /** With `asOf`, the branch it was at on that day, by its transfers; else the one it is at. */
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @IsUUID()
  @IsOptional()
  categoryId?: string;

  /** The register on a day (FINB-16): what was held then — acquired by then, not yet gone —, and where. */
  @IsIsoDate()
  @IsOptional()
  asOf?: string;
}

/** A month to depreciate, `YYYY-MM`. */
export class DepreciationRunDto {
  @Matches(ISO_MONTH)
  period: string;
}

/** The runs on the board: what set them going, or the runs that charged one asset. */
export class DepreciationRunsQueryDto extends PaginationQueryDto {
  @IsEnum(DepreciationRunTrigger)
  @IsOptional()
  trigger?: DepreciationRunTrigger;

  @IsUUID()
  @IsOptional()
  fixedAssetId?: string;
}

/** The categories on the board: the inactive ones too, when asked. */
export class FixedAssetCategoriesQueryDto {
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  @IsOptional()
  includeInactive?: boolean;
}

/** The months a tax depreciation report covers, `YYYY-MM` through `YYYY-MM`. */
export class TaxDepreciationReportQueryDto extends PaginationQueryDto {
  @Matches(ISO_MONTH)
  from: string;

  @Matches(ISO_MONTH)
  to: string;

  /** Only the assets of one tax category: `DO-2`. */
  @IsString()
  @MaxLength(40, { message: 'validation.constraints.max_length|{"max":40}' })
  @IsOptional()
  taxCategoryCode?: string;
}

/** The purchases and entries waiting to be registered as assets. */
export class CapitalizationSourcesQueryDto extends PaginationQueryDto {
  @IsUUID()
  @IsOptional()
  accountId?: string;

  /** What of one bill is waiting to be registered. */
  @IsUUID()
  @IsOptional()
  vendorBillId?: string;

  /** What of one entry is waiting to be registered. */
  @IsUUID()
  @IsOptional()
  journalEntryId?: string;

  @IsString()
  @MaxLength(100)
  @IsOptional()
  search?: string;
}

/** The register against the ledger on a day. */
export class FixedAssetReconciliationQueryDto {
  @IsIsoDate()
  asOf: string;
}

/** What explains the difference on a day — the assets with no source in the ledger, or the movements with no asset —, by page. */
export class FixedAssetReconciliationListQueryDto extends PaginationQueryDto {
  @IsIsoDate()
  asOf: string;
}
