import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsInt, IsString, MaxLength, MinLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { PUBLIC_API_SCOPES, PublicApiScope } from '../../shared/permissions/public-api-scopes';

/** How long a key may live. There is no «never»: a forgotten key has to stop by itself. */
export const API_KEY_LIFETIMES_DAYS = [30, 90, 180, 365] as const;
/** How long the replaced key keeps working, so an integration can change over without a cut. */
export const API_KEY_OVERLAP_HOURS = [0, 24, 72, 168] as const;

export class CreateApiKeyDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString({ message: 'validation.constraints.is_string' })
  @MinLength(3, { message: 'validation.constraints.min_length|{"min":3}' })
  @MaxLength(80, { message: 'validation.constraints.max_length|{"max":80}' })
  name: string;

  @IsArray({ message: 'validation.constraints.is_array' })
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(PUBLIC_API_SCOPES.length, { message: 'validation.constraints.array_max_size' })
  @ArrayUnique()
  @IsIn(PUBLIC_API_SCOPES, { each: true, message: 'validation.constraints.is_in' })
  scopes: PublicApiScope[];

  @IsInt()
  @IsIn(API_KEY_LIFETIMES_DAYS, { message: 'validation.constraints.is_in' })
  expiresInDays: number;
}

export class RotateApiKeyDto {
  @IsInt()
  @IsIn(API_KEY_OVERLAP_HOURS, { message: 'validation.constraints.is_in' })
  overlapHours: number;
}
