import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, Max, MaxLength } from 'class-validator';
import { Transform } from 'class-transformer';
import { UNIT_CATEGORIES, UnitCategory } from '@virtex/shared/types';
import { IsShortCode } from '../../common/validators/formats';

export class CreateTenantUnitOfMeasureDto {
  /** Short code products carry, e.g. `SC50`. Upper case, letters, digits and hyphens. */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(16)
  @IsShortCode({ message: 'uom.errors.symbol_format' })
  symbol: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name: string;

  @IsIn(UNIT_CATEGORIES)
  category: UnitCategory;

  /**
   * How many of the category's reference unit it is — 50 for a 50 kg sack, the kilogram being the
   * reference of weight (INV-14). Omitted or `null`: its size depends on the product.
   */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 12 })
  @IsPositive()
  @Max(1_000_000_000)
  ratio?: number | null;
}

/** What can change of a company unit: its name and its ratio (see `updateForTenant`). */
export class UpdateTenantUnitOfMeasureDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 12 })
  @IsPositive()
  @Max(1_000_000_000)
  ratio?: number | null;
}
