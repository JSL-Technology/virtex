import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { IsPositive } from 'class-validator';
import { StockDocumentStatus, StockDocumentStatusValue } from '@virtex/shared/types';
import { DocumentLotDto, MAX_LOTS_PER_LINE } from '../contracts/document-lot.dto';
import { IsIsoDate } from '../../common/validators/formats';

export class StockTransferLineDto {
  @IsUUID()
  productId: string;

  @IsNumber({ maxDecimalPlaces: 6 })
  @IsPositive({ message: 'validation.constraints.min|{"min":0}' })
  quantity: number;

  /** The lots or serials to move, in stock units (V4); omitted, the ones that expire first. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_LOTS_PER_LINE)
  @ValidateNested({ each: true })
  @Type(() => DocumentLotDto)
  lots?: DocumentLotDto[];
}

export class SaveStockTransferDto {
  @IsIsoDate()
  date: string;

  @IsUUID()
  fromWarehouseId: string;

  @IsUUID()
  toWarehouseId: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000, { message: 'validation.constraints.max_length|{"max":2000}' })
  notes?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => StockTransferLineDto)
  lines: StockTransferLineDto[];
}

export class StockTransferQueryDto {
  @IsIn(Object.values(StockDocumentStatus))
  @IsOptional()
  status?: StockDocumentStatusValue;

  @IsUUID()
  @IsOptional()
  warehouseId?: string;
}
