import { isBic, isIban } from './bank';
import { isCountryCode, isCurrencyCode } from './codes';
import { isEmailAddress, isHttpsAddress, isPhoneText } from './contact';
import { isAlphanumeric, isPlainName, isShortCode } from './names';

/** What a form field holds, as far as a rule needs to know. */
interface Field {
  readonly value: unknown;
}

/** A rule of a form field: nothing when it is met, the name of the error when it is not. */
export type FieldRule = (field: Field) => Record<string, true> | null;

/**
 * A format made into the rule of a form field.
 *
 * It has the form of an Angular validator without needing Angular, so the web and the till put in
 * their fields the very function the server checks the request with. A blank field passes: whether it
 * must be filled in is another rule.
 */
export function fieldRule(accepts: (value: string) => boolean, error: string): FieldRule {
  return ({ value }) => {
    const text = typeof value === 'string' ? value.trim() : value === null || value === undefined ? '' : String(value);
    return text === '' || accepts(text) ? null : { [error]: true };
  };
}

export const emailField = fieldRule(isEmailAddress, 'email');
export const phoneField = fieldRule(isPhoneText, 'phone');
export const ibanField = fieldRule(isIban, 'iban');
export const bicField = fieldRule(isBic, 'bic');
export const httpsField = fieldRule(isHttpsAddress, 'https');
/** The codes are asked in any case: the field shows what was written, and the server stores it in capitals. */
export const countryField = fieldRule((text) => isCountryCode(text.toUpperCase()), 'country');
export const currencyField = fieldRule((text) => isCurrencyCode(text.toUpperCase()), 'currency');
export const shortCodeField = fieldRule(isShortCode, 'shortCode');
export const alphanumericField = fieldRule(isAlphanumeric, 'alphanumeric');
export const plainNameField = fieldRule((text) => isPlainName(text), 'plainName');
