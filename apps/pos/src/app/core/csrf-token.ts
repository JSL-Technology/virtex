import { csrfTokenIn } from '@virtex/shared/types';

/**
 * The CSRF token this browser holds, or null. Ported verbatim from the web client so the POS app
 * speaks the same double-submit protocol: production issues `__Host-XSRF-TOKEN`, local plain-HTTP
 * dev falls back to `XSRF-TOKEN`.
 */
export function readCsrfCookie(): string | null {
  return typeof document === 'undefined' ? null : csrfTokenIn(document.cookie);
}
