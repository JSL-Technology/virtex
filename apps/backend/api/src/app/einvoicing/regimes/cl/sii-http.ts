import { Agent } from 'https';

/**
 * The one HTTPS agent every call to the SII goes through, for the DGII's reasons (`DGII_HTTPS_AGENT`):
 * authentication, upload and the status queries hit one host back to back, so the TLS session is
 * reused; nothing older than TLS 1.2 carries the taxpayer's token; and a bound per host keeps an
 * outbox backlog from opening a burst of connections against a service that asks for none («Se
 * debe evitar solicitar token en cada conexión», SII, recomendaciones de seguridad).
 *
 * Certificate verification stays Node's default (system trust store); it is never disabled.
 */
export const SII_HTTPS_AGENT = new Agent({
  keepAlive: true,
  keepAliveMsecs: 15_000,
  maxSockets: 8,
  maxFreeSockets: 2,
  minVersion: 'TLSv1.2',
});
