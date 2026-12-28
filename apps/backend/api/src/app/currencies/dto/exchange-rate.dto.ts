import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { RateScope, ExchangeRateType } from '@virtex/shared/types';
import { IsCurrencyCode, IsIsoDate } from '../../common/validators/formats';
import { IsUnitPrice } from '../../common/validators/quantity';

export class RecordRateDto {
  @IsCurrencyCode()
  fromCurrency: string;

  @IsCurrencyCode()
  toCurrency: string;

  /**
   * Units of `toCurrency` for one unit of `fromCurrency`.
   *
   * Stated in the field names rather than left to a comment, because a rate is just a number and
   * reading the direction backwards is the mistake that recorded a USD 100 invoice as 1.70 DOP.
   */
  @IsUnitPrice('some')
  rate: number;

  @IsIsoDate()
  date: string;

  @IsEnum(ExchangeRateType)
  @IsOptional()
  rateType?: ExchangeRateType;

  /** `DGII`, `DOF`, `TRM`, `BCRA`, `SUNAT`… The authority or provider the figure comes from. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(32, { message: 'validation.constraints.max_length|{"max":32}' })
  @IsOptional()
  source?: string;
}

export class BackfillRatesDto {
  @IsIsoDate()
  startDate: string;

  @IsIsoDate()
  endDate: string;

  /**
   * How many days at most. A backfill is one upstream request per day, and an unbounded range is
   * an unbounded bill.
   */
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(370, { message: 'validation.constraints.max|{"max":370}' })
  @IsOptional()
  maxDays?: number;
}

export class RateLookupDto {
  @IsCurrencyCode()
  from: string;

  @IsCurrencyCode()
  to: string;

  @IsIsoDate()
  date: string;

  @IsEnum(ExchangeRateType)
  @IsOptional()
  rateType?: ExchangeRateType;
}

export class RateHistoryQueryDto {
  /** Rates involving this currency, on either side. */
  @IsCurrencyCode()
  @IsOptional()
  currency?: string;

  @IsEnum(ExchangeRateType)
  @IsOptional()
  rateType?: ExchangeRateType;

  @IsEnum(RateScope)
  @IsOptional()
  scope?: RateScope;

  @IsIsoDate()
  @IsOptional()
  from?: string;

  @IsIsoDate()
  @IsOptional()
  to?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(500, { message: 'validation.constraints.max|{"max":500}' })
  @IsOptional()
  limit?: number;
}

/** Many rates at once — a month of the authority's published table pasted from a spreadsheet. */
export class ImportRatesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => RecordRateDto)
  rates: RecordRateDto[];
}
