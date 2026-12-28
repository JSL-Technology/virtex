import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsOptional, IsUUID, ValidateNested } from 'class-validator';
import { IsCurrencyCode, IsIsoDate } from '../../common/validators/formats';
import { IsQuantity } from '../../common/validators/quantity';

class PriceQueryDto {
  @IsUUID()
  productId: string;

  @IsQuantity('from-none')
  quantity: number;
}

/** `POST /price-lists/resolve`: the prices a document being composed will be charged at. */
export class ResolvePricesDto {
  @IsOptional()
  @IsUUID()
  customerId?: string;

  /** The document's currency; the organization's base currency when omitted. */
  @IsOptional()
  @IsCurrencyCode()
  currencyCode?: string;

  /** The document's issue date; today when omitted. */
  @IsOptional()
  @IsIsoDate()
  date?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => PriceQueryDto)
  lines: PriceQueryDto[];
}
