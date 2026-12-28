import { IsNotEmpty } from 'class-validator';
import { IsRecaptchaToken } from './recaptcha-token.decorator';
import { IsEmailAddress } from '../../common/validators/formats';

export class ForgotPasswordDto {
  // Canonicalised so recovery finds the account regardless of the case the user types.
  @IsEmailAddress()
  @IsNotEmpty({ message: 'validation.forgot_password.email_address_cannot_empty' })
  email: string;

  @IsRecaptchaToken()
  recaptchaToken: string;
}