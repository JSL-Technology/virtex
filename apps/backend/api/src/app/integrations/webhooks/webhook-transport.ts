import { Injectable } from '@nestjs/common';
import { OutboundAnswer, requestPublicAddress } from '../../common/net/public-request';

export const WEBHOOK_TIMEOUT_MS = 10_000;
/** What is kept of an answer: enough to see what the server complained of. */
export const MAX_KEPT_RESPONSE_BYTES = 1024;

/** How a message leaves. Apart, so that a test can stand a server on this machine in its place. */
@Injectable()
export class WebhookTransport {
  post(url: string, headers: Record<string, string>, body: string): Promise<OutboundAnswer> {
    return requestPublicAddress(new URL(url), { method: 'POST', headers, body, timeoutMs: WEBHOOK_TIMEOUT_MS, maxResponseBytes: MAX_KEPT_RESPONSE_BYTES });
  }
}
