import { PhoneNumberFormat, PhoneNumberUtil } from 'google-libphonenumber';

/**
 * The one definition of "a phone number this product will store or dial".
 *
 * Four places used to decide it on their own: two class-validator constraints asked libphonenumber,
 * the MFA DTOs matched a bare `^\+[1-9]\d{6,14}$` (which admits numbers no numbering plan issues,
 * such as `+1000000000`), and the SMS sender ran a second copy of that pattern. They disagreed, and
 * none of them returned a canonical form, so `+1 809-555-0123` was accepted, stored with its
 * spaces and then compared against `+18095550123` when the code came back.
 *
 * The rule is: the input must carry its country calling code (`+`), because ten national digits are
 * a Dominican number, a Mexican one or a New Jersey one depending on a guess this code refuses to
 * make; the separators a person types (spaces, hyphens, dots, parentheses) are ignored; and the
 * number must be one the country's numbering plan actually issues, as libphonenumber's metadata
 * says. What comes back is the E.164 string, the only form that is stored, compared or dialled.
 */
const SEPARATORS = /[\s\-().]/g;

export function canonicalE164(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const compact = value.replace(SEPARATORS, '');
  if (!/^\+\d+$/.test(compact)) return null;
  const util = PhoneNumberUtil.getInstance();
  try {
    const parsed = util.parse(compact);
    return util.isValidNumber(parsed) ? util.format(parsed, PhoneNumberFormat.E164) : null;
  } catch {
    // libphonenumber throws on an unknown calling code or a string it cannot read: not a number.
    return null;
  }
}
