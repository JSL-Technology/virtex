import { IsNumber, IsOptional, IsUUID, Min } from 'class-validator';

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
}
