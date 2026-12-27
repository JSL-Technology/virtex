import {
  IsUUID,
  IsArray,
  ValidateNested,
  IsString,
  IsNumber,
  IsDateString,
  IsOptional,
  IsBoolean,
  IsEnum,
  Min,
  Max,
  Length,
  ArrayMinSize,
  MaxLength,
  Matches,
  IsObject,
  IsIn,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { OmitType } from '@nestjs/mapped-types';
import { TaxTreatment } from '../entities/invoice-line-item.entity';
import { INVOICE_CONSIDERATIONS, InvoiceConsideration } from '../entities/invoice.entity';
import { DocumentLotDto, MAX_LOTS_PER_LINE } from '../../inventory/contracts/document-lot.dto';
import { PAYMENT_SETTLEMENT_KINDS, type PaymentSettlementKind } from '@virtex/shared/types';

export class InvoiceLineDto {
  /**
   * Catalogue item, when the line bills one.
   *
   * Optional: requiring it made it impossible to invoice a service, a freight charge or any
   * concept that is not stocked, which excludes every services business the product is sold to.
   * A line with no product must carry its own description and price.
   */
  @IsUUID()
  @IsOptional()
  productId?: string;

  @IsString()
  @IsOptional()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  description?: string;

  /** Fractional quantities are the ordinary case: hours, kilos, litres, partial packs. */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001)
  quantity: number;

  /** Overrides the catalogue price. Absent, the item's own price is used. */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @IsOptional()
  unitPrice?: number;

  /** Line discount as a fraction: 0.10 is 10 %. */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(0.999999)
  @IsOptional()
  discountRate?: number;

  /**
   * Overrides the item's tax classification — an export line on a normally taxed good, say.
   * The RATE is never taken from the request: it is derived from the treatment and the catalogue,
   * and validated against the market's legal rates.
   */
  @IsEnum(TaxTreatment)
  @IsOptional()
  taxTreatment?: TaxTreatment;

  /**
   * Explicit rate, for the markets whose base is sub-national and therefore cannot be derived
   * (United States, Brazil). Where a national rate exists it is still validated against it.
   */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1, { message: 'validation.constraints.max|{"max":1}' })
  @IsOptional()
  taxRate?: number;

  @IsString()
  @IsOptional()
  @MaxLength(16, { message: 'validation.constraints.max_length|{"max":16}' })
  unitOfMeasure?: string;

  /**
   * The lots or serial numbers the line sells, in its unit, adding up to its quantity (V4).
   * Omitted, the lots that expire first leave at issuance — except a product tracked by serial
   * number, whose line always names its serials.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LOTS_PER_LINE)
  @ValidateNested({ each: true })
  @Type(() => DocumentLotDto)
  lots?: DocumentLotDto[];

  /** Overrides the catalogue's goods/service classification for this line. */
  @IsBoolean()
  @IsOptional()
  isService?: boolean;
}

export class CreateInvoiceDto {
  @IsUUID()
  customerId: string;

  /** The branch it is issued from. Omitted: the person's default branch, else the headquarters. */
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @IsDateString({ strict: true })
  issueDate: string;

  @IsDateString({ strict: true })
  dueDate: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lineItems: InvoiceLineDto[];

  @IsString()
  @IsOptional()
  @MaxLength(2000, { message: 'validation.constraints.max_length|{"max":2000}' })
  notes?: string;

  @IsString()
  @IsOptional()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  currencyCode?: string;

  /** Discount on the whole document, as a fraction of the post-line-discount subtotal. */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(0.999999)
  @IsOptional()
  documentDiscountRate?: number;

  /** Legally mandated service charge (propina legal), as a fraction. 0.10 in the DR. */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(0.5)
  @IsOptional()
  serviceChargeRate?: number;

  /**
   * Share of the output tax the buyer withholds at source (ITBIS retenido).
   *
   * Normally omitted: the server resolves it from the buyer's fiscal classification, the tenant's
   * country and what is being sold. Supplying a rate that the applicable regime does not produce
   * is an exception, and is refused unless `withholdingOverrideReason` says why.
   */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1, { message: 'validation.constraints.max|{"max":1}' })
  @IsOptional()
  taxWithholdingRate?: number;

  /**
   * Income tax the buyer withholds at source (ISR retenido), as a fraction of the base.
   *
   * Resolved on the server like the one above, and subject to the same exception rule.
   */
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1, { message: 'validation.constraints.max|{"max":1}' })
  @IsOptional()
  incomeTaxWithholdingRate?: number;

  /**
   * Why this document withholds something other than what its regime produces.
   *
   * Required whenever a stated rate differs from the resolved one, and recorded on the invoice.
   * There are legitimate reasons — a market this product does not model, a designation that
   * changed this week, a rate the tenant's advisor is certain of and the catalogue is not — and
   * every one of them is a fact somebody should be able to read back off the document later.
   */
  @IsString()
  @Length(5, 500, { message: 'validation.constraints.length|{"min":5,"max":500}' })
  @IsOptional()
  withholdingOverrideReason?: string;

  @IsIn(PAYMENT_SETTLEMENT_KINDS, { message: 'validation.constraints.is_in' })
  @IsOptional()
  paymentMethod?: PaymentSettlementKind;

  /**
   * `GRATUITOUS` for a delivery free of charge — a sample, a gift — where the company's market
   * offers it (`MarketDocuments.gratuitousTransfer`). The lines state the goods' value; the
   * customer owes nothing. Absent: a sale.
   */
  @IsIn(INVOICE_CONSIDERATIONS, { message: 'validation.constraints.is_in' })
  @IsOptional()
  consideration?: InvoiceConsideration;

  /**
   * One of the company's payment methods (`ACH`, `ZELLE`, `01`), by code. When present it decides
   * the settlement kind as well — see `statedPayment`.
   */
  @IsString()
  @IsOptional()
  @MaxLength(20, { message: 'validation.constraints.max_length|{"max":20}' })
  paymentMethodCode?: string;

  /**
   * Fiscal document type to issue, as the authority's own code.
   *
   * Absent, the market's adapter chooses — for the Dominican Republic, credit-fiscal or consumo
   * according to the buyer's verified identifier. Present, it must be a type the tenant holds an
   * authorized range for, which is what makes exports (E46), government (E45) and special regimes
   * (E44) issuable at all; previously the type was inferred from the length of a tax id and no
   * other type could ever be produced.
   *
   * A code, not an `NcfType`: six other markets have document types of their own, and the adapter
   * that owns the market is the only thing that can say whether a code belongs to it.
   */
  @IsString()
  @MaxLength(8, { message: 'validation.constraints.max_length|{"max":8}' })
  @Matches(/^[A-Za-z0-9]+$/, { message: 'invoices.document_type_may_contain_only_letters' })
  @IsOptional()
  fiscalDocumentType?: string;

  /**
   * Issue the document immediately (default), or leave it as a draft.
   *
   * A draft consumes no fiscal number, posts nothing and can be edited or discarded. Every document
   * used to be issued on creation, so preparing a quote-like invoice burned an e-NCF that the DGII
   * then expected to receive.
   */
  @IsBoolean()
  @IsOptional()
  issue?: boolean;

  /**
   * What the market's authority asks of this document, by the keys the market declares
   * document-level (`FiscalFieldSpec.documentLevel`): the Dominican `tipoIngreso` of a lease
   * invoiced by a company whose income is otherwise operations. Checked against the market's
   * catalogue in the service; a key the market does not ask of a document is refused. A field left
   * out takes the company's answer when the document is issued.
   */
  @IsObject()
  @IsOptional()
  fiscalAttributes?: Record<string, unknown>;

  /** What the system that created it calls it: an order number. Kept as given; editing a draft does not change it. */
  @IsString()
  @IsOptional()
  @MaxLength(64, { message: 'validation.constraints.max_length|{"max":64}' })
  externalReference?: string;
}

/**
 * The body of `PUT /invoices/:id`: a draft's new contents.
 *
 * Everything a new document states except `issue`. On creation that flag defaults to issuing, so
 * the same DTO on the edit endpoint accepted `issue: true` and then ignored it: the caller was told
 * nothing and the draft stayed a draft. Issuing is its own request (`POST /invoices/:id/issue`),
 * with its own permission, plan limit and idempotency key; with the field gone, the global
 * `forbidNonWhitelisted` refuses a body that still carries it.
 */
export class UpdateInvoiceDraftDto extends OmitType(CreateInvoiceDto, ['issue', 'externalReference'] as const) {}
