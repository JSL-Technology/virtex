import type { Options } from 'pino-http';

const CENSOR = '[REDACTED]';

/**
 * Query parameters whose value is a credential, on whatever route they appear.
 *
 * The access log writes each request's `url`, query string included, and its parsed `query`. Two
 * kinds of request carry a credential there:
 *
 *  - a link to a stored file (`/storage/objects?key=…&expires=…&signature=…`): the signature makes
 *    it a bearer credential for that file for hours, so anyone able to read the log could open a
 *    person's photo, a supplier's bill or a piece of audit evidence;
 *  - an identity provider's redirect (`/auth/…/callback?code=…&state=…`): the authorization code
 *    and the state of a sign-in in progress, which the OAuth 2.0 Security BCP keeps out of logs.
 *
 * A name is censored on every route: one that is a credential somewhere costs, elsewhere, at most a
 * detail while debugging. Names compare decoded and case-insensitively, so `Signature` or
 * `sig%6Eature` is censored too.
 */
export const SECRET_QUERY_PARAMETERS: ReadonlySet<string> = new Set([
  'signature',
  'code',
  'state',
  'token',
  'access_token',
  'id_token',
  'refresh_token',
  'client_secret',
  'password',
]);

/**
 * How the access log is kept free of credentials and personal data (OWASP Logging Cheat Sheet,
 * CWE-532). A new object on every call: pino-http replaces the serializers it is given with wrapped
 * ones, so a shared object would be wrapped twice by a second logger.
 *
 * Headers and body fields are censored by path. `pino-http`'s default request serializer writes the
 * ENTIRE header object, so the list has to name every header that can carry a credential — not only
 * the obvious two. The `x-*` entries are why: re-authentication used to accept the raw account
 * password in `x-reauth-password`, which the list did not cover, so an administrator's password was
 * written to the access log on every sensitive action. That mechanism is gone, but the headers stay
 * listed: a redaction rule that is only correct for today's code is not a redaction rule. Response
 * headers matter too — `set-cookie` carries the session on every sign-in.
 *
 * A path cannot censor part of a string, so the query string is censored by the request serializer
 * (`withoutQuerySecrets`), in the URL and in the parsed query alike.
 */
export function accessLogRedaction(): Pick<Options, 'redact' | 'serializers'> {
  return {
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-xsrf-token"]',
        'req.headers["x-reauth-password"]',
        'req.headers["x-otp-code"]',
        'req.headers["x-api-key"]',
        'req.headers["stripe-signature"]',
        'res.headers["set-cookie"]',
        'req.body.password',
        'req.body.newPassword',
        'req.body.currentPassword',
        'req.body.confirmPassword',
        'req.body.token',
        'req.body.code',
        'req.body.otpCode',
        'req.body.recaptchaToken',
        'req.body.emailVerificationCode',
        'req.body.phoneVerificationCode',
        'req.body.clientSecret',
        'req.body.email',
        'req.body.phone',
        'req.body.taxId',
      ],
      censor: CENSOR,
    },
    serializers: { req: withoutQuerySecrets },
  };
}

/** A request as the standard serializer gives it. Its `query` is the live object handlers read. */
interface SerializedRequest {
  url?: unknown;
  query?: unknown;
}

/**
 * The serialized request with the value of every secret query parameter censored, in its `url` and
 * in its `query`. Returns a copy when anything was censored and never changes what it was given:
 * `query` is the very object the handler reads, possibly after this line is written.
 */
export function withoutQuerySecrets<T extends SerializedRequest>(req: T): T {
  const url = typeof req.url === 'string' ? censorUrl(req.url) : req.url;
  const query = censorQuery(req.query);
  if (url === req.url && query === req.query) return req;
  return Object.assign(Object.create(Object.getPrototypeOf(req)), req, { url, query });
}

function censorUrl(url: string): string {
  const at = url.indexOf('?');
  if (at < 0) return url;
  const fragmentAt = url.indexOf('#', at);
  const end = fragmentAt < 0 ? url.length : fragmentAt;

  let censored = false;
  const pairs = url
    .slice(at + 1, end)
    .split('&')
    .map((pair) => {
      const equals = pair.indexOf('=');
      const name = equals < 0 ? pair : pair.slice(0, equals);
      if (!isSecretName(name)) return pair;
      censored = true;
      return `${name}=${CENSOR}`;
    });
  return censored ? `${url.slice(0, at + 1)}${pairs.join('&')}${url.slice(end)}` : url;
}

function censorQuery(query: unknown): unknown {
  if (query === null || typeof query !== 'object' || Array.isArray(query)) return query;
  const secret = Object.keys(query).filter(isSecretName);
  if (secret.length === 0) return query;
  return { ...(query as Record<string, unknown>), ...Object.fromEntries(secret.map((name) => [name, CENSOR])) };
}

function isSecretName(raw: string): boolean {
  let name = raw.replace(/\+/g, ' ');
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not valid percent-encoding: compared as written.
  }
  return SECRET_QUERY_PARAMETERS.has(name.trim().toLowerCase());
}
