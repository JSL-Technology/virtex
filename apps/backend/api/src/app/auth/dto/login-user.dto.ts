import { IsRecaptchaToken } from './recaptcha-token.decorator';
import { IsBoolean, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { IsGivenPassword } from '../../common/validators/passwords.validator';
import { ApiProperty } from '@nestjs/swagger';
import { IsEmailAddress } from '../../common/validators/formats';

export class LoginUserDto {
  @ApiProperty({ example: 'user@example.com', description: 'User email address' })
  // Same canonicalisation as registration, so a customer who signed up as `Juan@x.com` still
  // authenticates when their keyboard offers `juan@x.com`.
  @IsEmailAddress()
  @IsNotEmpty({ message: 'validation.login_user.email_address_cannot_empty' })
  email: string;

  @ApiProperty({ example: 'SecureP@ssw0rd', description: 'User password' })
  @IsGivenPassword()
  password: string;

  @ApiProperty({ example: false, description: 'Remember session', required: false })
  @IsBoolean()
  @IsOptional()
  rememberMe?: boolean;

  @IsRecaptchaToken()
  recaptchaToken: string;

  @ApiProperty({ example: '123456', description: '2FA Code if enabled', required: false })
  @IsString()
  @IsOptional()
  twoFactorCode?: string;
}
