import { IsRate } from '../../shared/validation/is-rate.decorator';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PurchaseOrderStatus } from '../entities/purchase-order.entity';
import { ExpectedVersionDto } from '../../shared/concurrency/expected-version.dto';

export class PurchaseOrderLineDto {
  @IsUUID()
  @IsOptional()
  productId?: string;

  /** Required even when a product is named: what the supplier will read on the order. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  description: string;

  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0.000001, { message: 'validation.constraints.min|{"min":0}' })
  quantity: number;

  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  unitPrice: number;

  /**
   * The tax of the company's catalogue the line bears (ARQ-05). The rate is then the catalogue's;
   * a `taxRate` sent with it must agree.
   */
  @IsUUID()
  @IsOptional()
  taxId?: string;

  /** A fraction, not a percentage: 0.18, never 18. */
  @IsRate('tax')
  @IsOptional()
  taxRate?: number;

  @IsString()
  @IsOptional()
  @MaxLength(16, { message: 'validation.constraints.max_length|{"max":16}' })
  unitOfMeasure?: string;
}

export class CreatePurchaseOrderDto {
  /** The branch ordering, where the goods are expected. Omitted: the person's default branch, else the headquarters. */
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @IsUUID()
  @IsNotEmpty()
  supplierId: string;

  @IsDateString({ strict: true })
  @IsOptional()
  orderDate?: string;

  @IsDateString({ strict: true })
  @IsOptional()
  expectedDate?: string;

  @IsString()
  @IsOptional()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  currencyCode?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000, { message: 'validation.constraints.max_length|{"max":2000}' })
  notes?: string;

  /** An order with no lines is not an order. */
  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  lines: PurchaseOrderLineDto[];
}

export class UpdatePurchaseOrderDto {
  @IsUUID()
  @IsOptional()
  supplierId?: string;

  /** Move a draft to another branch the editor may use. */
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @IsDateString({ strict: true })
  @IsOptional()
  orderDate?: string;

  @IsDateString({ strict: true })
  @IsOptional()
  expectedDate?: string;

  @IsString()
  @IsOptional()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  currencyCode?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000, { message: 'validation.constraints.max_length|{"max":2000}' })
  notes?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  @IsOptional()
  lines?: PurchaseOrderLineDto[];
}

export class PurchaseOrderQueryDto {
  /** Only this branch's orders. */
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @IsEnum(PurchaseOrderStatus)
  @IsOptional()
  status?: PurchaseOrderStatus;

  @IsUUID()
  @IsOptional()
  supplierId?: string;

  /** Only orders goods can still arrive against: sent, or partly received. */
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  @IsOptional()
  receivable?: boolean;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(200, { message: 'validation.constraints.max|{"max":200}' })
  @IsOptional()
  pageSize?: number;
}

/** One line of a delivery: which order line, and how much of it arrived. */
export class ReceiptLineDto {
  @IsUUID()
  @IsNotEmpty()
  lineId: string;

  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  quantity: number;
}

export class ReceivePurchaseOrderDto {
  /** Omitted or empty: everything still outstanding arrived. */
  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => ReceiptLineDto)
  lines?: ReceiptLineDto[];

  /** When the goods arrived. Defaults to now; decides the date of the receipt entry. */
  @IsDateString({ strict: true })
  @IsOptional()
  receivedAt?: string;

  /** The warehouse they arrived at. Omitted: the order's branch warehouse, else the default one. */
  @IsUUID()
  @IsOptional()
  warehouseId?: string;

  @IsString()
  @IsOptional()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  notes?: string;
}

/** An approval, taken on the version of the document the approver read (QA-003). */
export class ApproveDto extends ExpectedVersionDto {}

/** Why: closing or cancelling a document records its reason. */
export class ReasonDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;
}

/**
 * A rejection: its reason, and the version of the document the rejecter read (QA-003).
 * The version rule lives in `ExpectedVersionDto`; the reason rule is repeated from `ReasonDto`
 * because a class extends one parent, and the two must not drift — `purchase-order.dto.spec`
 * checks they validate the same.
 */
export class RejectDto extends ExpectedVersionDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  reason: string;
}
