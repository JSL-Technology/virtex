import { createHmac } from 'node:crypto';
import { MAX_ATTEMPTS, nextDelay, RETRY_DELAYS_MS, retryAfterMs } from './webhook-schedule';
import { mintWebhookSecret, signedHeaders } from './webhook-signature';

const HOUR = 3_600_000;

/** What the receiver checks (audit 2026-12-18, R-16). */
describe('a webhook’s signature', () => {
  // The example published with Standard Webhooks' reference libraries: theirs verify what this signs.
  const secret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
  const message = { id: 'msg_p5jXN8AQM9LWM0D4loKWxJek', body: '{"test": 2432232314}', at: new Date(1_614_265_330_000) };

  it('is the one Standard Webhooks publishes for its own example', () => {
    expect(signedHeaders(message, [secret])).toEqual({
      'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek',
      'webhook-timestamp': '1614265330',
      'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
    });
  });

  it('comes twice while a secret is being replaced, and changes with the body, the moment and the identifier', () => {
    const next = mintWebhookSecret();
    const [first, second] = signedHeaders(message, [next, secret])['webhook-signature'].split(' ');
    expect(second).toBe('v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
    expect(first).not.toBe(second);
    const others = [{ ...message, body: '{"test": 2432232315}' }, { ...message, id: 'otro' }, { ...message, at: new Date(message.at.getTime() + 1000) }];
    for (const other of others) expect(signedHeaders(other, [secret])['webhook-signature']).not.toBe(second);
  });

  it('is of the bytes sent, accents included', () => {
    const body = '{"name":"Peña & Compañía"}';
    const expected = createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(Buffer.from(`x.1614265330.${body}`, 'utf8')).digest('base64');
    expect(signedHeaders({ ...message, id: 'x', body }, [secret])['webhook-signature']).toBe(`v1,${expected}`);
  });

  it('uses secrets of 256 bits, none like another', () => {
    const secrets = Array.from({ length: 20 }, mintWebhookSecret);
    expect(new Set(secrets).size).toBe(20);
    for (const minted of secrets) {
      expect(minted).toMatch(/^whsec_[A-Za-z0-9+/]{43}=$/);
      expect(Buffer.from(minted.slice(6), 'base64')).toHaveLength(32);
    }
  });
});

describe('when a message is sent again', () => {
  it('is sooner at first, ever later, and for some 72 hours in all', () => {
    expect([...RETRY_DELAYS_MS].sort((a, b) => a - b)).toEqual([...RETRY_DELAYS_MS]);
    const total = RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0);
    expect(total).toBeGreaterThan(70 * HOUR);
    expect(total).toBeLessThan(73 * HOUR);
    expect(nextDelay(MAX_ATTEMPTS)).toBeNull();
    expect(nextDelay(MAX_ATTEMPTS - 1)).not.toBeNull();
  });

  it('is spread by a tenth to each side', () => {
    expect([nextDelay(1, 0, 0), nextDelay(1, 0, 0.5), nextDelay(1, 0, 1)]).toEqual([54_000, 60_000, 66_000]);
  });

  it('waits what the server asks when it asks for longer, up to an hour', () => {
    expect(nextDelay(1, 10 * 60_000, 0.5)).toBe(10 * 60_000);
    expect(nextDelay(1, 48 * HOUR, 0.5)).toBe(HOUR);
    expect(nextDelay(5, 60_000, 0.5)).toBe(5 * HOUR);
    const now = Date.parse('2027-01-15T12:00:00Z');
    expect(retryAfterMs('120', now)).toBe(120_000);
    expect(retryAfterMs('Fri, 15 Jan 2027 12:05:00 GMT', now)).toBe(300_000);
    for (const header of [undefined, '', 'pronto', '-5', 'Fri, 15 Jan 2027 11:00:00 GMT']) expect(retryAfterMs(header, now)).toBe(0);
  });
});
