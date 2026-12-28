import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { IsQuantity } from '../../common/validators/quantity';

export class BillOfMaterialItemDto {
  @IsUUID()
  @IsNotEmpty()
  componentProductId: string;

  @IsQuantity()
  quantity: number;

  @IsUUID()
  @IsOptional()
  unitOfMeasureId?: string;
}

export class CreateBillOfMaterialDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsUUID()
  @IsNotEmpty()
  productId: string;

  @IsString()
  @IsOptional()
  version?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BillOfMaterialItemDto)
  @IsOptional()
  items?: BillOfMaterialItemDto[];
}
