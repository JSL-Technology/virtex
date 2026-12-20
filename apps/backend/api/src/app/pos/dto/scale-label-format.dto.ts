import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, Matches, Max, Min, ValidateNested } from 'class-validator';
import { MASS_UNIT_KILOGRAMS } from '@virtex/shared/types';

/** One prefix's layout, as the settings screen sends it (doc 15, V6). */
export class ScaleLabelFormatDto {
  @Matches(/^2\d$/, { message: 'pos.scale_label.invalid_prefix' })
  prefix: string;

  @IsInt()
  @Min(4, { message: 'validation.constraints.min|{"min":4}' })
  @Max(6, { message: 'validation.constraints.max|{"max":6}' })
  pluDigits: number;

  @IsIn(['WEIGHT', 'PRICE'])
  value: 'WEIGHT' | 'PRICE';

  @IsInt()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(3, { message: 'validation.constraints.max|{"max":3}' })
  decimals: number;

  /** The unit the scale weighs in; required for a weight, ignored for a price. */
  @IsOptional()
  @IsIn(Object.keys(MASS_UNIT_KILOGRAMS))
  weightUnit?: string | null;

  @IsOptional()
  @IsBoolean()
  valueCheckDigit?: boolean;
}

/** The company's whole list: what is sent replaces what was there. */
export class ReplaceScaleLabelFormatsDto {
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => ScaleLabelFormatDto)
  formats: ScaleLabelFormatDto[];
}
