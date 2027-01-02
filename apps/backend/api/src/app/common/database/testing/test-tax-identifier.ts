import { randomInt } from 'node:crypto';
import { validateTaxId } from '../../../markets';

/**
 * A company identifier drawn at random in a market, valid by the market's own check.
 *
 * Its own module, without the suites' database harness, so that the verifiers draw the same way
 * (`tools/verify/support/probe-run.ts`): `integration-db.ts` needs Jest's globals and cannot be
 * loaded outside a suite. Whether the identifier is free is the caller's to ask: `test-taxpayer.ts`
 * draws again while the index refuses it, a probe run while a company holds it.
 */

/** Bodies drawn before giving up on a market's check completing one. */
const BODIES = 8;
const DIGITS = '0123456789';
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const draw = (alphabet: string, length: number) =>
  Array.from({ length }, () => alphabet[randomInt(0, alphabet.length)]).join(
    '',
  );
const pairs = (alphabet: string) =>
  [...alphabet].flatMap((a) => [...alphabet].map((b) => a + b));

/**
 * A company's identifier in each market a suite uses, as its authority writes it: a random body,
 * and the completions to try until the market's own check accepts one. Exactly one completes a
 * body, but the arithmetic stays in the market's package: this only asks it.
 */
const COMPANY_IDENTIFIER: Record<
  string,
  { body: () => string; completions: readonly string[] }
> = {
  // RNC: nine digits, a company's starting with 1; the last is the check digit.
  DO: { body: () => `1${draw(DIGITS, 7)}`, completions: [...DIGITS] },
  // NIT: the company form, nine digits starting with 9, and its verification digit.
  CO: { body: () => `9${draw(DIGITS, 8)}`, completions: [...DIGITS] },
  // RUT: a company's in the 76 million range, and its check character (K for ten).
  CL: { body: () => `76${draw(DIGITS, 6)}`, completions: [...DIGITS, 'K'] },
  // RUC of a company: 20, eight digits, and the check digit.
  PE: { body: () => `20${draw(DIGITS, 8)}`, completions: [...DIGITS] },
  // CNPJ: eight digits of the company, 0001 for its head office, and two check digits.
  BR: { body: () => `${draw(DIGITS, 8)}0001`, completions: pairs(DIGITS) },
  // RFC of a company: three letters, a date of incorporation, two characters and the check one.
  // CUIT of a company: 30, eight digits and the check digit. A body whose digit would be ten has
  // no completion (AFIP changes the prefix instead), and the next body is drawn.
  AR: { body: () => `30${draw(DIGITS, 8)}`, completions: [...DIGITS] },
  // EIN: an IRS-assigned prefix (12) and seven digits, as the IRS writes it. It has no check digit,
  // so the first completion is the one.
  US: { body: () => `12-${draw(DIGITS, 6)}`, completions: [...DIGITS] },
  MX: {
    body: () =>
      `${draw(LETTERS, 3)}${draw(DIGITS, 2)}${String(randomInt(1, 13)).padStart(2, '0')}${String(randomInt(1, 29)).padStart(2, '0')}${draw(LETTERS + DIGITS, 2)}`,
    completions: [...DIGITS, 'A'],
  },
};

/**
 * An identifier valid in `country` for a company, chosen at random.
 *
 * @throws for a market this has no shape for: a suite that needs one adds it to
 * `COMPANY_IDENTIFIER`, as its authority writes it.
 */
export function uniqueTestTaxId(country = 'DO'): string {
  const market = country.toUpperCase();
  const shape = COMPANY_IDENTIFIER[market];
  if (!shape)
    throw new Error(
      `uniqueTestTaxId: no company identifier shape for ${market} yet — add it to COMPANY_IDENTIFIER.`,
    );
  for (let attempt = 0; attempt < BODIES; attempt++) {
    const body = shape.body();
    const completion = shape.completions.find((suffix) =>
      validateTaxId(market, `${body}${suffix}`, 'company'),
    );
    if (completion !== undefined) return `${body}${completion}`;
  }
  throw new Error(
    `uniqueTestTaxId: ${BODIES} bodies drawn for ${market} and the market's check completed none`,
  );
}
