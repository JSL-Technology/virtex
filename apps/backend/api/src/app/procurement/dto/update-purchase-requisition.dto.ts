import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { PurchaseRequisitionLineDto } from './create-purchase-requisition.dto';
import { IsIsoDate } from '../../common/validators/formats';

export class UpdatePurchaseRequisitionDto {
  @IsIsoDate()
  @IsOptional()
  requiredDate?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000, { message: 'validation.constraints.max_length|{"max":2000}' })
  notes?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ValidateNested({ each: true })
  @Type(() => PurchaseRequisitionLineDto)
  @IsOptional()
  lines?: PurchaseRequisitionLineDto[];
}
