import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { ValidationOptions, registerDecorator } from 'class-validator';
import {
  GIVEN_PASSWORD_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  isAcceptablePassword,
} from '@virtex/shared/util-auth';

/**
 * The two passwords a request can carry, and the only two ways to declare one.
 *
 * A DTO used to spell the policy out — length, length, expression, three messages — and the four
 * that did had drifted: the one behind an invitation accepted eight characters (FU-08).
 * `password-fields.spec.ts` refuses a password property that carries neither decorator.
 */
export const NEW_PASSWORD = 'isNewPassword';
export const GIVEN_PASSWORD = 'isGivenPassword';

/** A password somebody is choosing: held to the policy in `@virtex/shared/util-auth`. */
export function IsNewPassword(options?: ValidationOptions): PropertyDecorator {
  return applyDecorators(
    ApiProperty({ minLength: PASSWORD_MIN_LENGTH, maxLength: PASSWORD_MAX_LENGTH, format: 'password' }),
    rule(NEW_PASSWORD, isAcceptablePassword, {
      message: `${'validation.password.new'}|${JSON.stringify({ min: PASSWORD_MIN_LENGTH, max: PASSWORD_MAX_LENGTH })}`,
      ...options,
    }),
  );
}

/**
 * A password somebody already has, typed to prove who they are.
 *
 * Never held to the policy: an account whose password predates a rule must still be able to sign in
 * and change it. The bound only keeps an unauthenticated request from handing Argon2 a megabyte.
 */
export function IsGivenPassword(options?: ValidationOptions): PropertyDecorator {
  return rule(
    GIVEN_PASSWORD,
    (value) => typeof value === 'string' && value.length > 0 && value.length <= GIVEN_PASSWORD_MAX_LENGTH,
    { message: 'validation.password.given', ...options },
  );
}

function rule(name: string, validate: (value: unknown) => boolean, options: ValidationOptions): PropertyDecorator {
  return (target, propertyName) =>
    registerDecorator({
      name,
      target: target.constructor,
      propertyName: propertyName as string,
      options,
      validator: { validate },
    });
}
