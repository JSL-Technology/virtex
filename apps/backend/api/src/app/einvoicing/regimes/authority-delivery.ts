import type { AxiosError } from 'axios';
import { ServiceUnavailableError } from '../../i18n/localized.exception';
import { ExternalEffectDisabledError } from '../../config/external-effects';
import { FiscalDelivery } from '../entities/fiscal-submission-attempt.entity';

/**
 * A failed exchange with a tax authority, with what is known of its delivery and the HTTP status.
 * Still a `ServiceUnavailableError` (the outbox retries it, the API answers 503): the delivery is
 * what the adapter reads to decide between «owed, send again» and «may be filed, reconcile first».
 *
 * Each regime that speaks to its authority directly (the DGII, the SII) throws its own subclass, so
 * a regime's code can tell its own failures from anything else it catches.
 */
export class AuthorityTransportError extends ServiceUnavailableError {
  constructor(
    messageKey: string,
    readonly delivery: FiscalDelivery,
    readonly httpStatus: number | null,
    readonly detail: string,
  ) {
    super(messageKey);
  }
}

/**
 * Whether a failed request may have reached the authority (audit 2026-12-13, H-02).
 *
 * The whole question of whether a retry may send a document again rests on this, so it errs one way
 * only: a failure is `NOT_DELIVERED` when the request certainly never reached the service that files
 * documents, and `UNKNOWN` in every other case. Telling a delivered document «not delivered» resends
 * it; telling an undelivered one «unknown» costs a lookup or a person's look. Only the first files
 * two documents for one sale.
 *
 * Certainly not delivered:
 * - nothing left this process (the external-effects switch);
 * - no connection was ever made: the name did not resolve, the host refused or was unreachable, the
 *   TLS handshake failed, a proxy refused the tunnel;
 * - the authority answered that it did not process it: 401 (token), 403, 408 (it did not receive
 *   the whole request), 411/413/415 (the request was refused as a request), 429 (its own load
 *   limit).
 *
 * Unknown: a timeout (axios cannot tell a connect timeout from a response timeout once the socket is
 * open), a reset or broken connection, a 5xx — a gateway's 502/503/504 included: the gateway may
 * have handed the request on before it gave up — and anything not listed.
 *
 * The same reading for every authority: it is about HTTP and sockets, not about any one service.
 */
export function deliveryOf(error: unknown): FiscalDelivery {
  if (error instanceof ExternalEffectDisabledError)
    return FiscalDelivery.NOT_DELIVERED;
  if (error instanceof AuthorityTransportError) return error.delivery;
  const ax = error as AxiosError;
  const status = ax?.response?.status;
  if (typeof status === 'number') {
    if ([401, 403, 408, 411, 413, 415, 429].includes(status))
      return FiscalDelivery.NOT_DELIVERED;
    if (status >= 200 && status < 500) return FiscalDelivery.DELIVERED;
    return FiscalDelivery.UNKNOWN;
  }
  const code = String(
    ax?.code ?? (error as { cause?: { code?: string } })?.cause?.code ?? '',
  );
  if (
    NEVER_CONNECTED.has(code) ||
    /^(?:CERT_|ERR_TLS_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|ERR_SSL_)/.test(
      code,
    )
  ) {
    return FiscalDelivery.NOT_DELIVERED;
  }
  // A proxy that refused the CONNECT never opened the tunnel.
  if (
    /tunnel|proxy.*refused|ERR_PROXY/i.test(
      `${code} ${(error as Error)?.message ?? ''}`,
    )
  )
    return FiscalDelivery.NOT_DELIVERED;
  return FiscalDelivery.UNKNOWN;
}

const NEVER_CONNECTED = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ENETDOWN',
  'EHOSTDOWN',
  'EPROTO',
]);

/**
 * A failure, as the evidence of an attempt: what kind, its delivery, the HTTP status and the
 * authority's words — never a credential: no request, header or token is read here, and the detail
 * is cut at 300 characters.
 */
export function failureEvidence(error: unknown): Record<string, unknown> {
  if (error instanceof AuthorityTransportError) {
    return {
      kind: error.messageKey,
      delivery: error.delivery,
      httpStatus: error.httpStatus,
      detail: error.detail.slice(0, 300),
    };
  }
  const known = error as {
    messageKey?: string;
    message?: string;
    code?: string;
  };
  return {
    kind: known?.messageKey ?? known?.code ?? 'error',
    detail: String(known?.message ?? error).slice(0, 300),
  };
}
