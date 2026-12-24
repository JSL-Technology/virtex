import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { IsIsoDate } from '../../common/validators/is-iso-date.validator';
import { ExchangeRateFeedStatus } from '../entities/exchange-rate-feed.entity';

/** An operator's reading of a feed: the days to read (by publication), and whether to write past its bound. */
export class RunOfficialRateFeedDto {
  @IsOptional()
  @IsIsoDate()
  from?: string;

  @IsOptional()
  @IsIsoDate()
  to?: string;

  /**
   * Write figures that moved more than the feed's daily bound — a devaluation the operator has
   * confirmed against the publication. Without it such a figure is reported and not written.
   */
  @IsOptional()
  @IsBoolean()
  acceptJumps?: boolean;
}

export class SetOfficialRateFeedStatusDto {
  @IsIn(Object.values(ExchangeRateFeedStatus))
  status: ExchangeRateFeedStatus;
}

export class OfficialRateFeedRunsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** One currency on one day, by the day its rate is the official one for. */
export class OfficialRateDayDto {
  @Matches(/^[A-Z]{3}$/)
  currency: string;

  @IsIsoDate()
  effectiveOn: string;
}

/** The path of a corrected day. */
export class CorrectedRateParamsDto extends OfficialRateDayDto {
  @IsString()
  @MaxLength(32)
  code: string;
}

export class StatedRateDto extends OfficialRateDayDto {
  @IsNumber({ maxDecimalPlaces: 6 })
  @IsPositive()
  rate: number;
}

export class CorrectOfficialRateDto extends StatedRateDto {
  /** What the figure rests on: the authority's own table, its notice. */
  @IsString()
  @MinLength(10)
  @MaxLength(500)
  reason: string;
}

export class CompareOfficialRatesDto {
  /** A year of days for a few currencies. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => StatedRateDto)
  rates: StatedRateDto[];
}
