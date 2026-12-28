import { IsOptional } from 'class-validator';
import { IsCountryCode } from '../validators/formats';

/** `?country=DO`. Omitted, whoever asks decides what country is meant. */
export class CountryQueryDto {
  @IsOptional()
  @IsCountryCode()
  country?: string;
}

/** The same where there is no answer without a country. */
export class RequiredCountryQueryDto {
  @IsCountryCode()
  country: string;
}

/** `/countries/DO/…` */
export class CountryParamDto {
  @IsCountryCode()
  countryCode: string;
}
