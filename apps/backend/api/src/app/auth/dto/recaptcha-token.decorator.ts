import { applyDecorators } from '@nestjs/common';
import { IsNotEmpty, IsString, ValidateIf } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { processEnvironment } from '../../config/environment';

/** Is the bot check switched off for this process? The same answer `GoogleRecaptchaModule` gets. */
const recaptchaDisabled = () => processEnvironment().get('RECAPTCHA_DISABLED');

/**
 * The reCAPTCHA token on a public, unauthenticated endpoint.
 *
 * `RECAPTCHA_DISABLED=true` is the documented way to turn the bot check off, and
 * `GoogleRecaptchaModule` honours it via `skipIf`. The DTOs did not: they demanded the token
 * unconditionally, so a request without one was rejected with 400 "El token de reCAPTCHA es
 * obligatorio" before the guard — the thing that was supposed to be skipping the check — ever ran.
 * The switch therefore did nothing observable, and login was impossible in any environment that
 * used it, which is every local checkout.
 */
export const IsRecaptchaToken = () =>
  applyDecorators(
    ApiProperty({
      description: 'Google reCAPTCHA v3 token. Optional only when RECAPTCHA_DISABLED=true.',
      required: true,
    }),
    ValidateIf(() => !recaptchaDisabled()),
    IsString(),
    IsNotEmpty({ message: 'validation.constraints.is_recaptcha_token' }),
  );
