import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsJWT, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { IsSupportedCountry } from '../../common/validators/fiscal-profile.validator';
import { NormalizeEmail } from '../../common/transformers/normalize-email.transformer';

/** Whose a tax number is, asked by somebody signing up who has already proved their e-mail is theirs. */
export class SignupTaxpayerDto {
  @ApiProperty({ example: 'ana@ejemplo.test' })
  @NormalizeEmail()
  @IsEmail({}, { message: 'validation.register_user.email_address_not_valid' })
  @MaxLength(254, { message: 'validation.register_user.email_cannot_longer_than_254_characters' })
  email: string;

  @ApiProperty({ description: 'The proof the e-mail was verified in this signup. A six-digit code is not accepted: it could be guessed here.' })
  @IsJWT({ message: 'auth.email_verification_code_required' })
  @MaxLength(2_000, { message: 'auth.email_verification_code_required' })
  emailVerificationCode: string;

  @ApiProperty({ example: 'DO' })
  @IsSupportedCountry()
  countryCode: string;

  @ApiProperty({ example: '499-00001-1' })
  @IsString({ message: 'validation.register_user.tax_id_must_text' })
  @IsNotEmpty({ message: 'validation.register_user.tax_id_required' })
  @MaxLength(40, { message: 'validation.register_user.tax_id_must_text' })
  taxId: string;

  @ApiProperty({ required: false, description: 'The name to compare, where the number is a person’s.' })
  @IsOptional()
  @IsString({ message: 'validation.register_user.organization_name_must_text' })
  @MaxLength(200, { message: 'validation.register_user.organization_name_must_text' })
  name?: string;
}
