import { isDevLikeEnvironment } from '../../config/environment';

/**
 * Mirrors Fastify's own (internal, unexported) `TrustProxyFunction` shape structurally, since
 * `fastify` does not export it for consumers to name directly.
 */
type TrustProxyFunction = (address: string, hop: number) => boolean;

/**
 * A-1 FIX: Resolve the Fastify `trustProxy` setting from the environment.
 *
 * Without trustProxy, `request.ip` behind a reverse proxy (Render/Cloudflare/nginx) is the
 * proxy's address for EVERY request. That silently defeats: ThrottlerGuard (one shared bucket
 * for the whole platform => self-DoS and zero brute-force protection), lockout attribution,
 * impossible-travel detection, geo-location, per-session IP display, and the IP binding of the
 * pending-2FA session.
 *
 * Accepted values, mirroring Fastify's own contract:
 *   - unset  => `false` in development/test (direct socket), `1` everywhere else (one proxy hop).
 *   - "true" => trust every hop. ONLY safe when the app is unreachable except through the proxy;
 *               otherwise a client can spoof its IP by injecting X-Forwarded-For entries.
 *   - "2"    => trust N hops (use when chaining CDN + LB).
 *   - CIDR/IP list ("10.0.0.0/8,192.168.1.1") => trust only these proxies. Most precise option.
 */
export function parseTrustProxy(raw?: string): boolean | string[] | TrustProxyFunction {
  const value = raw?.trim();
  if (!value) {
    // Allow-list. Getting this wrong is not cosmetic: with `trustProxy: false` behind a proxy,
    // `request.ip` is the proxy's address for every request, which collapses the login rate limit
    // into one shared bucket, misattributes lockouts, and defeats impossible-travel detection and
    // the IP binding of the pending-2FA session. A deployment that has not set NODE_ENV correctly
    // must get the deployment default (one hop), not the development one.
    return isDevLikeEnvironment() ? false : trustHops(1);
  }
  if (value.toLowerCase() === 'true') return true;
  if (value.toLowerCase() === 'false') return false;
  if (/^\d+$/.test(value)) return trustHops(Number(value));
  return value.split(',').map((entry) => entry.trim()).filter(Boolean);
}

/**
 * Trust the N nearest hops. Fastify asks with each address's position, nearest first, and the peer
 * holding the socket is position 0: `hop < hops`. Written `hop <= hops` it trusted one more, and
 * whoever sent an `X-Forwarded-For` of their own chose the address every login limit saw.
 *
 * A function because Fastify answers a bare number by trusting nobody.
 */
function trustHops(hops: number): TrustProxyFunction {
  return (_address: string, hop: number) => hop < hops;
}
