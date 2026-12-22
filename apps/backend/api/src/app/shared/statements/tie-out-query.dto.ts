import { IsOptional } from 'class-validator';
import { IsIsoDate } from '../../common/validators/is-iso-date.validator';

/** The date a subledger is tied to the ledger on. */
export class TieOutQueryDto {
  /** `YYYY-MM-DD`; today when omitted. */
  @IsOptional()
  @IsIsoDate()
  asOf?: string;
}
