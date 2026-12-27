/**
 * The names the cookie against forged requests travels under. Every deployment issues the first;
 * local plain-HTTP development cannot, because the `__Host-` prefix mandates `Secure` and browsers
 * refuse a Secure cookie over HTTP.
 */
export const CSRF_COOKIE = { secure: '__Host-XSRF-TOKEN', plain: 'XSRF-TOKEN' } as const;

/** Both, most secure first: the order they are looked for in. */
export const CSRF_COOKIE_NAMES = Object.values(CSRF_COOKIE);

/** The header a client copies the cookie into, so the server can tell the request is the page's own. */
export const CSRF_HEADER = 'X-XSRF-TOKEN';
