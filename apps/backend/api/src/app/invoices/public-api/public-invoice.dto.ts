import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CursorPage, CursorQueryDto } from '../../common/public-api/cursor-page';
import { BlankToUndefined } from '../../common/transformers/blank-to-undefined.transformer';
import { FiscalStanding, PUBLIC_FISCAL_STATUSES, PublicFiscalStatus } from '../../einvoicing/contracts/fiscal-standing.contract';
import { DescribesIntegrationEvent } from '../../contracts/integration-events/integration-events.contract';
import { CreateInvoiceDto } from '../dto/create-invoice.dto';
import { InvoiceLineItem, TaxTreatment } from '../entities/invoice-line-item.entity';
import { Invoice, InvoiceStatus, InvoiceType } from '../entities/invoice.entity';

const nullableText = { type: String, nullable: true } as const;
const DATE = { type: String, format: 'date', example: '2027-01-15' } as const;

/** `ISSUED` is a credit note's: it is not collected, so it is never pending nor paid. */
export const PUBLIC_INVOICE_STATUSES = ['DRAFT', 'PENDING', 'PARTIALLY_PAID', 'PAID', 'VOID', 'ISSUED'] as const;
export type PublicInvoiceStatus = (typeof PUBLIC_INVOICE_STATUSES)[number];

const STATUS: Record<InvoiceStatus, PublicInvoiceStatus> = {
  [InvoiceStatus.DRAFT]: 'DRAFT',
  [InvoiceStatus.PENDING]: 'PENDING',
  [InvoiceStatus.PARTIALLY_PAID]: 'PARTIALLY_PAID',
  [InvoiceStatus.PAID]: 'PAID',
  [InvoiceStatus.VOID]: 'VOID',
  [InvoiceStatus.CREDIT_NOTE]: 'ISSUED',
};

export class PublicInvoiceCustomer {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ description: 'The name on the document, as it was when it was issued.' })
  name: string;

  @ApiProperty(nullableText)
  taxId: string | null;
}

export class PublicFiscalStanding {
  @ApiProperty({
    enum: PUBLIC_FISCAL_STATUSES,
    description:
      'PENDING: not sent yet. SENT: received by the tax authority, which has not answered. CONTINGENCY: issued while the authority could not be reached, to be sent. ACCEPTED, ACCEPTED_WITH_OBSERVATIONS, REJECTED: its answer. NEEDS_ATTENTION: someone has to look at it in Virtex. WITHDRAWN: annulled before it was sent.',
  })
  status: PublicFiscalStatus;

  @ApiProperty({ ...nullableText, description: 'The authority’s receipt.' })
  trackingId: string | null;

  @ApiProperty({ ...nullableText, description: 'The security code printed on the document.' })
  securityCode: string | null;

  @ApiProperty({ ...nullableText, description: 'What the document’s QR opens: its verification at the authority.' })
  verificationUrl: string | null;

  @ApiProperty({ type: [String], description: 'What the authority said of it, in its own words.' })
  authorityMessages: string[];
}

/** An invoice, credit note or debit note, as other programs see it. */
@DescribesIntegrationEvent('invoice.issued', 'An invoice, credit note or debit note was issued. Its lines are read with `getInvoice`.')
@DescribesIntegrationEvent(
  'invoice.voided',
  'It no longer has effect: cancelled, or credited in full. When it is a credit note, the invoice it modified (`originalInvoiceId`) is owed again.',
)
export class PublicInvoiceSummary {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: InvoiceType })
  type: InvoiceType;

  @ApiProperty({ enum: PUBLIC_INVOICE_STATUSES })
  status: PublicInvoiceStatus;

  @ApiProperty({ description: 'The company’s own number.' })
  number: string;

  @ApiProperty({ ...nullableText, example: 'E310000000001', description: 'The tax authority’s number; null on a draft and where the market has none.' })
  fiscalNumber: string | null;

  @ApiProperty({ ...nullableText, example: 'E31', description: 'The kind of tax document, by the authority’s code.' })
  fiscalDocumentType: string | null;

  @ApiProperty({ type: PublicFiscalStanding, nullable: true, description: 'Where the electronic document stands; null when the invoice has none.' })
  fiscal: PublicFiscalStanding | null;

  @ApiProperty({ ...nullableText, description: 'The reference your system gave it.' })
  externalReference: string | null;

  @ApiProperty({ ...nullableText, format: 'uuid', description: 'On a note: the invoice it modifies.' })
  originalInvoiceId: string | null;

  @ApiProperty({ type: PublicInvoiceCustomer })
  customer: PublicInvoiceCustomer;

  @ApiProperty(DATE)
  issueDate: string;

  @ApiProperty(DATE)
  dueDate: string;

  @ApiProperty({ example: 'DOP', description: 'ISO 4217. Every amount of the invoice is in it.' })
  currency: string;

  @ApiProperty({ description: 'Before discounts and taxes.' })
  subtotal: number;

  @ApiProperty()
  discountTotal: number;

  @ApiProperty({ description: 'Sales tax (VAT, or what the market calls it).' })
  tax: number;

  @ApiProperty({ description: 'Excise taxes.' })
  excise: number;

  @ApiProperty()
  serviceCharge: number;

  @ApiProperty()
  total: number;

  @ApiProperty({ description: 'What the customer still owes of it.' })
  balance: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
}

@DescribesIntegrationEvent('invoice.fiscal_status_changed', 'The electronic document moved with the tax authority: it was received, accepted, rejected, or needs attention.')
export class PublicInvoiceFiscalStatusChange {
  @ApiProperty({ format: 'uuid' })
  invoiceId: string;

  @ApiProperty({ description: 'The company’s own number.' })
  number: string;

  @ApiProperty({ ...nullableText, description: 'The number it was sent with. A rejected document may be sent again with another.' })
  fiscalNumber: string | null;

  @ApiProperty({ ...nullableText, description: 'The reference your system gave it.' })
  externalReference: string | null;

  @ApiProperty({ enum: PUBLIC_FISCAL_STATUSES })
  status: PublicFiscalStatus;

  @ApiProperty({ enum: PUBLIC_FISCAL_STATUSES })
  previousStatus: PublicFiscalStatus;

  @ApiProperty({ ...nullableText, description: 'The authority’s receipt.' })
  trackingId: string | null;

  @ApiProperty({ type: [String], description: 'What the authority said of it, in its own words.' })
  authorityMessages: string[];
}

export class PublicInvoiceLine {
  @ApiProperty({ ...nullableText, format: 'uuid' })
  productId: string | null;

  @ApiProperty()
  description: string;

  @ApiProperty()
  quantity: number;

  @ApiProperty({ ...nullableText, example: 'UND' })
  unitOfMeasure: string | null;

  @ApiProperty({ description: 'Before tax.' })
  unitPrice: number;

  @ApiProperty({ example: 0.1, description: 'Discount of the line, as a fraction.' })
  discountRate: number;

  @ApiProperty({ description: 'What the tax is computed on, after every discount.' })
  taxableBase: number;

  @ApiProperty({ enum: TaxTreatment })
  taxTreatment: TaxTreatment;

  @ApiProperty({ example: 0.18 })
  taxRate: number;

  @ApiProperty()
  taxAmount: number;

  @ApiProperty()
  isService: boolean;
}

export class PublicInvoice extends PublicInvoiceSummary {
  @ApiProperty({ type: [PublicInvoiceLine] })
  lines: PublicInvoiceLine[];

  @ApiProperty(nullableText)
  notes: string | null;
}

export class PublicInvoicePage extends CursorPage {
  @ApiProperty({ type: [PublicInvoiceSummary] })
  data: PublicInvoiceSummary[];
}

export class ListPublicInvoicesQuery extends CursorQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ enum: PUBLIC_INVOICE_STATUSES })
  @IsOptional()
  @IsIn(PUBLIC_INVOICE_STATUSES, { message: 'validation.constraints.is_in' })
  status?: PublicInvoiceStatus;

  @ApiPropertyOptional({ maxLength: 64, description: 'Exactly the reference your system gave it. Ask this before billing again after a lost answer.' })
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: 'validation.constraints.max_length|{"max":64}' })
  externalReference?: string;

  @ApiPropertyOptional({ ...DATE, description: 'Issued on this day or later.' })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  issuedFrom?: string;

  @ApiPropertyOptional({ ...DATE, description: 'Issued on this day or earlier.' })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  issuedTo?: string;
}

export class CreatePublicInvoiceLine {
  @ApiPropertyOptional({ format: 'uuid', description: 'An item of the catalogue. Without it, `description` and `unitPrice` are required.' })
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  description?: string;

  @ApiProperty({ minimum: 0.000001, description: 'Up to six decimals.' })
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001)
  quantity: number;

  @ApiPropertyOptional({ minimum: 0, description: 'Before tax. The catalogue’s price when left out.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  unitPrice?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 0.999999, example: 0.1, description: 'Discount as a fraction: 0.1 is 10 %.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(0.999999)
  discountRate?: number;

  @ApiPropertyOptional({ enum: TaxTreatment, description: 'Only to state something other than the catalogue’s.' })
  @IsOptional()
  @IsIn(Object.values(TaxTreatment), { message: 'validation.constraints.is_in' })
  taxTreatment?: TaxTreatment;

  @ApiPropertyOptional({ minimum: 0, maximum: 1, description: 'Only in markets without a national rate; elsewhere it is checked against the legal ones.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1, { message: 'validation.constraints.max|{"max":1}' })
  taxRate?: number;

  @ApiPropertyOptional({ maxLength: 16, example: 'UND' })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(16, { message: 'validation.constraints.max_length|{"max":16}' })
  unitOfMeasure?: string;

  @ApiPropertyOptional({ description: 'Whether the line is a service. The catalogue’s answer when left out.' })
  @IsOptional()
  @IsBoolean({ message: 'validation.constraints.is_boolean' })
  isService?: boolean;
}

export const MAX_PUBLIC_INVOICE_LINES = 1000;

export class CreatePublicInvoice {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customerId: string;

  @ApiProperty(DATE)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  issueDate: string;

  @ApiProperty(DATE)
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dueDate: string;

  @ApiProperty({ type: [CreatePublicInvoiceLine], minItems: 1, maxItems: MAX_PUBLIC_INVOICE_LINES })
  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(MAX_PUBLIC_INVOICE_LINES, { message: 'validation.constraints.array_max_size' })
  @ValidateNested({ each: true })
  @Type(() => CreatePublicInvoiceLine)
  lines: CreatePublicInvoiceLine[];

  @ApiPropertyOptional({
    default: false,
    description:
      'Issue it now. False leaves a draft, which can be edited or discarded in Virtex; an issued invoice takes a fiscal number, is posted and is sent to the tax authority, and is only undone with a credit note.',
  })
  @IsOptional()
  @IsBoolean({ message: 'validation.constraints.is_boolean' })
  issue?: boolean;

  @ApiPropertyOptional({ maxLength: 64, description: 'What your system calls it: an order number. The list can be searched by it. Not required to be unique.' })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(64, { message: 'validation.constraints.max_length|{"max":64}' })
  externalReference?: string;

  @ApiPropertyOptional({ example: 'DOP', description: 'ISO 4217. The company’s currency when left out.' })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  currency?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 0.999999, description: 'Discount on the whole document, as a fraction.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(0.999999)
  documentDiscountRate?: number;

  @ApiPropertyOptional({ example: 'E31', maxLength: 8, description: 'The kind of tax document, by the authority’s code. Chosen from the customer’s identifier when left out.' })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(8, { message: 'validation.constraints.max_length|{"max":8}' })
  @Matches(/^[A-Za-z0-9]+$/, { message: 'invoices.document_type_may_contain_only_letters' })
  fiscalDocumentType?: string;

  @ApiPropertyOptional({ maxLength: 20, description: 'One of the company’s payment methods, by its code.' })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(20, { message: 'validation.constraints.max_length|{"max":20}' })
  paymentMethodCode?: string;

  @ApiPropertyOptional({ format: 'uuid', description: 'The branch it is issued from. The default one of whoever issued the key when left out.' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ maxLength: 2000 })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(2000, { message: 'validation.constraints.max_length|{"max":2000}' })
  notes?: string;
}

export class IssuePublicInvoice {
  @ApiPropertyOptional({ example: 'E31', maxLength: 8, description: 'The kind of tax document, by the authority’s code. Chosen from the customer’s identifier when left out.' })
  @BlankToUndefined()
  @IsOptional()
  @IsString()
  @MaxLength(8, { message: 'validation.constraints.max_length|{"max":8}' })
  @Matches(/^[A-Za-z0-9]+$/, { message: 'invoices.document_type_may_contain_only_letters' })
  fiscalDocumentType?: string;
}

/** The internal statuses a published one stands for. */
export function internalStatusesOf(status: PublicInvoiceStatus): InvoiceStatus[] {
  return (Object.keys(STATUS) as InvoiceStatus[]).filter((internal) => STATUS[internal] === status);
}

export function toPublicInvoiceSummary(invoice: Invoice, fiscal: FiscalStanding | undefined): PublicInvoiceSummary {
  return {
    id: invoice.id,
    type: invoice.type,
    status: STATUS[invoice.status],
    number: invoice.invoiceNumber,
    fiscalNumber: invoice.fiscalNumber ?? null,
    fiscalDocumentType: invoice.fiscalDocumentType ?? null,
    fiscal: fiscal ?? null,
    externalReference: invoice.externalReference ?? null,
    originalInvoiceId: invoice.originalInvoiceId ?? null,
    customer: { id: invoice.customerId, name: invoice.customerName, taxId: invoice.customerTaxId ?? null },
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    currency: invoice.currencyCode,
    subtotal: Number(invoice.subtotal),
    discountTotal: Number(invoice.discountTotal),
    tax: Number(invoice.tax),
    excise: Number(invoice.excise),
    serviceCharge: Number(invoice.serviceCharge),
    total: Number(invoice.total),
    balance: Number(invoice.balance),
    createdAt: invoice.createdAt.toISOString(),
    updatedAt: invoice.updatedAt.toISOString(),
  };
}

export function toPublicInvoice(invoice: Invoice, fiscal: FiscalStanding | undefined): PublicInvoice {
  return { ...toPublicInvoiceSummary(invoice, fiscal), lines: (invoice.lineItems ?? []).map(toPublicLine), notes: invoice.notes ?? null };
}

function toPublicLine(line: InvoiceLineItem): PublicInvoiceLine {
  return {
    productId: line.productId ?? null,
    description: line.description,
    quantity: Number(line.quantity),
    unitOfMeasure: line.unitOfMeasure ?? null,
    unitPrice: Number(line.price),
    discountRate: Number(line.discountRate),
    taxableBase: Number(line.taxableBase),
    taxTreatment: line.taxTreatment,
    taxRate: Number(line.taxRate),
    taxAmount: Number(line.taxAmount),
    isService: line.isService,
  };
}

/** The same invoice in the words of the service that creates it. */
export function fromPublicInvoice({ lines, currency, issue, ...same }: CreatePublicInvoice): CreateInvoiceDto {
  return {
    ...same,
    lineItems: lines,
    ...(currency === undefined ? {} : { currencyCode: currency }),
    // The service issues unless told not to; the public API drafts unless told to.
    issue: issue === true,
  };
}
