/** What a label of a domain may be made of, accented letters included: `café.do` is a domain. */
const LABEL = '[a-z0-9\\u00a1-\\uffff](?:[a-z0-9\\u00a1-\\uffff-]{0,61}[a-z0-9\\u00a1-\\uffff])?';
const ATOM = "[a-z0-9!#$%&'*+/=?^_`{|}~\\u00a1-\\uffff-]+";

const EMAIL = new RegExp(`^${ATOM}(?:\\.${ATOM})*@(?:${LABEL}\\.)+(?:[a-z\\u00a1-\\uffff]{2,63}|xn--[a-z0-9-]{1,59})$`, 'i');

/** The longest address that can be used to send (RFC 5321, §4.5.3.1.3: 256 with its angle brackets). */
export const EMAIL_MAX_LENGTH = 254;

/**
 * Whether a value is an e-mail address one can write to over the internet.
 *
 * Stricter than what a browser takes for one (`ana@empresa`, with no «.do», passes there) and than a
 * loose pattern (`a..b@x.do`, `ana@-x.do`): mail to any of those never arrives. There were five rules
 * in the product, and an address the screen accepted was refused on saving.
 */
export function isEmailAddress(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > EMAIL_MAX_LENGTH) return false;
  return value.lastIndexOf('@') <= 64 && EMAIL.test(value);
}

/** An address as it is stored and looked for: trimmed and in lower case, so one person is one address. */
export function emailOf(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Whether a value is a telephone as people write one: digits with the usual separators, a `+` before
 * and an extension after, if any. Not a number to dial by machine —the switchboard «(809) 555-1234
 * ext. 12» is a fine thing to keep of a customer— but not «abc» either.
 */
export function isPhoneText(value: unknown): value is string {
  return typeof value === 'string' && /^\+?[0-9\s().-]{6,24}(\s*(ext\.?|x|#)\s*[0-9]{1,6})?$/i.test(value);
}

/** Whether a value is a whole address of the web that travels encrypted: `https://…`, with its host. */
export function isHttpsAddress(value: unknown): value is string {
  if (typeof value !== 'string' || /\s/.test(value) || !/^https:\/\//i.test(value)) return false;
  try {
    return new URL(value).hostname !== '';
  } catch {
    return false;
  }
}

/** Whether a value is the name of a domain mail can be sent to: `empresa.do`. */
export function isMailDomain(value: unknown): value is string {
  return typeof value === 'string' && isEmailAddress(`buzon@${value}`);
}
