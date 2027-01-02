import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_PAYMENT_TERM_DAYS, MAX_PAYMENT_TERM_INSTALLMENTS, type LocalizedName } from '@virtex/shared/types';
import { IsLocalizedName } from '../../common/validators/is-localized-name.validator';

/** One part of a term. Whether the parts make a term together is checked by the shared rules. */
export class PaymentTermInstallmentDto {
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'validation.constraints.is_number' })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  @Max(100, { message: 'validation.constraints.max|{"max":100}' })
  percentage!: number;

  @IsInt({ message: 'validation.constraints.is_int' })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  @Max(MAX_PAYMENT_TERM_DAYS, { message: `validation.constraints.max|{"max":${MAX_PAYMENT_TERM_DAYS}}` })
  dueDays!: number;
}

export class EarlyPaymentDiscountDto {
  @IsNumber({ maxDecimalPlaces: 2 }, { message: 'validation.constraints.is_number' })
  @Min(0.01, { message: 'validation.constraints.min|{"min":0.01}' })
  @Max(99.99, { message: 'validation.constraints.max|{"max":99.99}' })
  percentage!: number;

  @IsInt({ message: 'validation.constraints.is_int' })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  withinDays!: number;
}

export class PaymentTermDto {
  /** Upper-cased on the way in: `net30` and `NET30` are the same code. */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toUpperCase() : value))
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]{0,19}$/, { message: 'payment_terms.code_format' })
  code!: string;

  @IsString()
  @IsNotEmpty({ message: 'validation.constraints.is_not_empty' })
  @MaxLength(100, { message: 'validation.constraints.max_length|{"max":100}' })
  name!: string;

  @IsOptional()
  @IsLocalizedName()
  nameTranslations?: LocalizedName;

  @IsOptional()
  @IsBoolean({ message: 'validation.constraints.is_boolean' })
  isDefault?: boolean;

  @IsArray()
  @ArrayMinSize(1, { message: 'validation.constraints.array_min_size|{"min":1}' })
  @ArrayMaxSize(MAX_PAYMENT_TERM_INSTALLMENTS, { message: `validation.constraints.array_max_size|{"max":${MAX_PAYMENT_TERM_INSTALLMENTS}}` })
  @ValidateNested({ each: true })
  @Type(() => PaymentTermInstallmentDto)
  installments!: PaymentTermInstallmentDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => EarlyPaymentDiscountDto)
  earlyPaymentDiscount?: EarlyPaymentDiscountDto | null;
}

export class UpdatePaymentTermDto extends PaymentTermDto {
  /** The version the editor read; a different one means someone else saved in between. */
  @IsOptional()
  @IsInt({ message: 'validation.constraints.is_int' })
  version?: number;
}

export class SetActiveDto {
  @IsBoolean({ message: 'validation.constraints.is_boolean' })
  active!: boolean;
}
