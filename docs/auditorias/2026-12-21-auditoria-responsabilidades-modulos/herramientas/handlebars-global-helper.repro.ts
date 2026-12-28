/**
 * Reproducción (auditoría #33, hallazgo de acoplamiento mail ↔ invoices).
 *
 * El correo registra su ayudante `t` en la instancia GLOBAL de Handlebars (HandlebarsAdapter).
 * La factura impresa registra OTRO `t` en esa misma instancia global la primera vez que compila
 * su plantilla (InvoiceRendererService.compiledTemplate). El último que se registra gana para los dos.
 *
 * Se usa el código real de ambos módulos, con el catálogo real de mensajes, y el mismo camino que
 * recorre el procesador de correo (HandlebarsAdapter.compile).
 */
jest.mock('puppeteer', () => ({}));
import { join } from 'node:path';
import { HandlebarsAdapter } from '@nestjs-modules/mailer/adapters/handlebars.adapter';
import { I18nService } from '../i18n/i18n.service';
import { mailTemplateHelpers } from '../mail/mail-template.helpers';
import { registerMailPartials } from '../mail/mail-brand';
import { InvoiceRendererService } from '../invoices/services/invoice-renderer.service';
import type { StorageService } from '../storage/storage.service';

const TEMPLATES_DIR = join(__dirname, '..', 'mail', 'templates');

function renderBillingNotice(adapter: HandlebarsAdapter): string {
  const mail = {
    data: {
      template: 'billing-notice',
      context: {
        appName: 'VIRTEX',
        currentYear: 2026,
        appUrl: 'https://app.example.test',
        logoUrl: 'https://app.example.test/icons/icon-192x192.png',
        language: 'es',
        name: 'QA-Ana',
        titleKey: 'saas.payment_failed.title',
        bodyKey: 'saas.payment_failed.body',
        params: { amount: 'DOP 1,200.00', currency: 'DOP' },
        billingUrl: 'https://app.example.test/es/settings/billing',
      },
    } as Record<string, any>,
  };
  let error: unknown;
  adapter.compile(mail as never, (e?: unknown) => { error = e; }, { template: { dir: TEMPLATES_DIR, options: { strict: true } } } as never);
  if (error) throw error;
  const html = String(mail.data.html);
  // El párrafo del cuerpo, sin etiquetas.
  const body = html.match(/<p class="ink2"[^>]*>([\s\S]*?)<\/p>/);
  return (body ? body[1] : html).replace(/\s+/g, ' ').trim();
}

describe('REPRO #33: el ayudante `t` de Handlebars es estado global compartido por mail e invoices', () => {
  it('el correo de cobro fallido pierde sus parámetros después de imprimir una factura', () => {
    const i18n = new I18nService();
    registerMailPartials(TEMPLATES_DIR);
    // Lo que hace MailModule al arrancar.
    const adapter = new HandlebarsAdapter(mailTemplateHelpers(i18n));

    const before = renderBillingNotice(adapter);

    // Lo que hace la primera impresión de una factura en el mismo proceso.
    const renderer = new InvoiceRendererService(i18n, {} as StorageService);
    (renderer as unknown as { compiledTemplate(): unknown }).compiledTemplate();

    const after = renderBillingNotice(adapter);

    // eslint-disable-next-line no-console
    console.log(`ANTES de imprimir una factura:\n  ${before}\nDESPUÉS de imprimir una factura:\n  ${after}`);
    expect(before).toContain('DOP 1,200.00');
    expect(after).not.toContain('DOP 1,200.00');
  });
});
