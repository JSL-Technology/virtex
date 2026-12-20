import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { StockLotStatus } from '../entities/stock-lot.entity';

const toBoolean = ({ value }: { value: unknown }) => value === true || value === 'true' || value === '1';

export class StockLotsQueryDto {
  @IsUUID()
  @IsOptional()
  productId?: string;

  @IsUUID()
  @IsOptional()
  warehouseId?: string;

  @IsEnum(StockLotStatus)
  @IsOptional()
  status?: StockLotStatus;

  /** Lots whose expiry falls on or before this date — the expiring report. */
  @IsDateString({ strict: true })
  @IsOptional()
  expiringBefore?: string;

  @IsString()
  @MaxLength(100)
  @IsOptional()
  search?: string;

  /** Lots that hold nothing any more, too: the history. */
  @Transform(toBoolean)
  @IsBoolean()
  @IsOptional()
  includeEmpty?: boolean;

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

/** The lots of one product a document may take: the lot picker. */
export class AvailableStockLotsQueryDto {
  @IsUUID()
  productId: string;

  @IsUUID()
  @IsOptional()
  warehouseId?: string;

  /** With no warehouse: the branch whose document asks, whose warehouse it moves stock in. */
  @IsUUID()
  @IsOptional()
  branchId?: string;

  /** Only lots that may be sold (not expired, held or recalled): for a sale, a transfer, an issue. */
  @Transform(toBoolean)
  @IsBoolean()
  @IsOptional()
  sellableOnly?: boolean;
}

/** Why a lot is held, released or recalled: required, kept in its history. */
export class StockLotStatusChangeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason: string;
}

/** A correction of a lot's dates, with its reason. `null` clears a date; omitted keeps it. */
export class CorrectStockLotDto extends StockLotStatusChangeDto {
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString({ strict: true })
  expiryDate?: string | null;

  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsDateString({ strict: true })
  manufacturedOn?: string | null;
}
