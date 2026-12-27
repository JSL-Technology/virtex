import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { CHOICES_LIMIT } from '@virtex/shared/types';

import { CommaSeparated } from './comma-separated';

/**
 * What a field asks for when somebody has to choose one record of many: what was typed, or the
 * records a form already holds. Each list adds what the choice is for.
 */
export class ChoicesQueryDto {
  @IsOptional()
  @IsString({ message: 'validation.constraints.is_string' })
  @MaxLength(120, { message: 'validation.constraints.max_length|{"max":120}' })
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'validation.constraints.is_int' })
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(CHOICES_LIMIT, { message: 'validation.constraints.max|{"max":50}' })
  limit: number = CHOICES_LIMIT;

  /**
   * Only these records, whatever they are wanted for: a document names them since before they were
   * withdrawn. Several at once, because the lines of one document name one each.
   */
  @IsOptional()
  @CommaSeparated()
  @IsArray({ message: 'validation.constraints.is_array' })
  @ArrayMaxSize(CHOICES_LIMIT, { message: 'validation.constraints.array_max_size|{"max":50}' })
  @IsUUID('all', { each: true, message: 'validation.constraints.is_uuid' })
  ids?: string[];
}
