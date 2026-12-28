import { IsNotEmpty, IsOptional, IsUUID } from 'class-validator';
import { IsIsoDate } from '../../common/validators/formats';

/**
 * The window a profitability report covers.
 *
 * Both dates are required. A margin without a period is not a figure anyone can act on: the same
 * product looks very different over a quarter and over a launch week, and defaulting the range
 * silently would let two readers compare numbers that cover different months.
 */
export class ProfitabilityQueryDto {
  @IsIsoDate()
  @IsNotEmpty()
  startDate: string;

  @IsIsoDate()
  @IsNotEmpty()
  endDate: string;

  /** One branch's sales only. Omitted: every branch the caller may see. */
  @IsUUID()
  @IsOptional()
  branchId?: string;
}
