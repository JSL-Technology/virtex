import { fiscalQrDataUri } from '@virtex/shared/fiscal-qr';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { nextDueDateOf } from '../../shared/statements/open-installments';
import * as fs from 'fs';
import * as path from 'path';
import * as handlebars from 'handlebars';
import * as puppeteer from 'puppeteer';
import { Invoice, InvoiceStatus, InvoiceType } from '../entities/invoice.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { FiscalSubmission, FiscalSubmissionStatus, receivedByAuthority } from '../../einvoicing/entities/fiscal-submission.entity';
import { minorUnitsFor } from '../../currencies/currency-catalogue';
import { fromMinorUnits, toMinorUnits } from '../../common/money';
import { InternalServerError } from '../../i18n/localized.exception';
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_DIRECTION,
  LanguageCode,
  isLanguageCode,
  matchLanguage,
  resolveLocale,
  RegionalFormat,
  normaliseRegionalFormat,
  withDateFormat,
  withNumberSymbols,
} from '@virtex/shared/types';
import { I18nService } from '../../i18n/i18n.service';
import { StorageService } from '../../storage/storage.service';
import { readStoredObject } from '../../storage/read-object';
import { displayTypeOf } from '../../storage/display-types';
import {
  divisionName,
  findIdentityDocumentSpec,
  type FiscalDocumentTypeSpec,
  fiscalDocumentTypesFor,
  fiscalIdentifierLabel,
  knownMarket,
  languageOfCountry,
} from '../../markets';

/** Everything the template needs, resolved before rendering. */
export interface InvoiceRenderContext {
  invoice: Invoice;
  organization: Organization;
  submission?: FiscalSubmission | null;
  /**
   * Overrides the language and locale the document is written in.
   *
   * Left unset for the ordinary case: a document follows its RECIPIENT, and the renderer works
   * that out from the customer's stated preference, then their country, then the tenant's books
   * language. A Dominican company invoicing a Brazilian customer sends Portuguese. Set this only
   * when the caller genuinely knows better — a preview the issuer asked to see in their own
   * language, for instance.
   */
  locale?: string;
  language?: LanguageCode;
  /**
   * How the ISSUER writes dates and numbers (`organization_settings.regional_format`): the
   * company's house style for what it sends. The language still follows the recipient; only the
   * marks and the order of a numeric date follow this. A person's own preference never applies —
   * it is how they read their screen, not how the company writes to its customers.
   */
  regionalFormat?: RegionalFormat | null;
  /**
   * The document a note modifies, as the note must print it (audit 2026-12-13, A-01): a Dominican
   * E33/E34 shows the e-NCF it modifies, that document's date and why (*Informe Técnico e-CF*,
   * representación impresa; Formato e-CF, sección InformacionReferencia). Null on an invoice.
   */
  modifies?: PrintedReference | null;
}

/** The document a note modifies, as printed on the note. */
export interface PrintedReference {
  /** The fiscal number of the modified document (the e-NCF), or its internal number without one. */
  fiscalNumber: string | null;
  documentNumber: string;
  /** `YYYY-MM-DD`. */
  issueDate: string;
  /** The product's reason (`AdjustmentReason`), translated when printed. */
  reason: string | null;
  /** What the issuer wrote on the note. */
  reasonText: string | null;
  /** The authority's code for the reason (the DGII's `CodigoModificacion`). */
  reasonCode: string | null;
}

/** The printed invoice. Named apart from the e-mail's `invoice.hbs` so the two can never collide. */
export const INVOICE_DOCUMENT_TEMPLATE = 'invoice-document.hbs';

/**
 * Where a printed-document template lives, in the bundle and in the source tree.
 *
 * The bundle copies `src/app/invoices/templates` to `templates/documents` next to `main.js`
 * (`webpack.config.js`); tests and ts-node run from the source tree. Only these locations are
 * searched, and the e-mail templates folder is never among them: falling back to it is what made
 * every printed invoice render the e-mail body.
 */
export function documentTemplateCandidates(file: string): string[] {
  return [
    path.join(__dirname, 'templates', 'documents', file),
    path.join(__dirname, '..', 'templates', file),
    path.join(process.cwd(), 'apps', 'backend', 'api', 'src', 'app', 'invoices', 'templates', file),
  ];
}

export function resolveDocumentTemplate(file: string): string {
  const candidates = documentTemplateCandidates(file);
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? candidates[0];
}

/**
 * Renders the legally required printed representation of a fiscal document.
 *
 * ## Why this is its own service
 *
 * The previous implementation lived inside `InvoicesService` and had two separate problems.
 *
 * **It was not compliant.** The template printed an internal number, dates, parties, lines and
 * totals — and none of the elements the Dominican norm requires on the *representación impresa* of
 * an e-CF: the e-NCF itself, the six-character security code, the date and time of the digital
 * signature, and the QR code that lets anyone verify the document against the DGII. It also
 * hardcoded a `$` sign and formatted every amount with `en-US`, so an invoice in Dominican pesos
 * printed as dollars.
 *
 * **It could not survive load.** `puppeteer.launch()` ran per request, with no pooling, no
 * concurrency limit, and no `finally` — so a failure inside `page.pdf()` leaked a Chromium process
 * for the life of the server. On a route that carried no permission check at all, a handful of
 * concurrent downloads exhausted memory.
 *
 * One browser is launched lazily and reused; pages are opened and closed per document and always
 * released. The QR is rendered to a data URI at build time so the page needs no network access.
 */
@Injectable()
export class InvoiceRendererService implements OnModuleDestroy {
  private readonly logger = new Logger(InvoiceRendererService.name);
  private template?: HandlebarsTemplateDelegate;
  private browserPromise?: Promise<puppeteer.Browser>;
  /** Concurrency gate: rendering is memory-hungry and unbounded parallelism is what kills the box. */
  private readonly queue: Array<() => void> = [];
  private active = 0;
  private static readonly MAX_CONCURRENT_RENDERS = 4;

  /** A logo is at most 2 MB when uploaded (`BrandingController`); anything larger is not one of ours. */
  private static readonly MAX_LOGO_BYTES = 2 * 1024 * 1024;

  constructor(
    private readonly i18n: I18nService,
    private readonly storage: StorageService,
  ) {}

  /**
   * The language a document is written in and the locale its figures follow.
   *
   * The recipient's language — the customer's own, else their country's, else the issuer's books —
   * and the issuer's number and date formats (see `renderHtml`). One answer for the PDF and for the
   * e-mail that carries it: the e-mail used to be written in the language of whoever pressed
   * «Send», with `DOP 7080.00` and `2026-11-10` in it, next to a PDF in Spanish.
   */
  readerOf(context: Pick<InvoiceRenderContext, 'invoice' | 'organization' | 'language' | 'locale'>): {
    language: LanguageCode;
    locale: string;
    issuerCountry: string;
  } {
    const { invoice, organization } = context;
    const language =
      context.language ??
      matchLanguage(invoice.customer?.preferredLanguage) ??
      languageOfCountry(invoice.customer?.country) ??
      matchLanguage(organization.booksLanguage) ??
      DEFAULT_LANGUAGE;

    // The issuer's market (`FK_organizations_country`): never a borrowed one. `?? 'DO'` rotated a
    // document to Dominican labels for a company whose country was never set (A-08), and there is
    // no such company any more.
    const issuerCountry = organization.country;
    const locale = context.locale ?? resolveLocale(language, issuerCountry);
    return { language, locale, issuerCountry };
  }

  /** The total, the balance and the due date as the e-mail states them, in the document's own language and format. */
  emailSummary(context: Pick<InvoiceRenderContext, 'invoice' | 'organization' | 'language' | 'locale' | 'regionalFormat'>): {
    language: LanguageCode;
    total: string;
    balance: string;
    dueDate: string | null;
  } {
    const { language, locale } = this.readerOf(context);
    const { invoice } = context;
    const house = normaliseRegionalFormat(context.regionalFormat);
    const decimals = minorUnitsFor(invoice.currencyCode);
    const money = (amount: number): string => {
      try {
        const formatter = new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: (invoice.currencyCode ?? '').toUpperCase(),
          currencyDisplay: 'code',
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        });
        return withNumberSymbols(formatter.formatToParts(amount), house.numberFormat);
      } catch {
        // An unrecognised currency code must not blank the figure the customer is asked to pay.
        return `${invoice.currencyCode ?? ''} ${amount.toFixed(decimals)}`.trim();
      }
    };
    return {
      language,
      total: money(Number(invoice.total ?? 0)),
      balance: money(Number(invoice.balance ?? invoice.total ?? 0)),
      // The next installment still owed (ARQ-11): what a reminder asks to be paid by. With one
      // installment it is the document's due date, as before.
      dueDate: invoice.dueDate ? formatLongDate(nextDueDateOf(invoice), locale) : null,
    };
  }

  async renderPdf(context: InvoiceRenderContext): Promise<Buffer> {
    const html = await this.renderHtml(context);
    return this.withSlot(async () => {
      const browser = await this.browser();
      const page = await browser.newPage();
      try {
        await page.setContent(html, { waitUntil: 'load' });
        const pdf = await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '12mm', bottom: '12mm', left: '10mm', right: '10mm' },
        });
        return Buffer.from(pdf);
      } finally {
        await page.close().catch(() => undefined);
      }
    });
  }

  /** The same document as HTML — used by the PDF path and served directly for on-screen printing. */
  async renderHtml(context: InvoiceRenderContext): Promise<string> {
    const template = this.compiledTemplate();
    const { invoice, organization } = context;
    // The e-CF that replaced a pre-printed document went to the authority only (Decreto 587-24,
    // art. 41): the buyer's document is still the paper one, and its print shows none of the
    // replacement's verification, number or signature.
    const submission = context.submission?.replacesFiscalNumber ? null : context.submission;
    const house = normaliseRegionalFormat(context.regionalFormat);

    const [qrDataUri, logoDataUri] = await Promise.all([
      submission?.verificationUrl ? this.qrDataUri(submission.verificationUrl, organization.country) : Promise.resolve(null),
      this.logoDataUri(organization),
    ]);
    const decimals = minorUnitsFor(invoice.currencyCode);

    /*
     * A fiscal document is written in the language of its RECIPIENT.
     *
     * Not the issuer's, and not the language of whoever pressed the button. `'es-DO'` as a fixed
     * default is one market's format shown to nineteen: it prints `15/01/2026` to a reader in
     * Ohio and groups an Argentine figure with the wrong separator. The FORMAT still follows the
     * issuer's country, because the amounts are in the issuer's books and the tax authority reads
     * them — only the WORDS follow the reader.
     */
    const { language, locale, issuerCountry } = this.readerOf(context);
    // Electronic or traditional, from the issuer's market catalogue — in every country, not only
    // for a Dominican e-CF. The type recorded on the document, or the one whose number mask the
    // number follows (`E31##########`), so a plain record renders the same as an entity.
    const documentKind = this.documentKind(issuerCountry, invoice);
    const electronic = documentKind?.isElectronic === true;
    const issued = invoice.status !== InvoiceStatus.DRAFT && Boolean(invoice.issuedAt ?? invoice.fiscalNumber);
    const typeTitle = issued && documentKind && knownMarket(issuerCountry)?.documents.printedTitle === 'TYPE_NAME' ? documentKind.name : null;
    const authority = knownMarket(issuerCountry)?.profile.fiscalAuthority ?? null;
    // The issuer's market names its own consumption tax; the column used to read whatever the
    // reader's regional patch said, so a Honduran invoice printed «Impuesto» for its ISV.
    const taxColumnHeader =
      knownMarket(issuerCountry)?.taxes.principalTaxName ?? this.i18n.translate('invoice.pdf.tax_column_header', language);

    // The buyer's document is named by ITS OWN row, resolved from what the customer record carries,
    // not from the issuer's profile — a Dominican tenant invoicing a Colombian customer must print
    // "NIT", not "Cédula" (M-07). A customer with no recorded type falls back to a neutral,
    // translated label rather than the English literal `'ID'` the template used to embed.
    // The kind is the one the document froze with the number it prints (QA-04); the customer's only
    // for a document drafted before it was, and only while the customer still holds that number.
    const frozenKind = invoice.customerTaxIdType
      ? { code: invoice.customerTaxIdType, country: invoice.customerTaxIdCountry ?? issuerCountry }
      : invoice.customer?.identityDocumentTypeCode && (!invoice.customerTaxId || invoice.customerTaxId === invoice.customer.taxId)
        ? { code: invoice.customer.identityDocumentTypeCode, country: invoice.customer.identityDocumentCountry ?? issuerCountry }
        : null;
    const customerDoc = frozenKind ? findIdentityDocumentSpec(frozenKind.country, frozenKind.code) : null;

    const format = (value: number): string =>
      withNumberSymbols(
        new Intl.NumberFormat(locale, {
          style: 'decimal',
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        }).formatToParts(Number(value) || 0),
        house.numberFormat,
      );

    return template({
      organization,
      logoDataUri,
      // The province's name, not the code the address stores (QA D01).
      organizationState:
        divisionName(organization.country, organization.state) ?? organization.state ?? null,
      invoice,
      lines: (invoice.lineItems ?? [])
        .slice()
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((line, index) => ({
          number: index + 1,
          description: line.description,
          quantity: trimTrailingZeros(line.quantity),
          unitOfMeasure: line.unitOfMeasure ?? '',
          price: format(line.price),
          discount: line.discountAmount > 0 ? format(line.discountAmount) : null,
          taxRate: line.taxRate > 0 ? `${(line.taxRate * 100).toFixed(2).replace(/\.00$/, '')}%` : 'E',
          amount: format(line.lineSubtotal),
        })),
      language,
      // The issuer's own fiscal identifier, from the catalogue: the template carried the Dominican
      // "RNC:" for every market, so a Mexican tenant's document showed its RFC under a Dominican
      // heading. `labelVerbatim` keeps RNC/RFC/RUC untranslated (M-08).
      taxIdLabel: fiscalIdentifierLabel(issuerCountry),
      customerTaxIdLabel:
        customerDoc?.labelVerbatim ??
        (customerDoc
          ? this.i18n.translate(customerDoc.labelKey, language)
          : this.i18n.translate('invoices.detail.tax_id_generic', language)),
      // The DGII's denomination of the type where the market prescribes it (QA-21), else the generic name.
      title: typeTitle ?? this.i18n.translate(this.documentTitleKey(invoice), language),
      titleIsTypeName: typeTitle !== null,
      taxColumnHeader,
      currencyCode: invoice.currencyCode,
      issueDate: formatDate(invoice.issueDate, locale, house),
      dueDate: formatDate(invoice.dueDate, locale, house),
      // The installments the term gave (ARQ-11), printed when there is more than one: a customer
      // owes each on its own date, and the document is what they pay from.
      paymentSchedule:
        (invoice.paymentSchedule?.length ?? 0) > 1
          ? invoice.paymentSchedule!.map((line) => ({
              dueDate: formatDate(line.dueDate, locale, house),
              percentage: trimTrailingZeros(line.percentage),
              amount: format(line.amount),
            }))
          : null,
      earlyPaymentDiscount: invoice.earlyPaymentDiscount
        ? {
            percentage: trimTrailingZeros(invoice.earlyPaymentDiscount.percentage),
            until: formatDate(invoice.earlyPaymentDiscount.until, locale, house),
          }
        : null,
      // The note's reference to what it modifies (A-01): printed, not only declared in the XML.
      reference: context.modifies
        ? {
            fiscalNumber: context.modifies.fiscalNumber ?? context.modifies.documentNumber,
            issueDate: formatDate(context.modifies.issueDate, locale, house),
            reason: context.modifies.reason
              ? this.i18n.translate(`invoices.adjustment_reason.${context.modifies.reason.toLowerCase()}`, language)
              : null,
            reasonText: context.modifies.reasonText,
            reasonCode: context.modifies.reasonCode,
          }
        : null,
      // The excise the total contains, by the authority's code (A-02; RI model 1.4). It was part of
      // the total and printed nowhere, so a buyer could not reconcile the figures.
      excises: this.excisesOf(invoice, issuerCountry, format),
      totals: {
        subtotal: format(invoice.subtotal),
        discount: invoice.discountTotal > 0 ? format(invoice.discountTotal) : null,
        taxed: format(invoice.taxedTotal),
        exempt: invoice.exemptTotal > 0 ? format(invoice.exemptTotal) : null,
        tax: format(invoice.tax),
        excise: Number(invoice.excise) > 0 ? format(invoice.excise) : null,
        serviceCharge: invoice.serviceCharge > 0 ? format(invoice.serviceCharge) : null,
        taxWithheld: invoice.taxWithheld > 0 ? format(invoice.taxWithheld) : null,
        incomeTaxWithheld:
          invoice.incomeTaxWithheld > 0 ? format(invoice.incomeTaxWithheld) : null,
        total: format(invoice.total),
        netReceivable:
          invoice.netReceivable !== invoice.total ? format(invoice.netReceivable) : null,
      },
      // A delivery free of charge says so on its face (F-07): the figures are its value and the
      // tax on it, and none of it is charged to the customer.
      gratuitous: invoice.consideration === 'GRATUITOUS',
      fiscal: {
        number: invoice.fiscalNumber,
        documentType: invoice.fiscalDocumentType,
        validUntil: invoice.fiscalNumberExpiresAt ? formatDate(invoice.fiscalNumberExpiresAt, locale, house) : null,
        securityCode: submission?.documentKey ?? null,
        // The signing time the signed document states, verbatim: it is also the QR's `FechaFirma`, and
        // the DGII requires the printed one to be it (*Informe Técnico e-CF* §18.2.3). The time it
        // was sent only where a regime records no signing time of its own.
        signedAt: submission?.signatureTime ?? (submission?.sentAt ? formatDateTime(submission.sentAt, locale, house) : null),
        status: submission?.status ?? null,
        qrDataUri,
        qrUrl: submission?.verificationUrl ?? null,
        // A draft is a document not yet issued. It used to be "has no fiscal number", which printed
        // the draft legend on every issued invoice of a market that assigns none (the United States,
        // or Mexico, where the PAC's UUID is the fiscal identity).
        isDraft: !issued,
        // An electronic document carries the authority's verification (QR, security code) and
        // says it is electronic; a traditional one (a Dominican serie B, any printed type) is
        // neither, and printing «FACTURA ELECTRÓNICA» and an empty verification box on it
        // misstated what the document is.
        electronic: issued && electronic,
        traditional: issued && Boolean(invoice.fiscalNumber) && documentKind !== null && !electronic,
        authority,
        // Issued while the authority could not be reached and not received by it yet: the market's
        // own legend says so on the document handed to the buyer (DO: Decreto 587-24, art. 40.1).
        contingencyLegend: this.contingencyLegend(issuerCountry, issued && electronic, submission, language),
      },
    });
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  /**
   * The document's excises summed by code and rate, with the market's own name for each, from the
   * lines' snapshot (`exciseDetails`). A line whose excise is the tenant's own carries no detail;
   * the total still prints, under the market's generic heading.
   */
  private excisesOf(
    invoice: Invoice,
    country: string,
    format: (value: number) => string,
  ): Array<{ code: string; label: string; rate: string; amount: string }> {
    const catalogue = new Map((knownMarket(country)?.taxes.excise?.taxes ?? []).map((tax) => [tax.code, tax]));
    // Summed in the currency's minor units, so the printed total is the sum of the lines' amounts.
    const sums = new Map<string, { code: string; rate: number; minor: number }>();
    for (const line of invoice.lineItems ?? []) {
      for (const excise of line.exciseDetails?.excises ?? []) {
        const key = `${excise.code}|${excise.printedRate}`;
        const sum = sums.get(key) ?? { code: excise.code, rate: Number(excise.printedRate) || 0, minor: 0 };
        sum.minor += toMinorUnits(Number(excise.amount) || 0, invoice.currencyCode);
        sums.set(key, sum);
      }
    }
    return [...sums.values()]
      .filter((sum) => sum.minor > 0)
      .sort((a, b) => a.code.localeCompare(b.code))
      .map((sum) => {
        const tax = catalogue.get(sum.code);
        // A percentage prints as one; a specific excise prints the amount in force per unit.
        const percent = tax ? tax.kind !== 'SPECIFIC' : sum.rate <= 100;
        return {
          code: sum.code,
          label: tax?.label ?? sum.code,
          rate: percent ? `${trimTrailingZeros(sum.rate)}%` : format(sum.rate),
          amount: format(fromMinorUnits(sum.minor, invoice.currencyCode)),
        };
      });
  }

  private contingencyLegend(
    country: string,
    electronic: boolean,
    submission: Pick<FiscalSubmission, 'status' | 'contingencySince'> | null | undefined,
    language: Parameters<I18nService['translate']>[1],
  ): string | null {
    const legendKey = knownMarket(country)?.documents.contingency?.offlineLegendKey;
    if (!legendKey || !electronic || !submission?.contingencySince) return null;
    if (receivedByAuthority(submission.status)) return null;
    return this.i18n.translate(legendKey, language);
  }

  private compiledTemplate(): HandlebarsTemplateDelegate {
    if (this.template) return this.template;

    const resolved = resolveDocumentTemplate(INVOICE_DOCUMENT_TEMPLATE);

    let source: string;
    try {
      source = fs.readFileSync(resolved, 'utf8');
    } catch (error) {
      throw new InternalServerError('invoices.invoice_print_template_not_found_resolved', { resolved, p2: (error as Error).message });
    }

    /*
     * The template's own helpers, registered once alongside the compilation.
     *
     * `t` reads the language off the render context, so one template serves every market — the
     * alternative was one `.hbs` per language, which for a document this precise means three
     * copies of the DGII layout drifting apart.
     */
    handlebars.registerHelper('t', (key: unknown, options: handlebars.HelperOptions) => {
      if (typeof key !== 'string') return '';
      const root = options?.data?.root as { language?: unknown } | undefined;
      const language = isLanguageCode(root?.language) ? root.language : DEFAULT_LANGUAGE;
      return this.i18n.translate(key, language, { ...(options?.hash ?? {}) });
    });

    handlebars.registerHelper('dir', (options: handlebars.HelperOptions) => {
      const root = options?.data?.root as { language?: unknown } | undefined;
      return LANGUAGE_DIRECTION[isLanguageCode(root?.language) ? root.language : DEFAULT_LANGUAGE];
    });

    this.template = handlebars.compile(source);
    return this.template;
  }

  /**
   * The company's logo, inlined in the document, or null.
   *
   * Inlined because the document must carry it: the template used to point at the URL stored with
   * the company, which on S3 stopped working fifteen minutes after the upload and with the local
   * driver was relative to nothing the renderer could load — so every invoice printed without its
   * logo. Read from storage the way the QR is drawn, so the page needs no network at all. A logo
   * that cannot be read leaves the document without it; it never stops the document.
   */
  private async logoDataUri(organization: Organization): Promise<string | null> {
    const key = organization.logoStorageKey;
    const type = key ? displayTypeOf(key) : null;
    if (!key || !type) return null;
    try {
      const bytes = await readStoredObject(this.storage, key, InvoiceRendererService.MAX_LOGO_BYTES);
      return `data:${type};base64,${bytes.toString('base64')}`;
    } catch (error) {
      this.logger.warn(`The logo of ${organization.id} could not be read; the document prints without it: ${(error as Error).message}`);
      return null;
    }
  }

  private async qrDataUri(url: string, countryCode: string | null | undefined): Promise<string | null> {
    try {
      return await fiscalQrDataUri(url, { width: 240, errorCorrectionLevel: 'M', version: knownMarket(countryCode)?.einvoicing.printedQrVersion });
    } catch (error) {
      // A missing QR must not stop the document from printing; the URL is still shown as text.
      this.logger.warn(`No se pudo generar el código QR del comprobante: ${(error as Error).message}`);
      return null;
    }
  }

  /** The catalogue entry of the document's type in the issuer's market, or null when it has none. */
  private documentKind(country: string, invoice: Invoice): FiscalDocumentTypeSpec | null {
    const catalogue = fiscalDocumentTypesFor(country);
    const type = (invoice.fiscalDocumentType ?? '').toUpperCase();
    if (type) {
      const bare = type.replace(/^0+(?=\d)/, '');
      const byType = catalogue.find((spec) => spec.code === type || spec.code.replace(/^0+(?=\d)/, '') === bare);
      if (byType) return byType;
    }
    const number = (invoice.fiscalNumber ?? '').toUpperCase();
    if (!number) return null;
    return (
      catalogue.find((spec) => {
        const prefix = spec.sequenceFormat?.replace(/#+$/, '') ?? '';
        return prefix.length > 0 && number.startsWith(prefix) && number.length === spec.sequenceFormat?.length;
      }) ?? null
    );
  }

  /**
   * The document's generic name, as a catalogue key, for a market that prescribes no denomination
   * (`MarketDocuments.printedTitle`): translated, because there it is a description, not a legal name.
   */
  private documentTitleKey(invoice: Invoice): string {
    switch (invoice.type) {
      case InvoiceType.CREDIT_NOTE:
        return 'invoice.pdf.type.credit_note';
      case InvoiceType.DEBIT_NOTE:
        return 'invoice.pdf.type.debit_note';
      default:
        return 'invoice.pdf.type.invoice';
    }
  }

  private async browser(): Promise<puppeteer.Browser> {
    if (!this.browserPromise) {
      this.browserPromise = puppeteer
        .launch({
          headless: true,
          args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
        })
        .catch((error) => {
          // Clear the memo so the next request retries instead of inheriting a rejected promise.
          this.browserPromise = undefined;
          throw error;
        });
    }
    const browser = await this.browserPromise;
    if (!browser.connected) {
      this.browserPromise = undefined;
      return this.browser();
    }
    return browser;
  }

  /** Run `work` with at most MAX_CONCURRENT_RENDERS in flight. */
  private async withSlot<T>(work: () => Promise<T>): Promise<T> {
    if (this.active >= InvoiceRendererService.MAX_CONCURRENT_RENDERS) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    try {
      return await work();
    } finally {
      this.active -= 1;
      this.queue.shift()?.();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.browserPromise) return;
    const browser = await this.browserPromise.catch(() => null);
    await browser?.close().catch(() => undefined);
  }
}

function trimTrailingZeros(value: number): string {
  const text = Number(value).toFixed(6);
  return text.replace(/\.?0+$/, '') || '0';
}

function formatDate(value: string | Date, locale: string, house: RegionalFormat = {}): string {
  const date = value instanceof Date ? value : new Date(`${String(value).split('T')[0]}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).formatToParts(date);
  return withDateFormat(parts, house);
}

/** «10 de noviembre de 2026»: a date in running text, where `10/11/2026` reads both ways. */
function formatLongDate(value: string | Date, locale: string): string {
  const date = value instanceof Date ? value : new Date(`${String(value).split('T')[0]}T12:00:00Z`);
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(date);
}

function formatDateTime(value: Date, locale: string, house: RegionalFormat = {}): string {
  const parts = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    ...(house.timeFormat ? { hourCycle: house.timeFormat } : {}),
  }).formatToParts(value);
  return withDateFormat(parts, house);
}
