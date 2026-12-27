
import {
  IsString,
  IsNotEmpty,
  IsNumber,
  Min,
  IsOptional,
  IsEnum,
  IsUUID,
  MaxLength,
  Max,
  IsIn,
  IsArray,
  ArrayMaxSize,
  IsObject,
  Matches,
  IsPositive,
  ValidateNested,
  IsBoolean,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ProductKind, ProductStatus, TaxTreatment, TaxTreatmentValue, TrackingMethod } from '@virtex/shared/types';
import { DocumentLotDto, MAX_LOTS_PER_LINE } from '../contracts/document-lot.dto';

/** Upper case and trimmed; blank is «none». */
const unitSymbol = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? (value.trim() ? value.trim().toUpperCase() : null) : value;

/**
 * One packaging of the product: one `unitOfMeasure` holds `factor` of its stock unit — «CJ» holding
 * 24 «UND» (audit 2026-11-07, INV-14).
 */
export class ProductUnitConversionDto {
  @Transform(unitSymbol)
  @IsString()
  @IsNotEmpty()
  @MaxLength(16, { message: 'validation.constraints.max_length|{"max":16}' })
  unitOfMeasure: string;

  @IsNumber({ maxDecimalPlaces: 12 })
  @IsPositive()
  @Max(1_000_000_000)
  factor: number;
}

/** The largest unit price or cost a product's numeric(18,6) columns hold. */
export const MAX_UNIT_AMOUNT = 999_999_999_999;

export class CreateProductDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  name: string;

  @IsString()
  @IsOptional()
  @MaxLength(50, { message: 'validation.constraints.max_length|{"max":50}' })
  sku?: string;

  @IsString()
  @IsOptional()
  description?: string;
  
  /**
   * The tenant's category, by id.
   *
   * Was a free-text `category`, which is why the same catalogue could hold `Electrónica` and
   * `Electronics` as two different things. `null` files the product under nothing, which is a
   * normal state.
   */
  @IsUUID('4', { message: 'validation.product_category.parent_must_be_uuid' })
  @IsOptional()
  categoryId?: string | null;

  // The columns are numeric(18,6): twelve integer digits. Past that the database refused the
  // row with «a numeric value is out of range» and no word of which one (QA R3-M15).
  @IsNumber()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(MAX_UNIT_AMOUNT, { message: `validation.constraints.max|{"max":${MAX_UNIT_AMOUNT}}` })
  price: number;

  @IsNumber()
  @IsOptional()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(MAX_UNIT_AMOUNT, { message: `validation.constraints.max|{"max":${MAX_UNIT_AMOUNT}}` })
  cost?: number;

  /**
   * What the product is created holding — its opening stock, booked against opening-balance
   * equity. Afterwards the quantity changes only through documents (sales, receipts, adjustments,
   * transfers); see `InventoryService.update`.
   */
  @IsNumber()
  @IsOptional()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  stock?: number;

  /** Where the opening stock is. Omitted: the company's default warehouse. */
  @IsUUID()
  @IsOptional()
  warehouseId?: string;

  /**
   * Whether its stock is held by lot, by serial number, or neither (V4). Changes only while the
   * product holds nothing: stock already counted one way cannot be split into lots after the fact.
   */
  @IsEnum(TrackingMethod)
  @IsOptional()
  trackingMethod?: TrackingMethod;

  /** Whether its lots carry an expiry date: required at receipt, FEFO and no sale once expired. */
  @IsBoolean()
  @IsOptional()
  tracksExpiry?: boolean;

  /**
   * The lots the opening stock is in, for a product tracked by lot or serial — in the stock unit,
   * adding up to `stock`.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LOTS_PER_LINE)
  @ValidateNested({ each: true })
  @Type(() => DocumentLotDto)
  openingLots?: DocumentLotDto[];

  @IsNumber()
  @IsOptional()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  reorderLevel?: number;

  /**
   * An address the product's picture already has — typed in, or found in a barcode database. An
   * https address: a page shows it as an image, and anything else would load over plain http or
   * not be a picture at all. An uploaded photo is not given here: it is `imageIds`, and it is
   * linked on every read.
   */
  @IsString()
  @IsOptional()
  @MaxLength(2048, { message: 'validation.constraints.max_length|{"max":2048}' })
  @Matches(/^https:\/\/[^\s]+$/, { message: 'validation.https_url_required' })
  imageUrl?: string;

  @IsEnum(ProductStatus)
  @IsOptional()
  status?: ProductStatus;

  /** A good is counted and moves stock; a service is not. */
  @IsEnum(ProductKind)
  @IsOptional()
  kind?: ProductKind;

  @Transform(unitSymbol)
  @IsString()
  @IsOptional()
  @MaxLength(16, { message: 'validation.constraints.max_length|{"max":16}' })
  unitOfMeasure?: string;

  /**
   * The unit a purchase line takes unless it says otherwise; `null` or blank: the stock unit.
   * Must convert to the stock unit (INV-14).
   */
  @Transform(unitSymbol)
  @IsString()
  @IsOptional()
  @MaxLength(16, { message: 'validation.constraints.max_length|{"max":16}' })
  purchaseUnitOfMeasure?: string | null;

  /** The unit a sales line takes unless it says otherwise; `null` or blank: the stock unit. */
  @Transform(unitSymbol)
  @IsString()
  @IsOptional()
  @MaxLength(16, { message: 'validation.constraints.max_length|{"max":16}' })
  salesUnitOfMeasure?: string | null;

  /** Its packagings, all of them: what is sent replaces what there was (INV-14). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ProductUnitConversionDto)
  unitConversions?: ProductUnitConversionDto[];

  /**
   * How the item is treated for consumption tax. The form had no field for it — nor for the rate
   * — so every product was created "taxed at 0 %", which the till read literally (QA C-08).
   */
  @IsIn(Object.values(TaxTreatment), { message: 'validation.constraints.is_in' })
  @IsOptional()
  taxTreatment?: TaxTreatmentValue;

  /** A fraction: 0.18, never 18 (QA M-05). Omitted on a taxed item, the tenant's standard rate. */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1, { message: 'validation.product.tax_rate_is_a_fraction' })
  @IsOptional()
  taxRate?: number;

  /**
   * Ad-valorem excise (ISC) as a fraction. The entity had it and the list duplicated it, but the DTO
   * did not: «Duplicar» sent it and was refused by the whitelist.
   */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1, { message: 'validation.product.tax_rate_is_a_fraction' })
  @IsOptional()
  exciseRate?: number;

  /** A FIXED tax of the tenant's catalogue charged per unit (FAC-TX-01); `null` removes it. */
  @IsUUID('4', { message: 'validation.constraints.is_uuid' })
  @IsOptional()
  exciseTaxId?: string | null;

  /** The code on the packaging. Digits, letters and dashes: what a scanner reads, nothing else. */
  @IsString()
  @IsOptional()
  @MaxLength(64, { message: 'validation.constraints.max_length|{"max":64}' })
  @Matches(/^[0-9A-Za-z-]*$/, { message: 'validation.product.barcode_format' })
  barcode?: string | null;

  /**
   * The item's code in the shop's scales (doc 15, V6): 1–6 digits, kept without leading zeros;
   * blank or `null` removes it. See `Product.scalePlu`.
   */
  @IsString()
  @IsOptional()
  @Matches(/^\s*(\d{1,6})?\s*$/, { message: 'validation.product.scale_plu_format' })
  scalePlu?: string | null;

  @IsString()
  @IsOptional()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  brand?: string | null;

  /** Size, colour, weight… free keys; trimmed and bounded by `InventoryService`. */
  @IsObject()
  @IsOptional()
  attributes?: Record<string, string> | null;

  /**
   * The codes the tenant's market requires of the item on a fiscal document (the Mexican
   * ClaveProdServ, the Dominican ISC code of Table I with its degrees of alcohol and reference
   * quantities…), by the keys the market declares. Checked against the market by
   * `InventoryService`; `null` removes them.
   */
  @IsObject()
  @IsOptional()
  fiscalCodes?: Record<string, string> | null;

  /**
   * Photos uploaded before the product existed — the "create from photo" flow — to attach to it.
   * The first becomes the primary image.
   */
  @IsArray()
  @IsUUID('4', { each: true })
  @ArrayMaxSize(8)
  @IsOptional()
  imageIds?: string[];
}
