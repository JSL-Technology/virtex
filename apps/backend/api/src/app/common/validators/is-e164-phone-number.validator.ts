import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { canonicalE164 } from '../phone/e164';

/**
 * A phone number in E.164 that the country's numbering plan issues. See `canonicalE164` for why a
 * number without its `+<country code>` is refused rather than guessed.
 */
@ValidatorConstraint({ name: 'isE164PhoneNumber', async: false })
export class IsE164PhoneNumberConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    // `NormalizePhone` has already rewritten a valid number to its canonical form, so anything that
    // is not exactly canonical here is either invalid or reached the DTO without the transform.
    return typeof value === 'string' && canonicalE164(value) === value;
  }

  defaultMessage(): string {
    return 'validation.constraints.is_e164_phone_number';
  }
}

export function IsE164PhoneNumber(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsE164PhoneNumberConstraint,
    });
  };
}

/**
 * Rewrite a phone number to the E.164 form it is stored, compared and dialled in.
 *
 * `class-transformer` runs before `class-validator`, so `+1 (809) 555-0123` becomes `+18095550123`
 * and is validated, persisted and later matched in that one form. A value that is not a valid
 * number is left as it came, so `IsE164PhoneNumber` reports it instead of the transform hiding it.
 */
export const NormalizePhone = () =>
  applyDecorators(Transform(({ value }: { value: unknown }) => canonicalE164(value) ?? value));
