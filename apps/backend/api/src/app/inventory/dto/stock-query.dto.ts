import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import {
  STOCK_LEVELS,
  STOCK_MOVEMENT_SORTS,
  STOCK_MOVEMENT_TYPES,
  StockLevel,
  StockMovementType,
  StockMovementSort,
} from '@virtex/shared/types';
import { IsIsoDate } from '../../common/validators/formats';

const toBoolean = ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1';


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

  @IsIsoDate()
  @IsOptional()
  from?: string;

  @IsIsoDate()
  @IsOptional()
  to?: string;

  @IsIn(STOCK_MOVEMENT_TYPES)
  @IsOptional()
  type?: StockMovementType;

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
  @IsIn(STOCK_MOVEMENT_SORTS)
  @IsOptional()
  sort?: StockMovementSort;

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
