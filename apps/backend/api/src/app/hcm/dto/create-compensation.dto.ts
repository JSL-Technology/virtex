import { IsEnum, IsNumber, IsOptional, IsPositive } from 'class-validator';
import { PayFrequency } from '@virtex/shared/types';
import { IsCurrencyCode, IsIsoDate } from '../../common/validators/formats';

export class CreateCompensationDto {
  @IsIsoDate()
  effectiveFrom: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  baseSalary: number;

  @IsEnum(PayFrequency)
  @IsOptional()
  payFrequency?: PayFrequency;

  @IsOptional()
  @IsCurrencyCode()
  currencyCode?: string;
}

/** The starting salary, given with the hire. Its date defaults to the hire date. */
export class InitialCompensationDto {
  @IsIsoDate()
  @IsOptional()
  effectiveFrom?: string;

  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  baseSalary: number;

  @IsEnum(PayFrequency)
  @IsOptional()
  payFrequency?: PayFrequency;

  @IsOptional()
  @IsCurrencyCode()
  currencyCode?: string;
}
