import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { LONGEST_REMINDER_DAYS, MOST_REMINDERS } from '../entities/filing-calendar-settings.entity';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class FilingDeadlinesQueryDto {
  @IsISO8601({ strict: true })
  @Matches(ISO_DATE)
  from: string;

  @IsISO8601({ strict: true })
  @Matches(ISO_DATE)
  to: string;
}

export class DecideObligationDto {
  /** `null` goes back to what its market says of a taxpayer like it. */
  @ValidateIf((dto: DecideObligationDto) => dto.applies !== null)
  @IsBoolean()
  applies: boolean | null;
}

export class FilingRemindersDto {
  @IsArray()
  @ArrayMaxSize(MOST_REMINDERS)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(LONGEST_REMINDER_DAYS, { each: true })
  reminderDays: number[];
}

export class MarkFiledDto {
  @IsISO8601({ strict: true })
  @Matches(ISO_DATE)
  filedOn: string;

  /** The authority's acknowledgement, where it gives one. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  reference?: string | null;
}
