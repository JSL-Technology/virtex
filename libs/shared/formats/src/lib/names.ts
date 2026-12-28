import { withoutAccents, wordsOf } from './text';

/**
 * The names the product gives to things —codes, keys, identifiers—, which a program reads. What a person
 * reads is in `text.ts`.
 */

/**
 * Letters, digits, `-` and `_`: what goes whole in an address, a file name or a sealed text, because
 * none of them has to be escaped there.
 */
export function isPlainName(value: unknown, maxLength = Number.POSITIVE_INFINITY): value is string {
  return typeof value === 'string' && value.length <= maxLength && /^[A-Za-z0-9_-]+$/.test(value);
}

/** What of a text can go in a plain name, with `instead` in the place of each character that cannot. */
export function plainNameOf(text: string, instead: '' | '_' = ''): string {
  return text.replace(/[^A-Za-z0-9_-]/g, instead);
}

/** The name of a variable or a column: letters, digits and `_`, not beginning with a digit. */
export function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

/** Words in lower case joined by hyphens: `plan-pro`. {@link slugOf} makes one of a text. */
export function isSlug(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(value);
}

/** A code people write on paper and look for —of a branch, of a unit—: letters, digits and hyphens. `SDQ-01`. */
export function isShortCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]*$/.test(value);
}

/** Nothing but letters and digits, as the codes the tax authorities give: `B01`, `E31`, `55`. */
export function isAlphanumeric(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]+$/.test(value);
}

/** The code of an error, which programs tell apart and nobody reads: `AUTH_USER_NOT_FOUND`. */
export function isErrorCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{2,}$/.test(value);
}

/** A SHA-256 written in base64url, which is always 43 characters: a signature, the challenge of a sign-in. */
export function isDigestText(value: unknown): value is string {
  return isPlainName(value, 43) && value.length === 43;
}

/** The words of a name written `likeThis` or `LikeXMLFile`, told apart by `between`. */
export function splitName(name: string, between: '_' | ' '): string {
  return name.replace(/([a-z0-9])([A-Z])/g, `$1${between}$2`).replace(/([A-Z]+)([A-Z][a-z])/g, `$1${between}$2`);
}

/** A name in the form of the keys of the catalogue: `payFrequency` and `PAY FREQUENCY` → `pay_frequency`. */
export function snakeName(name: string): string {
  return wordsOf(splitName(withoutAccents(name), '_')).join('_');
}

/**
 * The name of a field as words, for when nobody has given it any: `lines.2.expenseAccountId` →
 * `expense account`. The last resort of a message, never a substitute for a text of the catalogue.
 */
export function readableName(path: string): string {
  const steps = path.split('.').filter((step) => !/^\d+$/.test(step));
  return splitName((steps.at(-1) ?? path).replace(/Id$/, ''), ' ').replace(/[_-]+/g, ' ').trim().toLowerCase();
}
