import { IncomingMessage, request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, LookupFunction } from 'node:net';
import { guardedLookup, isBlockedAddress } from './outbound-address';

/** Why no answer came back. */
export type OutboundFailure = 'private_address' | 'host_unresolvable' | 'timeout' | 'tls_failed' | 'connection_failed';

export class OutboundRequestError extends Error {
  constructor(
    readonly failure: OutboundFailure,
    cause?: unknown,
  ) {
    super(failure, { cause });
  }
}

export interface OutboundRequest {
  method: string;
  headers: Record<string, string>;
  body?: string;
  /** For the whole exchange, the name looked up and the answer read included. */
  timeoutMs: number;
  /** What is kept of the answer; the rest is not read. */
  maxResponseBytes: number;
}

export interface OutboundAnswer {
  status: number;
  headers: IncomingMessage['headers'];
  body: string;
}

/**
 * One request to an address a company chose, that cannot be turned inwards.
 *
 * Checking the URL first and then asking `fetch` for it resolves the name twice, and a name server
 * the company controls can answer each time with something else: a public address to the check, the
 * cloud's metadata service to the request. Here there is one lookup, made by the connection itself,
 * and what it refuses is never connected to. Redirects are not followed, for the same reason: they
 * come back as the answer they are.
 */
export function requestPublicAddress(url: URL, sent: OutboundRequest, lookup: LookupFunction = guardedLookup as LookupFunction): Promise<OutboundAnswer> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    // An address written as such is connected to without a lookup, so it is checked here.
    if (isIP(host) && lookup === (guardedLookup as LookupFunction) && isBlockedAddress(host)) return reject(new OutboundRequestError('private_address'));

    const signal = AbortSignal.timeout(sent.timeoutMs);
    const fail = (error: unknown) => reject(new OutboundRequestError(signal.aborted ? 'timeout' : failureOf(error), error));
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(
      url,
      {
        method: sent.method,
        lookup,
        signal,
        // A connection of its own: one kept open to a name would outlive the check of its address.
        agent: false,
        headers: { ...sent.headers, ...(sent.body === undefined ? {} : { 'content-length': String(Buffer.byteLength(sent.body)) }) },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const answer = () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') });
        response.on('data', (chunk: Buffer) => {
          const kept = chunk.subarray(0, sent.maxResponseBytes - size);
          chunks.push(kept);
          size += kept.length;
          if (size >= sent.maxResponseBytes) {
            answer();
            response.destroy();
          }
        });
        response.on('end', answer);
        response.on('error', fail);
      },
    );
    request.on('error', fail);
    request.end(sent.body);
  });
}

function failureOf(error: unknown): OutboundFailure {
  const code = String((error as NodeJS.ErrnoException)?.code ?? '');
  if (code === 'EADDRNOTPUBLIC') return 'private_address';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENODATA') return 'host_unresolvable';
  if (/CERT|^ERR_TLS|^ERR_SSL|^UNABLE_TO|^EPROTO$/.test(code)) return 'tls_failed';
  return 'connection_failed';
}
