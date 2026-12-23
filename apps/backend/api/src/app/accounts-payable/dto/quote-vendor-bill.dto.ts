import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsIn, IsNumber, IsObject, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import type { WithholdingKind } from '../../markets';
import { VendorBillLineNature } from '../entities/vendor-bill-line.entity';
import type { BillFigureProblem, OpenWithholdingQuestion } from '../vendor-bill-figures.service';

/** A line as far as it has been typed: a price still to be written is zero, not an error. */
class QuoteVendorBillLineDto {
  @IsNumber()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  quantity: number;

  @IsNumber()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  unitPrice: number;

  @IsUUID()
  @IsOptional()
  productId?: string;

  @IsIn(Object.values(VendorBillLineNature))
  @IsOptional()
  nature?: VendorBillLineNature;

  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1, { message: 'validation.constraints.max|{"max":1}' })
  @IsOptional()
  taxRate?: number;
}

/** What of a supplier bill its figures depend on. Only the date is needed: the rates in force are its. */
export class QuoteVendorBillDto {
  @IsDateString({ strict: true })
  date: string;

  @IsUUID()
  @IsOptional()
  vendorId?: string;

  @IsString()
  @IsOptional()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  currencyCode?: string;

  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => QuoteVendorBillLineDto)
  @IsOptional()
  lines?: QuoteVendorBillLineDto[];

  @IsString()
  @IsOptional()
  @MaxLength(64, { message: 'validation.constraints.max_length|{"max":64}' })
  supplierFiscalNumber?: string;

  @IsString()
  @IsOptional()
  @MaxLength(8, { message: 'validation.constraints.max_length|{"max":8}' })
  selfIssuedDocumentType?: string;

  @IsObject()
  @IsOptional()
  fiscalAttributes?: Record<string, unknown>;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  exciseAmount?: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  otherTaxes?: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  serviceCharge?: number;

  /** The tax the supplier printed, when it is not what the lines produce. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  taxAmount?: number;

  @IsString()
  @IsOptional()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  taxOverrideReason?: string;

  /** The part of the tax that is cost, and the part under the proportionality rule. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  taxToCost?: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  taxProportional?: number;

  /** What is withheld, when it is not what the regimes produce. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  taxWithheld?: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  incomeTaxWithheld?: number;

  @IsString()
  @IsOptional()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  withholdingOverrideReason?: string;
}

/** The figures a bill would be recorded with, and where they come from. */
export interface VendorBillQuote {
  /** The rates a line may state on the date, highest first; empty where the market has no national ones. */
  taxRates: number[];
  /** The rate a new line starts with; null where there are none to offer. */
  usualTaxRate: number | null;
  subtotal: number;
  taxAmount: number;
  /** The tax the lines' rates produce; null when no line states one. */
  computedTaxAmount: number | null;
  /** The part of the tax that is cost: all of it for a company whose tax regime credits none. */
  taxToCost: number;
  taxProportional: number;
  /** Whether the company credits the tax of its purchases at all: false leaves nothing to state. */
  creditsPurchaseTax: boolean;
  taxWithheld: number;
  incomeTaxWithheld: number;
  /** What the regimes withhold, whatever was stated. */
  suggested: { taxWithheld: number; incomeTaxWithheld: number };
  regimes: Array<{ code: string; kind: WithholdingKind; rate: number; legalBasis: string }>;
  openQuestion: OpenWithholdingQuestion | null;
  /** What the bill states for its authority, with what its withholding settles filled in where nobody said it. */
  fiscalAttributes: Record<string, string>;
  total: number;
  payable: number;
  problems: Array<{ field: BillFigureProblem['field']; messageKey: string; params: Record<string, unknown> }>;
}
