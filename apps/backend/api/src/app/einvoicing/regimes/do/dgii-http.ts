import { Agent } from 'https';

/**
 * The one HTTPS agent every call to the DGII goes through.
 *
 * - `keepAlive`: authentication, reception and status polling hit the same two hosts back to back;
 *   reusing the TLS session spares a handshake per request, which is most of the latency of a poll.
 * - `minVersion: 'TLSv1.2'`: the DGII serves TLS 1.2 and 1.3, and nothing older is acceptable for a
 *   channel that carries the taxpayer's bearer token.
 * - `maxSockets`: a bound per host, so an outbox backlog cannot open hundreds of connections at once
 *   against a service whose own guidance asks for no bursts (*Estándares de Comportamiento
 *   Esperado en la Integración*).
 *
 * Certificate verification stays Node's default (system trust store); it is never disabled.
 */
export const DGII_HTTPS_AGENT = new Agent({
  keepAlive: true,
  keepAliveMsecs: 15_000,
  maxSockets: 16,
  maxFreeSockets: 4,
  minVersion: 'TLSv1.2',
});
