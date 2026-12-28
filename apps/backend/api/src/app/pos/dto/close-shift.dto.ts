import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNumber, IsOptional, IsString, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { CashCountLineDto } from './cash-count-line.dto';

export class CloseShiftDto {
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(1_000_000_000)
  closingBalance: number;

  /** Why the count differs from what was expected. Required when it does. */
  @IsString()
  @IsOptional()
  @MaxLength(500, { message: 'validation.constraints.max_length|{"max":500}' })
  closingNotes?: string;

  /**
   * The count, note by note and coin by coin (V5). When given, it must add up to `closingBalance`;
   * when the company requires it, a closing without it is refused.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => CashCountLineDto)
  closingCount?: CashCountLineDto[];
}
