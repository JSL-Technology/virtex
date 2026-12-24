/**
 * The other side of a webhook, as an integrator writes it: a server that verifies the signature with
 * its own code, from what the contract says and nothing of ours, and keeps what it was sent.
 *
 * It listens on this machine, where the product refuses to send anything. `transport` takes the
 * product's to it through the same client, with a name server that answers with this machine: the
 * bytes really travel, and only the address check is left out, which has tests of its own.
 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer, Server } from 'node:http';
import { AddressInfo, LookupFunction } from 'node:net';
import { OutboundAnswer, requestPublicAddress } from '../../../apps/backend/api/src/app/common/net/public-request';

export interface ReceivedMessage {
  id: string;
  type: string;
  apiVersion: string;
  timestamp: string;
  organizationId: string;
  data: Record<string, unknown>;
}

const here: LookupFunction = (_host, options, callback) =>
  (options as { all?: boolean }).all ? (callback as (e: null, list: object[]) => void)(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4);

export class WebhookReceiver {
  /** Its own address: whatever other companies of the same database still have to send is not for it. */
  readonly path = `/avisos/${randomUUID()}`;
  readonly received: ReceivedMessage[] = [];
  /** Requests whose signature, moment or identifier did not hold. */
  readonly refused: string[] = [];
  /** What it answers to a good one. */
  answerWith = 200;
  secrets: string[] = [];
  private readonly server: Server;

  constructor() {
    this.server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk) => chunks.push(chunk));
      request.on('end', () => {
        if (new URL(request.url ?? '/', 'http://receptor.test').pathname !== this.path) {
          response.writeHead(404).end();
          return;
        }
        const body = Buffer.concat(chunks);
        const problem = this.problemWith(request.headers as Record<string, string>, body);
        if (problem) {
          this.refused.push(problem);
          response.writeHead(401).end(problem);
          return;
        }
        if (this.answerWith === 200) this.received.push(JSON.parse(body.toString('utf8')));
        response.writeHead(this.answerWith).end();
      });
    });
  }

  readonly transport = {
    post: (url: string, headers: Record<string, string>, body: string): Promise<OutboundAnswer> => {
      const { pathname, search } = new URL(url);
      const address = new URL(`http://receptor.test:${(this.server.address() as AddressInfo).port}${pathname}${search}`);
      return requestPublicAddress(address, { method: 'POST', headers, body, timeoutMs: 5_000, maxResponseBytes: 1024 }, here);
    },
  };

  listen(): Promise<void> {
    return new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
  }

  close(): Promise<void> {
    this.server.closeAllConnections();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }

  of(type: string): ReceivedMessage[] {
    return this.received.filter((message) => message.type === type);
  }

  private problemWith(headers: Record<string, string>, body: Buffer): string | null {
    const { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signatures } = headers;
    if (!id || !timestamp || !signatures) return 'missing headers';
    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return 'too old';
    const signed = Buffer.concat([Buffer.from(`${id}.${timestamp}.`), body]);
    const good = this.secrets.some((secret) => {
      const expected = createHmac('sha256', Buffer.from(secret.replace('whsec_', ''), 'base64')).update(signed).digest();
      return signatures.split(' ').some((signature) => {
        const given = Buffer.from(signature.replace('v1,', ''), 'base64');
        return given.length === expected.length && timingSafeEqual(given, expected);
      });
    });
    return good ? null : 'bad signature';
  }
}
