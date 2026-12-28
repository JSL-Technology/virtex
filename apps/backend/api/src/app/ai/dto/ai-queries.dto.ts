import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import {
  AI_INVENTORY_STATUSES,
  ANOMALY_CATEGORIES,
  ANOMALY_SEVERITIES,
  ANOMALY_STATUSES,
  ANOMALY_VERDICTS,
  AnomalyVerdict,
  INVENTORY_INSIGHT_SORTS,
  InventoryInsightSort,
  AiInventoryStatus,
  AnomalyStatus,
  AnomalySeverity,
  AnomalyCategory,
} from '@virtex/shared/types';


class PageQuery {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  @IsOptional()
  limit?: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @IsOptional()
  offset?: number;
}

export class InsightsQueryDto extends PageQuery {
  @IsUUID()
  @IsOptional()
  branchId?: string;

  @IsUUID()
  @IsOptional()
  warehouseId?: string;

  @IsIn(AI_INVENTORY_STATUSES, { message: 'validation.constraints.is_in' })
  @IsOptional()
  status?: AiInventoryStatus;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  search?: string;

  @IsIn(INVENTORY_INSIGHT_SORTS, { message: 'validation.constraints.is_in' })
  @IsOptional()
  sort?: InventoryInsightSort;
}

export class SeriesQueryDto {
  @IsUUID()
  productId: string;

  @IsUUID()
  warehouseId: string;

  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(730)
  @IsOptional()
  historyDays?: number;
}

export class TopByBranchQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  @IsOptional()
  perBranch?: number;
}

export class AnomaliesQueryDto extends PageQuery {
  @IsIn(ANOMALY_STATUSES, { message: 'validation.constraints.is_in' })
  @IsOptional()
  status?: AnomalyStatus;

  @IsIn(ANOMALY_SEVERITIES, { message: 'validation.constraints.is_in' })
  @IsOptional()
  severity?: AnomalySeverity;

  @IsIn(ANOMALY_CATEGORIES, { message: 'validation.constraints.is_in' })
  @IsOptional()
  category?: AnomalyCategory;
}

export class AnomalyFeedbackDto {
  @IsIn(ANOMALY_VERDICTS, { message: 'validation.constraints.is_in' })
  verdict: AnomalyVerdict;

  @IsString()
  @MaxLength(2_000)
  @IsOptional()
  comment?: string;
}
