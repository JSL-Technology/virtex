import type { LanguageCode, LocaleContextContract, RegionalFormat } from '@virtex/shared/types';

/**
 * How a response object says "stamp the reader's locale context on me" (ARQ-01).
 *
 * `LocaleInterceptor` stamps the tenant's locale context on every serialised user. It is
 * plataforma and may not import identidad, so it cannot look for `UserResponseDto`: the DTO says it
 * itself, under this symbol — the same inversion as `STORED_PICTURES` in storage. A symbol and not
 * a property name, so it is never serialised and cannot clash with a field.
 */
export const LOCALE_SUBJECT = Symbol.for('virtex.i18n.localeSubject');

/** The tenant facts the locale context is built from: its id, to look up its defaults once. */
export interface LocaleTenant {
  readonly id: string;
  readonly countryCode?: string | null;
  readonly currency?: string | null;
  /** The IANA zone its books are dated in (`organizations.timezone`, NOT NULL). */
  readonly timezone: string;
  /** The language its books are kept in (`organizations.books_language`, NOT NULL). */
  readonly booksLanguage: LanguageCode;
}

/** One object in a response that receives a locale context. */
export interface LocaleSlot {
  /** The tenant it is read in, or `null` for a user with no current company. */
  readonly tenant: LocaleTenant | null;
  /** The reader's own format, which wins over the company's field by field. */
  readonly personalFormat: RegionalFormat | null;
  /**
   * Receives the context built for it, and the tenant's books currency from its settings (or what
   * the tenant already carried) so the object can show it on its company.
   */
  receive(context: LocaleContextContract, tenantCurrency: string | null): void;
}

/** A response object that receives a locale context. */
export interface ReceivesLocaleContext {
  [LOCALE_SUBJECT](): LocaleSlot;
}

function receivesLocaleContext(value: unknown): value is ReceivesLocaleContext {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as Partial<ReceivesLocaleContext>)[LOCALE_SUBJECT] === 'function'
  );
}

/**
 * Every locale slot in a response body, one level deep: the body itself, its top-level values and
 * the items of its top-level arrays — the shapes the API answers with (a DTO, `{ user }`,
 * `{ data: [...] }`, a list). Each owner once, however many places carry it.
 */
export function localeSlotsIn(body: unknown): LocaleSlot[] {
  if (body === null || typeof body !== 'object') return [];
  const owners = new Set<ReceivesLocaleContext>();
  const consider = (value: unknown) => {
    if (receivesLocaleContext(value)) owners.add(value);
    else if (Array.isArray(value)) for (const item of value) if (receivesLocaleContext(item)) owners.add(item);
  };
  if (receivesLocaleContext(body)) owners.add(body);
  else for (const value of Array.isArray(body) ? body : Object.values(body as Record<string, unknown>)) consider(value);
  return [...owners].map((owner) => owner[LOCALE_SUBJECT]());
}
