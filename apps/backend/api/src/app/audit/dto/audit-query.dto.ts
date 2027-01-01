import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { IsIsoDate } from '../../common/validators/is-iso-date.validator';
import { ActionType } from '../entities/audit-log.entity';

/**
 * Filters for the audit trail.
 *
 * The route took `@Query('entity')` and `@Query('entityId')` as bare strings, so the global
 * `ValidationPipe` had nothing to validate and nothing to strip — and it returned the tenant's
 * entire trail, unbounded, however many years of it there were.
 */
export class AuditQueryDto {
  /** The entity type, e.g. `JournalEntry`. */
  @IsString()
  @MaxLength(64, { message: 'validation.constraints.max_length|{"max":64}' })
  @IsOptional()
  entity?: string;

  @IsUUID('4')
  @IsOptional()
  entityId?: string;

  /** Who acted. The trail's first question is usually «who did this». */
  @IsUUID('4')
  @IsOptional()
  userId?: string;

  @IsEnum(ActionType)
  @IsOptional()
  actionType?: ActionType;

  /**
   * The first day, `YYYY-MM-DD`, of the company's calendar. A day, not an instant: an instant
   * without its zone was read in the server's UTC, and the screen asks days (F-45).
   */
  @IsIsoDate()
  @IsOptional()
  from?: string;

  /** The last day, `YYYY-MM-DD`, of the company's calendar; all of it. */
  @IsIsoDate()
  @IsOptional()
  to?: string;

  /**
   * Only what people did. Work the system does on its own (twelve periods opened with a fiscal year,
   * a scheduled report) is recorded with no actor and buried the human actions an auditor reads for.
   */
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  @IsOptional()
  peopleOnly?: boolean;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @IsOptional()
  page?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(200, { message: 'validation.constraints.max|{"max":200}' })
  @IsOptional()
  pageSize?: number;
}
