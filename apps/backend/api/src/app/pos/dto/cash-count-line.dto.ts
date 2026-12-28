import { IsIn, IsInt, IsNumber, Max, Min } from 'class-validator';
import { MAX_DENOMINATION_QUANTITY } from '@virtex/shared/types';

/** One line of a drawer count: how many of one note or coin (V5). */
export class CashCountLineDto {
  /** The face value, in the currency's major unit. */
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  @Max(1_000_000)
  value: number;

  @IsIn(['NOTE', 'COIN'])
  form: 'NOTE' | 'COIN';

  @IsInt()
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(MAX_DENOMINATION_QUANTITY)
  quantity: number;
}
