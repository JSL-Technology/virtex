import { compact } from './text';

/**
 * Whether a value is an IBAN (ISO 13616): two letters, two check digits, up to thirty letters or
 * digits, and the whole thing ≡ 1 mod 97 once the first four characters are moved to the end and the
 * letters are read as numbers. That sum is what catches a mistyped digit, which is the mistake that
 * actually happens.
 */
export function isIban(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const iban = compact(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  let remainder = 0;
  for (const char of iban.slice(4) + iban.slice(0, 4)) {
    const digits = char >= 'A' ? String(char.charCodeAt(0) - 55) : char;
    for (const digit of digits) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

/**
 * Whether a value has the shape of a BIC, the «SWIFT code» (ISO 9362): four letters of the bank, two
 * of the country, two characters of the place and, optionally, three of the branch.
 */
export function isBic(value: unknown): boolean {
  return typeof value === 'string' && /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(compact(value));
}
