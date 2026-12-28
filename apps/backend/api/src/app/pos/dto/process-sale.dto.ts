import { TENDER_METHODS, type TenderMethod } from '@virtex/shared/types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DocumentLotDto, MAX_LOTS_PER_LINE } from '../../inventory/contracts/document-lot.dto';
import { IsFiscalNumber } from '../../common/validators/formats';

/**
 * One line as the till SENDS it: which product, how many, and the price it SHOWED.
 *
 * The price is not what the sale is charged at — the server prices every line from the catalogue.
 * It is sent so the server can refuse a sale whose customer was shown a different amount.
 */
export class PosSaleItemDto {
  @IsUUID('all', { message: 'validation.constraints.is_uuid' })
  productId: string;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  productName?: string;

  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  price: number;

  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001, { message: 'validation.constraints.min|{"min":0.000001}' })
  @Max(100_000, { message: 'validation.constraints.max|{"max":100000}' })
  quantity: number;

  /**
   * The discount the till granted on the line, in the currency, off its amount before tax (price ×
   * quantity) (audit 2026-11-07, INV-04). A discount on the whole ticket arrives spread over its
   * lines. The server checks it against the line, and against the cashier's limit.
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  discountAmount?: number;
  /**
   * The lots or serial numbers of the line (V4) — scanned at the till. Omitted for a product
   * tracked by lot, the lots that expire first; a product tracked by serial always names them.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LOTS_PER_LINE)
  @ValidateNested({ each: true })
  @Type(() => DocumentLotDto)
  lots?: DocumentLotDto[];

  /** The rate the till taxed it at, as a fraction. Read only of a sale rung offline: it was charged. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1, { message: 'validation.constraints.max|{"max":1}' })
  taxRate?: number;

  /** Whether the till's document states it as a service. Read only of a sale whose document it signed. */
  @IsOptional()
  @IsBoolean()
  isService?: boolean;
}

/** One tender: how part (or all) of the sale was paid. */
export class PosPaymentDto {
  @IsIn(TENDER_METHODS, { message: 'validation.constraints.is_in' })
  method: TenderMethod;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  amount: number;

  @IsOptional()
  @IsString()
  @MaxLength(80, { message: 'validation.constraints.max_length|{"max":80}' })
  reference?: string;
}

/** The electronic document a till signed for a sale, as the customer has it (R-05). */
export class TillSignedDocumentDto {
  /** The authorisation it was signed under: the kit's `leaseId`. */
  @IsUUID('all', { message: 'validation.constraints.is_uuid' })
  leaseId: string;

  /** The signed document, untouched. Five hundred lines take under half of this. */
  @IsString()
  @MaxLength(512_000, { message: 'validation.constraints.max_length|{"max":512000}' })
  payload: string;
}

/**
 * A sale the till rang while it could not reach the server, as it hands it over once it can: the
 * comprobante it printed (one the server reserved for this terminal) and when it was rung.
 */
export class OfflineSaleDto {
  @IsString()
  @IsFiscalNumber()
  fiscalNumber: string;

  @Type(() => Date)
  @IsDate()
  issuedAt: Date;

  /**
   * The sale's id, chosen by the till: the ticket is numbered from it, and so is the document it
   * signed. Absent only from a till of before tills chose it, whose documents are pre-printed.
   */
  @ValidateIf((sale: OfflineSaleDto) => sale.saleId !== undefined || sale.document !== undefined)
  @IsUUID('4', { message: 'validation.constraints.is_uuid' })
  saleId?: string;

  /** Present when the comprobante is electronic: the till signed it, and this is it. */
  @IsOptional()
  @ValidateNested()
  @Type(() => TillSignedDocumentDto)
  document?: TillSignedDocumentDto;

  /**
   * The key of the online request this sale stood in for, when the till had sent one before finding
   * itself without connection. That request may have been carried out all the same, or still be on
   * its way: this is what keeps the purchase from being recorded twice, or tells that it was.
   */
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  attemptKey?: string;
}

export class ProcessSaleDto {
  @IsString()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  terminalId: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(500, { message: 'validation.constraints.array_max_size|{"max":500}' })
  @ValidateNested({ each: true })
  @Type(() => PosSaleItemDto)
  items: PosSaleItemDto[];

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  subtotal: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  tax: number;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  total: number;

  @IsOptional()
  @IsString()
  @MaxLength(60, { message: 'validation.constraints.max_length|{"max":60}' })
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'validation.constraints.max_length|{"max":255}' })
  customerName?: string;

  /**
   * The buyer's tax identifier, when they ask for the document that credits them the tax
   * (`MarketNumbering.taxpayerTillReceiptType`). Checked against the market's rule by the numbering;
   * requires `customerName`, which that document states beside it.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[0-9A-Za-z\s-]{1,20}$/, { message: 'validation.constraints.matches' })
  customerTaxId?: string;

  /**
   * How the customer paid (QA C-04). Several entries make a mixed payment. Optional so an older
   * till keeps working; when present it must cover the total, and only cash may exceed it — the
   * difference is the change.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: 'validation.constraints.array_max_size|{"max":10}' })
  @ValidateNested({ each: true })
  @Type(() => PosPaymentDto)
  payments?: PosPaymentDto[];

  /**
   * Present only for a sale rung offline: it is charged at the prices the customer paid, carries the
   * reserved comprobante the ticket printed, and is dated when it was rung.
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => OfflineSaleDto)
  offline?: OfflineSaleDto;
}

/** Comprobantes a terminal keeps for the sales it may have to ring offline. */
export class ReserveOfflineNumbersDto {
  @IsString()
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  terminalId: string;

  /**
   * How many pre-printed ones it should hold, those it holds already included: what a till from
   * before the company's policy existed sends. Absent, the policy says how many of each type.
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 0 })
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(200, { message: 'validation.constraints.max|{"max":200}' })
  count?: number;

  /** The terminal's device, when the company authorised it to sign: its electronic numbers too. */
  @IsOptional()
  @IsUUID('all', { message: 'validation.constraints.is_uuid' })
  deviceId?: string;
}
