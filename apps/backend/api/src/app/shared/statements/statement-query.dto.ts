import { IsOptional } from 'class-validator';
import { IsCurrencyCode, IsIsoDate } from '../../common/validators/formats';

/** The window and currency of a statement of account. Defaults: this year to date, base currency. */
export class StatementQueryDto {
  @IsIsoDate()
  @IsOptional()
  from?: string;

  @IsIsoDate()
  @IsOptional()
  to?: string;

  @IsCurrencyCode()
  @IsOptional()
  currency?: string;
}
