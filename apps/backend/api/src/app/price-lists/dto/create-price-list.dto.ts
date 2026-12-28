import { Type } from 'class-transformer';
import {
  IsString,
  IsNotEmpty,
  IsArray,
  ValidateNested,
  IsUUID,
  IsEnum,
  IsOptional,
  IsBoolean,
  MaxLength,
  ArrayMaxSize,
} from 'class-validator';
import { PriceListStatus } from '@virtex/shared/types';
import { IsCurrencyCode, IsIsoDate } from '../../common/validators/formats';
import { IsQuantity, IsUnitPrice } from '../../common/validators/quantity';

class CreatePriceListItemDto {
  @IsUUID()
  @IsNotEmpty()
  productId: string;

  @IsUnitPrice()
  price: number;

  /** The quantity from which this price applies; 1 when omitted. */
  @IsOptional()
  @IsQuantity()
  minQuantity?: number;
}

export class CreatePriceListDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  /** ISO 4217: a list is in one currency and is never converted. */
  @IsCurrencyCode()
  currency: string;

  // Strings, for the same reason as `CreateVendorBillDto`: `enableImplicitConversion` turns a
  // `Date`-typed property into a `Date` before validation, and `@IsDateString()` refuses anything
  // that is not a string, so the request could never be accepted.
  @IsIsoDate()
  @IsNotEmpty()
  validFrom: string;

  @IsIsoDate()
  @IsNotEmpty()
  validTo: string;

  @IsEnum(PriceListStatus)
  @IsOptional()
  status?: PriceListStatus;

  /** The list for every customer without one, in this currency. Clears the flag on the others. */
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsArray()
  @ArrayMaxSize(10_000)
  @ValidateNested({ each: true })
  @Type(() => CreatePriceListItemDto)
  items: CreatePriceListItemDto[];
}
