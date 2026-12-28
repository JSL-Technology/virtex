import { FiscalSubmission } from '../../einvoicing/entities/fiscal-submission.entity';
// The HTML path never launches Chromium, and puppeteer ships as ESM that Jest cannot require.
jest.mock('puppeteer', () => ({ launch: jest.fn() }));

import * as fs from 'fs';
import * as handlebars from 'handlebars';
import * as path from 'path';
import { Readable } from 'stream';
import { FiscalSubmissionStatus } from '@virtex/shared/types';
import { I18nService } from '../../i18n/i18n.service';
import { StorageService } from '../../storage/storage.service';
import { Invoice } from '../entities/invoice.entity';
import {
  INVOICE_DOCUMENT_TEMPLATE,
  InvoiceRenderContext,
  InvoiceRendererService,
  documentTemplateCandidates,
  resolveDocumentTemplate,
} from './invoice-renderer.service';

/**
 * The printed invoice is the document the customer receives — as a PDF download, as the print
 * view and as the e-mail attachment. It once rendered the e-mail body instead, with
 * `{{number}}` and `{{total}}` unresolved, because the bundle copied the e-mail's `invoice.hbs`
 * over the printed one. These tests pin the template it reads and what the output must contain.
 */
/** A store with nothing in it: every test that is not about the logo. */
const noStorage = {
  getStream: jest.fn().mockRejectedValue(new Error('no object')),
} as unknown as StorageService;

/** A store holding `bytes` under every key. */
function storageWith(bytes: Buffer): StorageService {
  return {
    getStream: jest.fn().mockImplementation(async () => ({ stream: Readable.from([bytes]), fileSize: bytes.length, mimeType: 'application/octet-stream' })),
  } as unknown as StorageService;
}

describe('InvoiceRendererService', () => {
  const organization = {
    id: 'org-1',
    legalName: 'Ferretería Demo SRL',
    taxId: '131234569',
    country: 'DO',
    address: 'Av. 27 de Febrero #345',
    city: 'Santo Domingo',
  } as unknown as InvoiceRenderContext['organization'];

  const invoice = {
    id: 'inv-1',
    invoiceNumber: 'FAC-00000001',
    fiscalNumber: 'E310000000001',
    fiscalDocumentType: 'E31',
    currencyCode: 'DOP',
    issueDate: '2026-10-10',
    dueDate: '2026-11-09',
    subtotal: 6000,
    discountTotal: 0,
    taxedTotal: 6000,
    exemptTotal: 0,
    tax: 1080,
    serviceCharge: 0,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    total: 7080,
    netReceivable: 7080,
    customerName: 'Constructora Los Pinos SRL',
    customerTaxId: '101123451',
    customerAddress: 'Calle El Sol #12',
    customer: {
      companyName: 'Constructora Los Pinos SRL',
      taxId: '101123451',
      country: 'DO',
      address: 'Calle El Sol #12',
    },
    lineItems: [
      { sortOrder: 0, description: 'Cemento Gris Portland 42.5 kg', quantity: 10, price: 450, taxAmount: 810, total: 5310 },
      { sortOrder: 1, description: 'Servicio de entrega a domicilio', quantity: 1, price: 1500, taxAmount: 270, total: 1770 },
    ],
  } as unknown as Invoice;

  it('resolves the printed-document template, never the e-mail template', () => {
    const resolved = resolveDocumentTemplate(INVOICE_DOCUMENT_TEMPLATE);
    expect(fs.existsSync(resolved)).toBe(true);
    expect(path.basename(resolved)).toBe('invoice-document.hbs');
    expect(resolved).not.toContain(`${path.sep}mail${path.sep}`);
    for (const candidate of documentTemplateCandidates(INVOICE_DOCUMENT_TEMPLATE)) {
      expect(candidate).not.toContain(`${path.sep}mail${path.sep}`);
    }
  });

  it('renders the invoice itself: issuer, buyer, fiscal number, lines and total', async () => {
    const renderer = new InvoiceRendererService(new I18nService(), noStorage);
    const html = await renderer.renderHtml({ invoice, organization, language: 'es', locale: 'es-DO' });

    expect(html).toContain('Ferretería Demo SRL');
    expect(html).toContain('Constructora Los Pinos SRL');
    expect(html).toContain('101123451');
    expect(html).toContain('131234569');
    expect(html).toContain('E310000000001');
    expect(html).toContain('Cemento Gris Portland 42.5 kg');
    expect(html).toContain('7,080.00');
    // Nothing left unresolved: the e-mail template's `{{number}}` was the symptom.
    expect(html).not.toMatch(/\{\{[^}]*\}\}/);
  });

  /*
   * Audit 2026-12-21, H-01. The e-mail templates keep their helpers on the global Handlebars
   * instance (the mailer's adapter registers them there at start-up). The renderer registered its
   * own `t` there at the first print, and every billing notice sent afterwards read «El cobro de
   * {{amount}} no se pudo completar» until the process restarted.
   */
  it('leaves the global Handlebars helpers of the e-mail templates untouched (H-01)', async () => {
    const mailT = () => 'mail t';
    handlebars.registerHelper('t', mailT);
    try {
      const renderer = new InvoiceRendererService(new I18nService(), noStorage);
      const html = await renderer.renderHtml({ invoice, organization, language: 'es', locale: 'es-DO' });

      // The e-mail's helper is still the one the global instance calls…
      expect(handlebars.helpers['t']).toBe(mailT);
      expect(handlebars.compile('{{t "invoices.any"}}')({})).toBe('mail t');
      // …and the printed document still translated with its own.
      expect(html).toContain('E310000000001');
      expect(html).not.toContain('mail t');
      expect(html).not.toMatch(/\{\{[^}]*\}\}/);
    } finally {
      handlebars.unregisterHelper('t');
    }
  });

  it('aligns the head of a column with its figures', () => {
    // `table.lines th` is more specific than `.num`: the heads stayed to the left of figures on the right.
    const template = fs.readFileSync(resolveDocumentTemplate(INVOICE_DOCUMENT_TEMPLATE), 'utf8');
    const alignmentOf = (selector: string) =>
      [...template.matchAll(/^ *([^{}\n]+) \{([^}]*)\}/gm)].find(([, selectors]) => selectors.split(',').some((one) => one.trim() === selector))?.[2];
    expect(alignmentOf('table.lines th.num')).toContain('text-align: right');
    expect(alignmentOf('table.lines th.center')).toContain('text-align: center');
  });

  it('leaves the QR at least 22 mm of code and 3 mm clear on every side (Informe Técnico e-CF §18.2.3)', () => {
    const template = fs.readFileSync(resolveDocumentTemplate(INVOICE_DOCUMENT_TEMPLATE), 'utf8');
    const rules = /\.verification img \{([^}]*)\}/.exec(template)?.[1] ?? '';
    const mm = (property: string) => Number(new RegExp(`(?:^|[ ;])${property}: ([\\d.]+)mm`).exec(rules)?.[1]);
    expect(rules).toContain('box-sizing: content-box');
    expect(mm('width')).toBeGreaterThanOrEqual(22);
    expect(mm('height')).toBe(mm('width'));
    expect(mm('padding')).toBeGreaterThanOrEqual(3);
  });

  describe('audit 2026-12-13: what the printed representation must state', () => {
    it('A-01: a credit note prints the e-NCF it modifies, that document’s date and the reason', async () => {
      const renderer = new InvoiceRendererService(new I18nService(), noStorage);
      const note = { ...invoice, type: 'CREDIT_NOTE', fiscalNumber: 'E340000000003', fiscalDocumentType: 'E34' } as unknown as Invoice;
      const html = await renderer.renderHtml({
        invoice: note,
        organization,
        language: 'es',
        locale: 'es-DO',
        modifies: {
          fiscalNumber: 'E310000000001',
          documentNumber: 'FAC-00000001',
          issueDate: '2026-10-10',
          reason: 'GOODS_RETURN',
          reasonText: 'Devolución de 2 sacos dañados',
          reasonCode: '3',
        },
      });
      expect(html).toContain('Documento modificado');
      expect(html).toContain('E310000000001');
      expect(html).toContain('10/10/2026');
      expect(html).toMatch(/Motivo:\s*3 — /);
      expect(html).toContain('Devolución de 2 sacos dañados');
      expect(html).not.toMatch(/\{\{[^}]*\}\}/);
    });

    it('A-01: an invoice prints no reference block', async () => {
      const renderer = new InvoiceRendererService(new I18nService(), noStorage);
      const html = await renderer.renderHtml({ invoice, organization, language: 'es', locale: 'es-DO' });
      expect(html).not.toContain('Documento modificado');
    });

    it('A-02: the excise the total contains is printed, and detailed by the DGII code', async () => {
      const renderer = new InvoiceRendererService(new I18nService(), noStorage);
      const withExcise = {
        ...invoice,
        excise: 150,
        total: 7230,
        lineItems: [
          {
            ...invoice.lineItems[0],
            exciseDetails: { attributes: {}, excises: [{ code: '004', printedRate: 10, amount: 100, inConsumptionTaxBase: false }] },
          },
          {
            ...invoice.lineItems[1],
            exciseDetails: { attributes: {}, excises: [{ code: '004', printedRate: 10, amount: 50, inConsumptionTaxBase: false }] },
          },
        ],
      } as unknown as Invoice;
      const html = await renderer.renderHtml({ invoice: withExcise, organization, language: 'es', locale: 'es-DO' });
      expect(html).toContain('Impuestos selectivos');
      expect(html).toContain('ISC — servicios de telecomunicaciones');
      expect(html).toContain('10%');
      expect(html).toContain('150.00');
      expect(html).toContain('7,230.00');
    });

    it('A-02: a document without excise prints no excise row', async () => {
      const renderer = new InvoiceRendererService(new I18nService(), noStorage);
      const html = await renderer.renderHtml({ invoice, organization, language: 'es', locale: 'es-DO' });
      expect(html).not.toContain('Impuestos selectivos');
    });
  });

  it('prints the province by name, not by the code the address stores (QA D01)', async () => {
    const renderer = new InvoiceRendererService(new I18nService(), noStorage);
    const html = await renderer.renderHtml({
      invoice,
      organization: { ...organization, city: 'Santo Domingo Este', state: '32' } as InvoiceRenderContext['organization'],
      language: 'es',
      locale: 'es-DO',
    });
    expect(html).toContain('Santo Domingo Este, Santo Domingo');
    expect(html).not.toContain(', 32');
  });

  it('presents an e-CF as electronic, with its DGII verification', async () => {
    const renderer = new InvoiceRendererService(new I18nService(), noStorage);
    const html = await renderer.renderHtml({ invoice, organization, language: 'es', locale: 'es-DO' });
    expect(html).toContain('Factura de Crédito Fiscal Electrónica');
    expect(html).toContain('comprobante fiscal electrónico');
    expect(html).toContain('Verificación DGII');
    expect(html).toContain('autoridad fiscal (DGII)');
  });

  describe('an e-CF issued while the DGII could not be reached (Decreto 587-24, art. 40.1)', () => {
    const LEGEND =
      'e-CF emitido en modalidad de Contingencia, el cual podrá ser consultado para su validez fiscal, a partir de las setenta y dos (72) horas.';
    const render = (submission: Partial<FiscalSubmission> | null, language: 'es' | 'en' = 'es') =>
      new InvoiceRendererService(new I18nService(), noStorage).renderHtml({
        invoice,
        organization,
        submission: submission as FiscalSubmission,
        language,
        locale: 'es-DO',
      });

    it('carries the legend while the DGII has not received it, in the words of the decree', async () => {
      const since = new Date('2026-12-09T14:00:00Z');
      expect(await render({ status: FiscalSubmissionStatus.CONTINGENCY, contingencySince: since })).toContain(LEGEND);
      // Surfaced as an error after a day, still not received.
      expect(await render({ status: FiscalSubmissionStatus.ERROR, contingencySince: since })).toContain(LEGEND);
      // A legal text: verbatim, whatever the reader's language.
      expect(await render({ status: FiscalSubmissionStatus.CONTINGENCY, contingencySince: since }, 'en')).toContain(LEGEND);
    });

    it('drops it once the DGII has the document, and never prints it on one that was not in contingency', async () => {
      const since = new Date('2026-12-09T14:00:00Z');
      expect(await render({ status: FiscalSubmissionStatus.ACCEPTED, contingencySince: since })).not.toContain(LEGEND);
      expect(await render({ status: FiscalSubmissionStatus.PENDING, contingencySince: null })).not.toContain(LEGEND);
      expect(await render(null)).not.toContain(LEGEND);
    });

    it('never prints it on a serie B, which is not transmitted', async () => {
      const html = await new InvoiceRendererService(new I18nService(), noStorage).renderHtml({
        invoice: { ...invoice, fiscalNumber: 'B0100000001', fiscalDocumentType: 'B01' } as Invoice,
        organization,
        submission: { status: FiscalSubmissionStatus.CONTINGENCY, contingencySince: new Date() } as FiscalSubmission,
        language: 'es',
        locale: 'es-DO',
      });
      expect(html).not.toContain(LEGEND);
    });
  });

  // The same rule in another market: electronic from Colombia's catalogue, verified by the DIAN.
  it("presents another market's electronic document with its own authority", async () => {
    const renderer = new InvoiceRendererService(new I18nService(), noStorage);
    const colombian = {
      ...invoice,
      fiscalNumber: 'SETP990000001',
      fiscalDocumentType: '01',
    } as unknown as Invoice;
    const html = await renderer.renderHtml({
      invoice: colombian,
      organization: { ...organization, country: 'CO' } as never,
      language: 'es',
      locale: 'es-CO',
    });
    expect(html).toContain('ELECTRÓNICA');
    expect(html).toContain('Verificación DIAN');
    expect(html).not.toContain('DGII');
  });

  // A market that assigns no fiscal number (the United States): an issued invoice is not a draft.
  it('does not call an issued document of a market without fiscal numbers a draft', async () => {
    const renderer = new InvoiceRendererService(new I18nService(), noStorage);
    const american = { ...invoice, fiscalNumber: null, fiscalDocumentType: null, issuedAt: new Date() } as unknown as Invoice;
    const html = await renderer.renderHtml({
      invoice: american,
      organization: { ...organization, country: 'US' } as never,
      language: 'es',
      locale: 'en-US',
    });
    expect(html).not.toContain('borrador interno');
    expect(html).not.toContain('ELECTRÓNICA');
  });

  describe('the printed e-CF names its type in words, as the DGII prescribes (QA-21)', () => {
    // Informe Técnico e-CF §18.2.1: «se debe colocar en palabras la denominación del tipo de e-CF».
    const renderer = new InvoiceRendererService(new I18nService(), noStorage);
    const titleOf = (html: string) => /<div class="doc-title">([^<]*)<\/div>/.exec(html)?.[1].trim();

    it.each([
      ['E31', 'INVOICE', 'Factura de Crédito Fiscal Electrónica'],
      ['E32', 'INVOICE', 'Factura de Consumo Electrónica'],
      ['E33', 'DEBIT_NOTE', 'Nota de Débito Electrónica'],
      ['E34', 'CREDIT_NOTE', 'Nota de Crédito Electrónica'],
      ['E44', 'INVOICE', 'Comprobante Electrónico para Regímenes Especiales'],
      ['E45', 'INVOICE', 'Comprobante Electrónico Gubernamental'],
      ['E46', 'INVOICE', 'Comprobante Electrónico para Exportaciones'],
      ['B01', 'INVOICE', 'Factura de Crédito Fiscal'],
    ])('%s is titled «%s»', async (type, kind, name) => {
      const document = { ...invoice, type: kind, fiscalDocumentType: type, fiscalNumber: `${type}${type.startsWith('E') ? '0000000001' : '00000001'}` } as unknown as Invoice;
      const html = await renderer.renderHtml({ invoice: document, organization, language: 'es', locale: 'es-DO' });
      expect(titleOf(html)).toBe(name);
    });

    it('keeps the legal name for a reader in another language, as it keeps the RNC', async () => {
      const html = await renderer.renderHtml({ invoice, organization, language: 'en', locale: 'en-US' });
      expect(titleOf(html)).toBe('Factura de Crédito Fiscal Electrónica');
    });

    it('prints the generic name, translated, where the market prescribes no denomination', async () => {
      const html = await renderer.renderHtml({
        invoice: { ...invoice, fiscalNumber: null, fiscalDocumentType: null } as unknown as Invoice,
        organization: { ...organization, country: 'US' } as never,
        language: 'en',
        locale: 'en-US',
      });
      // No fiscal box on such a document: the title heads the page itself.
      expect(/<title>([^<]*)<\/title>/.exec(html)?.[1].trim()).toBe('INVOICE FAC-00000001');
    });
  });

  // A traditional NCF is numbered and printed; nothing is signed or sent. It printed as
  // «FACTURA ELECTRÓNICA» with an empty «Verificación DGII» box and the e-CF legend.
  it('presents a traditional NCF (serie B) as what it is', async () => {
    const renderer = new InvoiceRendererService(new I18nService(), noStorage);
    const traditional = { ...invoice, fiscalNumber: 'B0100000001', fiscalDocumentType: 'B01' } as unknown as Invoice;
    const html = await renderer.renderHtml({ invoice: traditional, organization, language: 'es', locale: 'es-DO' });
    expect(html).toContain('B0100000001');
    expect(html).not.toContain('ELECTRÓNICA');
    expect(html).not.toContain('comprobante fiscal electrónico');
    expect(html).not.toContain('class="verification"');
    expect(html).toContain('rango autorizado por la autoridad fiscal (DGII)');
  });

  it('states the e-mail total and due date in the language and format of the document (QA M4)', () => {
    const renderer = new InvoiceRendererService({} as never, noStorage);
    // A Dominican customer with no stated language: Spanish, Dominican figures — not «DOP 7080.00»
    // and «2026-11-09» in the sender's English.
    const dominican = renderer.emailSummary({ invoice, organization });
    expect(dominican.language).toBe('es');
    expect(dominican.total.replace(/\s/g, ' ')).toBe('DOP 7,080.00');
    expect(dominican.dueDate).toBe('9 de noviembre de 2026');

    // A customer who asked for English reads English words, still in the issuer's figures.
    const english = renderer.emailSummary({
      invoice: { ...invoice, customer: { ...invoice.customer, preferredLanguage: 'en' } } as Invoice,
      organization,
    });
    expect(english.language).toBe('en');
    expect(english.dueDate).toMatch(/November 9, 2026|9 November 2026/);
  });

  it('writes the figures and dates in the issuer’s house style when the company chose one', async () => {
    const renderer = new InvoiceRendererService({} as never, noStorage);
    const summary = renderer.emailSummary({ invoice, organization, regionalFormat: { numberFormat: 'dot_comma' } });
    expect(summary.total.replace(/\s/g, ' ')).toBe('DOP 7.080,00');

    const html = await new InvoiceRendererService(new I18nService(), noStorage).renderHtml({
      invoice,
      organization,
      language: 'es',
      locale: 'es-DO',
      regionalFormat: { numberFormat: 'dot_comma', dateOrder: 'YMD', dateSeparator: '-' },
    });
    expect(html).toContain('7.080,00');
    expect(html).toContain('2026-11-09');
  });

  describe('the company logo', () => {
    // The logo is read from storage and inlined: the template used to point at the URL stored with
    // the company, which expired (S3) or resolved to nothing (local), so invoices printed without it.
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const withLogo = { ...organization, logoStorageKey: 'logos/org-1/1789930000000-0123456789abcdef0123456789abcdef.png' } as InvoiceRenderContext['organization'];

    it('is inlined from storage as a data URI, so the page needs no network', async () => {
      const storage = storageWith(png);
      const html = await new InvoiceRendererService(new I18nService(), storage).renderHtml({ invoice, organization: withLogo, language: 'es', locale: 'es-DO' });
      // Handlebars escapes the base64 padding (`=` as `&#x3D;`), which the HTML parser decodes back.
      expect(html.replace(/&#x3D;/g, '=')).toContain(`src="data:image/png;base64,${png.toString('base64')}"`);
      expect(storage.getStream).toHaveBeenCalledWith(withLogo.logoStorageKey);
    });

    it('is left out when the company has none', async () => {
      const storage = storageWith(png);
      const html = await new InvoiceRendererService(new I18nService(), storage).renderHtml({ invoice, organization, language: 'es', locale: 'es-DO' });
      expect(html).not.toContain('class="logo"');
      expect(storage.getStream).not.toHaveBeenCalled();
    });

    it('is left out, and the document still renders, when it cannot be read', async () => {
      const html = await new InvoiceRendererService(new I18nService(), noStorage).renderHtml({ invoice, organization: withLogo, language: 'es', locale: 'es-DO' });
      expect(html).not.toContain('class="logo"');
      expect(html).toContain('Ferretería Demo SRL');
    });

    it('is left out when it is larger than any logo the API accepts', async () => {
      const storage = storageWith(Buffer.alloc(2 * 1024 * 1024 + 1));
      const html = await new InvoiceRendererService(new I18nService(), storage).renderHtml({ invoice, organization: withLogo, language: 'es', locale: 'es-DO' });
      expect(html).not.toContain('class="logo"');
    });

    it('is never a type a browser would run: only the raster images a page shows', async () => {
      const storage = storageWith(Buffer.from('<svg onload="alert(1)"/>'));
      const svgLogo = { ...organization, logoStorageKey: 'logos/org-1/1789930000000-0123456789abcdef0123456789abcdef.svg' } as InvoiceRenderContext['organization'];
      const html = await new InvoiceRendererService(new I18nService(), storage).renderHtml({ invoice, organization: svgLogo, language: 'es', locale: 'es-DO' });
      expect(html).not.toContain('class="logo"');
      expect(storage.getStream).not.toHaveBeenCalled();
    });
  });
});
