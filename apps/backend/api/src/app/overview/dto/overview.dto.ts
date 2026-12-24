import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class ActivityQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(50, { message: 'validation.constraints.max|{"max":50}' })
  @IsOptional()
  limit?: number;
}

export class EventsQueryDto {
  /** How far ahead to look. A month is the horizon a close and a filing both sit inside. */
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(180, { message: 'validation.constraints.max|{"max":180}' })
  @IsOptional()
  days?: number;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(50, { message: 'validation.constraints.max|{"max":50}' })
  @IsOptional()
  limit?: number;
}
