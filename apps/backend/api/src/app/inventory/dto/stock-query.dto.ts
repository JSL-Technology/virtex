import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';

const toBoolean = ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1';

export const STOCK_LEVELS = ['low', 'out'] as const;
export type StockLevel = (typeof STOCK_LEVELS)[number];

export class StockOnHandQueryDto {
  @IsUUID()
  @IsOptional()
  warehouseId?: string;

  @IsUUID()
  @IsOptional()
  productId?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  search?: string;

  /** Only what runs short: `low`, at or under its reorder level; `out`, nothing left. */
  @IsIn(STOCK_LEVELS)
  @IsOptional()
  level?: StockLevel;

  /** Rows at zero too: a count sheet lists everything a warehouse has ever held. */
  @Transform(toBoolean)
  @IsBoolean()
  @IsOptional()
  includeZero?: boolean;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  @IsOptional()
  limit?: number;
}

export const MOVEMENT_TYPES = [
  'OPENING',
  'PURCHASE_RECEIPT',
  'PURCHASE_RETURN',
  'SALE_DISPATCH',
  'SALE_RETURN',
  'ADJUSTMENT',
  'REVALUATION',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'PRODUCTION_ISSUE',
  'PRODUCTION_RECEIPT',
] as const;

/** The kardex columns that sort (QA R3-B02). */
export const MOVEMENT_SORTS = ['date', 'product', 'warehouse', 'type', 'reference', 'quantity', 'cost'] as const;

export class StockMovementsQueryDto {
  @IsUUID()
  @IsOptional()
  productId?: string;

  @IsUUID()
  @IsOptional()
  warehouseId?: string;

  /** One lot's or serial number's movements (V4). */
  @IsUUID()
  @IsOptional()
  lotId?: string;

  @IsDateString({ strict: true })
  @IsOptional()
  from?: string;

  @IsDateString({ strict: true })
  @IsOptional()
  to?: string;

  @IsIn(MOVEMENT_TYPES)
  @IsOptional()
  type?: (typeof MOVEMENT_TYPES)[number];

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  @IsOptional()
  limit?: number;

  /** A column to order by; chronological when absent. The balance column is computed first, so any order keeps it right. */
  @IsIn(MOVEMENT_SORTS)
  @IsOptional()
  sort?: (typeof MOVEMENT_SORTS)[number];

  @IsIn(['asc', 'desc'])
  @IsOptional()
  direction?: 'asc' | 'desc';
}

/** The states a reservation can be listed by; `ALL` lists every one. Default `OPEN`. */
export const RESERVATION_STATUSES = ['OPEN', 'FULFILLED', 'RELEASED', 'TRANSFERRED', 'ALL'] as const;

/** Goods set aside, and for which document (INV-07). */
export class StockReservationsQueryDto {
  @IsIn(RESERVATION_STATUSES)
  @IsOptional()
  status?: (typeof RESERVATION_STATUSES)[number];

  @IsUUID()
  @IsOptional()
  productId?: string;

  @IsUUID()
  @IsOptional()
  warehouseId?: string;

  /** The kind of document: `quote`, `invoice`. */
  @IsString()
  @MaxLength(40)
  @IsOptional()
  sourceType?: string;

  @IsUUID()
  @IsOptional()
  sourceId?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  @IsOptional()
  limit?: number;
}
