import { IsOptional } from 'class-validator';
import { CountryQueryDto } from '../../common/dto/country.dto';
import { IsIsoDate } from '../../common/validators/formats';

/** The parameters of a country —the company's own, if none is named— in force on a day. */
export class PayrollParametersQueryDto extends CountryQueryDto {
  @IsOptional()
  @IsIsoDate()
  on?: string;
}
