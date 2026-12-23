import { createHmac, randomBytes } from 'node:crypto';

const PREFIX = 'whsec_';

export function mintWebhookSecret(): string {
  return PREFIX + randomBytes(32).toString('base64');
}

/**
 * The headers that let the receiver know a message is ours, whole and recent, as Standard Webhooks
 * defines them: its libraries, in every common language, verify them as they are.
 *
 * The signature covers the message's identifier and the moment it was sent, so that neither an old
 * message sent again nor one passed off as another is taken. While a secret is being replaced there
 * is one signature with each, and the receiver takes either.
 */
export function signedHeaders(message: { id: string; body: string; at: Date }, secrets: readonly string[]): Record<string, string> {
  const timestamp = String(Math.floor(message.at.getTime() / 1000));
  const signatures = secrets.map((secret) => {
    const key = Buffer.from(secret.slice(PREFIX.length), 'base64');
    return `v1,${createHmac('sha256', key).update(`${message.id}.${timestamp}.${message.body}`, 'utf8').digest('base64')}`;
  });
  return { 'webhook-id': message.id, 'webhook-timestamp': timestamp, 'webhook-signature': signatures.join(' ') };
}
