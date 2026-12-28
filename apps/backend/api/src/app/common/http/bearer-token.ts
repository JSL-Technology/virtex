/** Longer than any credential this API gives out: a header beyond it is refused unread. */
const LONGEST = 4_096;

/**
 * What an `Authorization: Bearer …` header carries, or `null` when it carries nothing or another kind of
 * credential.
 *
 * Without a regular expression, because the header is the caller's and a pattern such as `\s+(.+)` goes
 * back over a long run of spaces again and again (CodeQL js/polynomial-redos).
 */
export function bearerToken(header: unknown): string | null {
  if (typeof header !== 'string' || header.length > LONGEST) return null;
  const value = header.trim();
  if (value.slice(0, 7).toLowerCase() !== 'bearer ') return null;
  const token = value.slice(7).trim();
  return token === '' || token.includes(' ') ? null : token;
}
