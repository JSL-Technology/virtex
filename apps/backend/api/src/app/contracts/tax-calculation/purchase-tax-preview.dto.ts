import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsNumber, IsOptional, IsString, IsUUID, Length, Min, ValidateNested } from 'class-validator';
import { IsIsoDate } from '../../common/validators/is-iso-date.validator';
import { IsRate } from '../../shared/validation/is-rate.decorator';

/** A purchasing line as the screen holds it while it is being written. */
export class PurchaseTaxPreviewLineDto {
  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  quantity: number;

  @IsNumber({ maxDecimalPlaces: 6 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  unitPrice: number;

  @IsUUID()
  @IsOptional()
  taxId?: string;

  @IsRate('tax')
  @IsOptional()
  taxRate?: number;
}

/**
 * What a purchasing document would come to, asked of the tax engine (ARQ-05): the order and the
 * supplier's bill forms show this instead of summing in the browser.
 */
export class PurchaseTaxPreviewDto {
  /** The document's date: the rates in force are that day's. Omitted: the company's today. */
  @IsIsoDate()
  @IsOptional()
  date?: string;

  /** ISO 4217; fixes the rounding. Omitted: the company's base currency. */
  @IsString()
  @Length(3, 3, { message: 'validation.constraints.length|{"min":3,"max":3}' })
  @IsOptional()
  currencyCode?: string;

  @ValidateNested({ each: true })
  @Type(() => PurchaseTaxPreviewLineDto)
  @ArrayMinSize(0)
  @ArrayMaxSize(500, { message: 'validation.constraints.array_max_size|{"max":500}' })
  lines: PurchaseTaxPreviewLineDto[];
}
