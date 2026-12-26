import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { API_KEY_EXPIRY_NOTICE_DAYS, API_KEY_LIFETIMES_DAYS, CREDENTIAL_OVERLAP_HOURS, INTEGRATION_EVENT_TYPES, PUBLIC_API_SCOPES } from '@virtex/shared/types';
import { IDEMPOTENCY_RETENTION_DAYS } from '../shared/idempotency/idempotency-retention.service';
import { WEBHOOK_RETENTION_DAYS } from './webhooks/webhook-deliveries.service';
import { MAX_WEBHOOK_ENDPOINTS } from './webhooks/webhook-endpoints.service';
import { MAX_ATTEMPTS, RETRY_DELAYS_MS } from './webhooks/webhook-schedule';
import { mintWebhookSecret, signedHeaders } from './webhooks/webhook-signature';
import { WEBHOOK_TIMEOUT_MS } from './webhooks/webhook-transport';

type ReadWebhook = (headers: Record<string, string>, rawBody: Buffer, secret: string) => { type: string };

const GUIDE = readFileSync(join(__dirname, '../../../../../../docs/api/guia-de-integracion.md'), 'utf8');
const prose = GUIDE.replace(/\s+/g, ' ');
const list = (values: readonly number[]) => `${values.slice(0, -1).join(', ')} o ${values.at(-1)}`;
/** The first cells of the table that begins with this heading. */
const rowsOf = (heading: string) =>
  GUIDE.slice(GUIDE.indexOf(`| ${heading} |`)).split('\n\n')[0].split('\n').slice(2).map((row) => /`([^`]+)`/.exec(row)?.[1]);

/** What an integrator copies has to work, and what they read has to be so (audit 2026-12-18, R-16). */
describe('the integration guide', () => {
  describe('its receiver', () => {
    const code = /```js\n([\s\S]+?)```/.exec(GUIDE)?.[1] ?? '';
    const readWebhook = new Function('require', `${code}; return readWebhook;`)(require) as ReadWebhook;
    const secret = mintWebhookSecret();
    const body = JSON.stringify({ type: 'customer.created', data: { name: 'Peña & Compañía' } });
    const sent = (at = new Date(), secrets = [secret]) => signedHeaders({ id: 'e1', body, at }, secrets);

    it('takes what the product signs, also while the secret is being replaced', () => {
      expect(readWebhook(sent(), Buffer.from(body), secret).type).toBe('customer.created');
      const next = mintWebhookSecret();
      for (const held of [secret, next]) expect(readWebhook(sent(new Date(), [next, secret]), Buffer.from(body), held).type).toBe('customer.created');
    });

    it('refuses what was altered, signed by another, or sent long ago', () => {
      expect(() => readWebhook(sent(), Buffer.from(body.replace('Peña', 'Pena')), secret)).toThrow('Firma no válida');
      expect(() => readWebhook(sent(), Buffer.from(body), mintWebhookSecret())).toThrow('Firma no válida');
      expect(() => readWebhook({ ...sent(), 'webhook-id': 'e2' }, Buffer.from(body), secret)).toThrow('Firma no válida');
      expect(() => readWebhook(sent(new Date(Date.now() - 600_000)), Buffer.from(body), secret)).toThrow('antiguo');
      expect(() => readWebhook({}, Buffer.from(body), secret)).toThrow('sin fecha válida');
    });
  });

  it('lists every permission and every event, and no other', () => {
    expect(rowsOf('Permiso')).toEqual([...PUBLIC_API_SCOPES]);
    expect(rowsOf('Evento')?.sort()).toEqual([...INTEGRATION_EVENT_TYPES].sort());
  });

  it('states the figures the product keeps', () => {
    const hours = Math.round(RETRY_DELAYS_MS.reduce((sum, one) => sum + one, 0) / 3_600_000);
    expect(hours).toBe(72);
    for (const statement of [
      `Dura ${list(API_KEY_LIFETIMES_DAYS)} días`,
      `un aviso ${API_KEY_EXPIRY_NOTICE_DAYS} días antes`,
      `funcionando ${list(CREDENTIAL_OVERLAP_HOURS)} horas`,
      `Las claves se recuerdan ${IDEMPOTENCY_RETENTION_DAYS} días`,
      `hasta ${MAX_WEBHOOK_ENDPOINTS} por empresa`,
      `${MAX_ATTEMPTS} intentos en unas ${hours} horas`,
      `guarda ${WEBHOOK_RETENTION_DAYS} días`,
      `A los ${WEBHOOK_TIMEOUT_MS / 1000} segundos`,
    ]) expect(prose).toContain(statement);
  });
});
