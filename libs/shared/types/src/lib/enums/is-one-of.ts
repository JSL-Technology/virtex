/**
 * Whether a value that came from outside the type system — an address, a file, an answer read as
 * text — is one of a closed list, and the list's type for it when it is.
 *
 *   isOneOf(MESSAGE_TONES, query['tone'])                  // MessageTone
 *   isOneOf(Object.values(QuoteStatus), query['status'])   // QuoteStatus
 */
export function isOneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return (list as readonly unknown[]).includes(value);
}
