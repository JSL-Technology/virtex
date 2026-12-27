import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { IsIsoDate } from '../../common/validators/is-iso-date.validator';
import { LONGEST_REMINDER_DAYS, MOST_REMINDERS } from '../entities/filing-calendar-settings.entity';

export class FilingDeadlinesQueryDto {
  @IsIsoDate()
  from: string;

  @IsIsoDate()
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
  @IsIsoDate()
  filedOn: string;

  /** The authority's acknowledgement, where it gives one. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  reference?: string | null;
}
