/**
 * The names the cookie against forged requests travels under. Every deployment issues the first;
 * local plain-HTTP development cannot, because the `__Host-` prefix mandates `Secure` and browsers
 * refuse a Secure cookie over HTTP.
 */
export const CSRF_COOKIE = { secure: '__Host-XSRF-TOKEN', plain: 'XSRF-TOKEN' } as const;

/** Both, most secure first: the order they are looked for in. */
export const CSRF_COOKIE_NAMES = Object.values(CSRF_COOKIE);

/**
 * The token of the CSRF cookie among the ones a page sees (`document.cookie`), or `null`: what a client
 * sends back in the header, whichever of the two names this deployment gives the cookie.
 */
export function csrfTokenIn(cookies: string): string | null {
  const written = new Map(cookies.split(';').map((cookie) => [cookie.slice(0, cookie.indexOf('=')).trim(), cookie.slice(cookie.indexOf('=') + 1)]));
  const value = CSRF_COOKIE_NAMES.map((name) => written.get(name)).find((found) => found !== undefined);
  return value === undefined ? null : decodeURIComponent(value.trim());
}

/** The header a client copies the cookie into, so the server can tell the request is the page's own. */
export const CSRF_HEADER = 'X-XSRF-TOKEN';
