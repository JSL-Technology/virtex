import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNumber, IsOptional, IsUUID, Min, ValidateNested } from 'class-validator';
import { DocumentLotDto, MAX_LOTS_PER_LINE } from '../../inventory/contracts/document-lot.dto';

/** The lots one component is taken from, in its stock unit (V4). */
export class ComponentLotsDto {
  @IsUUID()
  productId: string;

  @IsArray()
  @ArrayMaxSize(MAX_LOTS_PER_LINE)
  @ValidateNested({ each: true })
  @Type(() => DocumentLotDto)
  lots: DocumentLotDto[];
}

/**
 * Output reported against a released order: how much of the finished good came off the floor.
 *
 * Reporting it is what moves the goods — the order's components leave their warehouse in proportion
 * and the finished good enters carrying their cost (audit 2026-11-07, INV-20). The quantity has the
 * order's own precision; the warehouses default to the company's main one.
 */
export class ReportProductionDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  quantity: number;

  /** Where the finished good enters. */
  @IsUUID()
  @IsOptional()
  warehouseId?: string;

  /** Where the components are taken from; omitted, the same warehouse the output enters. */
  @IsUUID()
  @IsOptional()
  componentsWarehouseId?: string;

  /**
   * The lots the output enters in, in the finished good's stock unit, adding up to `quantity` —
   * required when it is tracked by lot or serial; its expiry, when it tracks one (V4).
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LOTS_PER_LINE)
  @ValidateNested({ each: true })
  @Type(() => DocumentLotDto)
  outputLots?: DocumentLotDto[];

  /** The lots each component is taken from; a component not named takes its FEFO lots (V4). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ComponentLotsDto)
  componentLots?: ComponentLotsDto[];
}
