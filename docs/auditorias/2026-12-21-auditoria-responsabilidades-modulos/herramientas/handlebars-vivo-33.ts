/**
 * Auditoría #33 — el helper `t` global de Handlebars, en vivo: la aplicación completa (AppModule,
 * como la arranca main.ts, con su cola de correo), un aviso de cobro fallido ANTES y DESPUÉS de
 * imprimir una factura en el mismo proceso. El correo se guarda en el buzón de desarrollo
 * (MAIL_HOST sin definir), así que no sale nada del equipo.
 *
 * El evento `billing.payment_failed` se emite a mano, como lo emite el adaptador de Stripe al
 * recibir `invoice.payment_failed` (stripe-payment.adapter.ts): no hay Stripe en desarrollo.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { bootApplication, qaCompanySession } from '../../../../tools/verify/support/qa-company-session';

const OUT = process.env.AUDITORIA_DIR ?? join(tmpdir(), 'auditoria-33');
const OUTBOX = process.env.MAIL_OUTBOX_DIR ?? '';
let n = 0;
const key = () => ({ 'idempotency-key': `qa-33-handlebars-${Date.now()}-${n++}` });

/** Espera a que el buzón tenga `count` correos de aviso de cobro y devuelve sus archivos. */
async function billingMail(count: number, timeoutMs = 90_000): Promise<string[]> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const files = readdirSync(OUTBOX).filter((file) => file.endsWith('.json')).sort();
    const notices = files.filter((file) => {
      const message = JSON.parse(readFileSync(`${OUTBOX}/${file}`, 'utf8')) as { html?: string };
      return (message.html ?? '').includes('no se pudo completar');
    });
    if (notices.length >= count) return notices.map((file) => file.replace(/\.json$/, '.html'));
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`el correo número ${count} no llegó al buzón`);
}

/** El párrafo del cuerpo del aviso, sin etiquetas. */
function bodySentence(htmlFile: string): string {
  const text = readFileSync(`${OUTBOX}/${htmlFile}`, 'utf8').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const match = /El cobro de .*?Facturación\./.exec(text);
  return match ? match[0] : text.slice(0, 300);
}

async function main(): Promise<void> {
  if (!OUTBOX) throw new Error('MAIL_OUTBOX_DIR sin definir');
  mkdirSync(OUTBOX, { recursive: true });
  const app = await bootApplication();
  const company = await qaCompanySession(app, 'Plantillas33', 'pro', 'DO');
  if (!company.signedIn) throw new Error('owner did not sign in');
  const { call } = company;
  const post = (url: string, body?: unknown) => call('POST', url, body, key());
  const log: string[] = [];
  const step = (label: string, detail = '') => {
    const line = detail ? `${label} → ${detail}` : label;
    log.push(line);
    console.log(line);
  };
  const events = app.get(EventEmitter2);
  const paymentFailed = {
    organizationId: company.organizationId,
    amountDue: 120_000,
    currency: 'dop',
    attemptCount: 1,
    nextAttempt: null,
    gracePeriodEnd: null,
  };

  // 1. El aviso, en un proceso que aún no ha impreso ninguna factura.
  events.emit('billing.payment_failed', paymentFailed);
  const [first] = await billingMail(1);
  step('1. Aviso de cobro fallido, antes de imprimir ninguna factura', bodySentence(first));

  // 2. Una factura emitida e impresa, en el mismo proceso.
  const range = await post('/api/v1/einvoicing/regime/ranges', { documentType: 'B02', startsAt: 1, endsAt: 100, validUntil: `${new Date().getUTCFullYear() + 1}-12-31` });
  const customer = await post('/api/v1/customers', { companyName: 'QA-33 Ferretería El Tornillo', country: 'DO' });
  const created = await post('/api/v1/invoices', {
    customerId: customer.json<{ id: string }>().id,
    issueDate: company.day(0),
    dueDate: company.day(30),
    fiscalDocumentType: 'B02',
    lineItems: [{ description: 'QA-33 Servicio de instalación', quantity: 1, unitPrice: 500, taxRate: 0.18, taxTreatment: 'TAXED', isService: true }],
  });
  const view = created.json<{ id: string; status: string }>();
  const issued = view.status === 'DRAFT' ? await post(`/api/v1/invoices/${view.id}/issue`, { fiscalDocumentType: 'B02' }) : created;
  const printed = await call('GET', `/api/v1/invoices/${view.id}/print`);
  step('2. Factura emitida e impresa en el mismo proceso', `rango HTTP ${range.statusCode}, cliente HTTP ${customer.statusCode}, factura HTTP ${created.statusCode}/${issued.statusCode}, impresión HTTP ${printed.statusCode}`);

  // 3. El mismo aviso, con los mismos datos, después de la impresión.
  events.emit('billing.payment_failed', paymentFailed);
  const notices = await billingMail(2);
  const second = notices[notices.length - 1];
  step('3. El mismo aviso, después de imprimir la factura', bodySentence(second));

  copyFileSync(`${OUTBOX}/${first}`, `${OUT}/correo-aviso-antes.html`);
  copyFileSync(`${OUTBOX}/${second}`, `${OUT}/correo-aviso-despues.html`);
  writeFileSync(`${OUT}/handlebars-vivo-flow.txt`, log.join('\n') + '\n');
  await app.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
