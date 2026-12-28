import { csrfTokenIn } from '@virtex/shared/types';

/**
 * The CSRF token this browser holds, or null.
 *
 * It reads `document.cookie` on the SPA's own origin. The cookie is host-only (it carries
 * no `Domain`, and `__Host-` forbids one), so the API must be served from the SAME origin as the
 * client — a path prefix such as `https://app.example.com/api/v1`, or a reverse proxy that fronts
 * both. A split-subdomain deployment cannot work: the browser would not expose the cookie here,
 * and `SameSite=Lax` session cookies would not be attached to the API calls either. See
 * docs/DEPLOYMENT.md.
 *
 * Deliberately NOT Angular's `HttpXsrfTokenExtractor`: the extractor only knows the single
 * unprefixed name it was configured with, so against a server that issues `__Host-XSRF-TOKEN` it
 * finds nothing, sends no header, and every state-changing request comes back 403. The
 * interceptor already read the cookie itself for that reason; logout did not, and quietly lost
 * its keepalive path in every deployment as a result. One reader, used by everything.
 */
export function readCsrfCookie(): string | null {
  return typeof document === 'undefined' ? null : csrfTokenIn(document.cookie);
}
