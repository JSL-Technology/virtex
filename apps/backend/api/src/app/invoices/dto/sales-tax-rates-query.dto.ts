import { IsIsoDate } from '../../common/validators/formats';

export class SalesTaxRatesQueryDto {
  /** The invoice's date, `YYYY-MM-DD`. */
  @IsIsoDate()
  date: string;
}
