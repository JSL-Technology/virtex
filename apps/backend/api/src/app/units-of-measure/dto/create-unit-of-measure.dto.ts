import { IsString, IsNotEmpty, IsOptional, IsNumber, IsPositive, Max } from 'class-validator';

export class CreateUnitOfMeasureDto {
  @IsString()
  @IsNotEmpty()
  symbol: string;

  @IsString()
  @IsNotEmpty()
  category: string;

  @IsString()
  @IsNotEmpty()
  nameKey: string;

  /** How many of the category's reference unit it is (INV-14); omitted, its size is per product. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 12 })
  @IsPositive()
  @Max(1_000_000_000)
  ratio?: number | null;
}
