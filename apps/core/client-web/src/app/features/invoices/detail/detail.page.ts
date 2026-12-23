import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { CountryService } from '../../../core/services/country.service';
import { handleDocumentIntents } from '../../../core/navigation/document-intent.service';
import { FormatService, LocaleStore } from '@virtex/shared/ui-i18n';
import { Component, ChangeDetectionStrategy, HostListener, Input, signal, inject, OnInit, effect, computed, ViewChild, ElementRef, ViewContainerRef } from '@angular/core';
import { Observable } from 'rxjs';
import { StepUpScope, StepUpService } from '../../../core/services/step-up.service';
import { CommonModule, Location } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';
import { DialogService } from '../../../core/services/dialog.service';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { invoiceStanding } from '../../../core/services/invoice-status';
import { FormsModule } from '@angular/forms';
// Se importa ActivatedRoute para acceder a los parámetros de la URL.
import { Router, ActivatedRoute } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AdjustmentReason, CancellationOptions, CREDIT_NOTE_REASONS, CreditNoteReason, CreditNoteRequest, DEBIT_NOTE_REASONS, DebitNoteReason, DebitNoteRequest, Invoice, InvoiceLineItem, InvoiceRejectionState, InvoicesService, PaymentMethod } from '../../../core/services/invoices';
import { CounterpartyDeliveryView, CustomerAnswerView, EinvoicingService, FiscalSubmissionView } from '../../../core/services/einvoicing';
import { NotificationService } from '../../../core/services/notification';
import { AuthorityMessageView, authorityViewsOf, wordCitedParams } from '@virtex/shared/ui-i18n';
import { InvoiceToolbarComponent } from '../components/invoice-toolbar/invoice-toolbar.component';
import { QRCodeComponent } from 'angularx-qrcode';
import { saveFile } from '../../../core/files/browser-files';
import { printDocument } from '../../../core/files/print-document';
import { FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/services/auth';
import { InvoiceEmailDialogComponent } from '../components/invoice-email-dialog/invoice-email-dialog.component';
import { DocumentShellComponent } from '../../../shared/components/gestures';
import { TaxpayerChecksComponent } from '../../../shared/components/taxpayer-checks';
import { TransitionPreviewComponent } from '../../../shared/components/transition-preview/transition-preview.component';
import { TransitionPreview } from '../../../shared/components/transition-preview/transition-preview.model';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { submissionTone } from '../../../shared/fiscal/submission-status';
import { VxAmountComponent } from '../../../shared/components/amount';
import { VxAuthorityMessageComponent } from '../../../shared/components/authority-message';
import { VxTabsComponent, VxTab } from '../../../shared/components/tabs';
import { refreshWhenStale } from '../../../core/data/data-version.service';
import { finalize } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';
import { IdentityDocumentsService } from '../../../core/api/identity-documents.service';
import { AiProvenanceBadgeComponent } from '../../ai/provenance/ai-provenance-badge.component';

/** The statuses the outbox can stop at and hand to a person (`reviewRequiredAt`); the others are final. */
const STOPPABLE: readonly FiscalSubmissionView['status'][] = ['PENDING', 'NOT_CONFIGURED', 'SENT', 'CONTINGENCY', 'ERROR', 'UNKNOWN'];

@Component({
  selector: 'app-invoice-detail-page',
  standalone: true,
  imports: [CanOpenDirective, AiProvenanceBadgeComponent, TransitionPreviewComponent, CommonModule, LucideAngularModule, InvoiceToolbarComponent, FormsModule, // The QR is the element the norm requires on the printed representation; the page used to show
    // a text link instead, while `angularx-qrcode` was already a dependency of the project.
    QRCodeComponent, TranslateModule, ...FORMAT_PIPES, DocumentShellComponent,
    ...VX_FORM_A11Y, VxAuthorityMessageComponent, VxBadgeComponent, VxAmountComponent, VxTabsComponent, InvoiceEmailDialogComponent, TaxpayerChecksComponent],
  templateUrl: './detail.page.html',
  styleUrls: ['./detail.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvoiceDetailPage implements OnInit {
  private readonly translate = inject(TranslateService);

  /**
   * What the authority said on its latest answer, as the reader is shown it: each message in the
   * reader's language where the market's catalogue knows it, with the authority's own words beside
   * it (`VxAuthorityMessageComponent`). A catalogue key among them — what screens received before
   * the regime's notices were apart from the authority's words — is still translated, not printed.
   */
  protected readonly authoritySaid = computed(() =>
    authorityViewsOf(this.translate, this.submission()?.authorityMessages, this.submission()?.messages),
  );

  /** What the authority said on an archived attempt, as {@link authoritySaid} has it. */
  protected saidOf(views: AuthorityMessageView[] | null | undefined, messages: string[] | null | undefined): AuthorityMessageView[] {
    return authorityViewsOf(this.translate, views, messages);
  }
  private readonly dialog = inject(DialogService);
  private readonly format = inject(FormatService);
  private readonly stepUp = inject(StepUpService);
  private readonly viewContainerRef = inject(ViewContainerRef);

  /** The preview being shown, or null when the dialog is closed. */
  readonly issuePreview = signal<TransitionPreview | null>(null);
  readonly previewBusy = signal(false);
  private invoicesService = inject(InvoicesService);
  private einvoicingService = inject(EinvoicingService);
  private notificationService = inject(NotificationService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private location = inject(Location);
  private readonly auth = inject(AuthService);
  /**
   * Optional: this page is also reachable through the router outlet, where there is no tab to
   * rename. `optional: true` is what lets one component serve both mounts.
   */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  /**
   * The issuer shown on the printed preview: the signed-in tenant, not a constant.
   *
   * The header used to be four catalogue keys holding a made-up company — "VIRTEX ERP", "Calle
   * Principal #123", "RNC: 1-31-12345-6" — which meant every customer's on-screen invoice named
   * somebody else's business, and those five lines of sample data were queued for translation into
   * three languages. The address and phone are not on `OrganizationContract`, so they are simply
   * not shown here; the server-rendered PDF, which is the fiscal representation, carries them.
   */
  readonly issuer = computed(() => this.auth.currentUser()?.organization ?? null);

  /**
   * What the tax identifiers are called where this company invoices — «RNC» in the Dominican
   * Republic, «RFC» in Mexico. The screen said «Identificación fiscal» while the PDF of the same
   * document said «RNC» (QA U60). The tenant's market, from the locale context; the generic label
   * where it is not known yet.
   */
  private readonly countries = inject(CountryService);
  private readonly localeStore = inject(LocaleStore);
  readonly issuerTaxIdLabel = computed(() => {
    const market = this.localeStore.tenantContext()?.countryCode?.toUpperCase();
    const config = this.countries.currentCountry();
    return market && config?.countryCode?.toUpperCase() === market && config.taxIdLabel
      ? config.taxIdLabel
      : this.translate.instant('invoices.detail.tax_id_generic');
  });

  /** The tax authority of the company's market (`DGII`, `SAT`, `DIAN`…), for the e-invoicing block. */
  readonly fiscalAuthority = computed(() => this.countries.currentCountry()?.fiscalAuthority ?? '—');

  /** The documents that identify a party on an invoice in this market, from the catalogue. */
  private readonly identityDocuments = inject(IdentityDocumentsService);
  private readonly invoicingDocuments = toSignal(this.identityDocuments.list({ usedFor: 'invoicing' }), {
    initialValue: [],
  });

  /**
   * The buyer's identifier, named by its own document: the one the customer record states, or the
   * one of the company's market whose shape the number has — an RNC or a cédula, an RFC, a NIT, a
   * DNI. It used to be a Dominican rule (nine digits RNC, eleven cédula) and the issuer's label
   * everywhere else.
   */
  buyerTaxIdLabel(taxId: string, documentCode?: string | null): string {
    const documents = this.invoicingDocuments();
    const translate = (key: string) => this.translate.instant(key);
    const byCode = documentCode ? documents.find((doc) => doc.code === documentCode) : undefined;
    if (byCode) return this.identityDocuments.label(byCode, translate);
    const raw = taxId.trim();
    const byShape = documents.find((doc) => {
      try {
        return new RegExp(doc.pattern).test(raw);
      } catch {
        return false;
      }
    });
    return byShape ? this.identityDocuments.label(byShape, translate) : this.issuerTaxIdLabel();
  }

  /**
   * Lo que el encabezado dice del documento: su estado guardado, salvo que la autoridad no tenga de
   * él un comprobante válido (QA-20). En la prueba de QA, el E310000000004 rechazado decía «Por
   * cobrar» encima de la tarjeta que pedía reemitirlo o anularlo; ahora dice «Sin validez fiscal», y
   * el motivo, al pasar el cursor. Lo que todavía se debe sigue en su saldo.
   *
   * Semántico, no decorativo: el tono dice si el documento todavía admite trabajo, y es lo primero
   * que hay que saber al abrirlo. La tabla de estados es la de `core/services/invoice-status`,
   * compartida con el registro, porque tres copias de una tabla son tres ocasiones de discrepar, y
   * ya lo habían hecho.
   */
  readonly standing = computed(() => {
    const invoice = this.invoice();
    return invoiceStanding({ status: invoice?.status, fiscalCause: this.rejection()?.cause ?? null });
  });

  /** Por qué el encabezado no dice el estado guardado; null cuando lo dice. */
  readonly standingReason = computed(() => {
    const reason = this.standing().reasonKey;
    return reason ? (this.translate.instant(reason, { authority: this.fiscalAuthority() }) as string) : null;
  });

  /** Nombre del documento, ya compuesto: es lo que el armazón pone junto al estado. */
  documentTitle(invoice: Invoice): string {
    const key =
      invoice.type === 'CREDIT_NOTE'
        ? 'invoices.detail.credit_note'
        : 'invoices.detail.sales_invoice';
    return `${this.translate.instant(key)} #${invoice.invoiceNumber}`;
  }

  /** Days of credit the document gives: the gap between its issue and due dates. */
  creditDays(invoice: Invoice): number {
    if (!invoice.issueDate || !invoice.dueDate) return 0;
    const issued = Date.parse(String(invoice.issueDate).slice(0, 10));
    const due = Date.parse(String(invoice.dueDate).slice(0, 10));
    return Math.max(0, Math.round((due - issued) / 86_400_000));
  }

  termsKey(invoice: Invoice): string {
    return this.creditDays(invoice) > 0 ? 'invoices.detail.terms_credit_days' : 'invoices.detail.terms_on_receipt';
  }

  paymentMethodKey(method: PaymentMethod | null | undefined): string {
    return method ? `invoices.payment_method.${method}` : 'common.not_recorded';
  }

  /**
   * The rate the document actually carries, derived rather than assumed.
   *
   * The panel used to read "ITBIS (18%)" on every invoice — the Dominican general rate, printed
   * for a Mexican tenant at 16 %, for a zero-rated export, and for an exempt line alike. Tax over
   * the taxed base is the one figure that is true for whatever mix of rates the lines carry.
   */
  effectiveTaxRate(invoice: Invoice): number {
    const base = Number(invoice.taxedTotal ?? 0);
    if (!base) return 0;
    return Number(invoice.tax ?? 0) / base;
  }

  id = signal('');
  /**
   * Bound by the router's `withComponentInputBinding()`, which matches the route parameter name.
   * Renaming the input (`@Input('id') set idInput`) hid which parameter it came from at every use
   * site; naming the setter `id`… would collide with the signal, so the signal keeps the name and
   * the setter takes the route value.
   */
  @Input() set idParam(val: string) { this.id.set(val); }

  invoice = signal<Invoice | undefined>(undefined);
  /**
   * Where this document stands with its authority, whichever authority that is.
   *
   * There were two signals here, loaded by two endpoints, chosen by whether the fiscal number
   * started with an `E` — the shape of a Dominican e-NCF, in the browser. One document, one
   * question, one answer.
   */
  submission = signal<FiscalSubmissionView | null>(null);
  /** An action on the document is in flight (issue, transmit, credit, debit, cancel): its buttons wait. */
  documentBusy = signal(false);
  navigationIds = signal<{ first: string; prev: string | null; next: string | null; last: string } | null>(null);
  activeTab = signal<'content' | 'logistics' | 'finance'>('content');

  /** Las secciones del documento, como datos: `vx-tabs` las dibuja. */
  protected readonly TABS: VxTab[] = [
    { id: 'content', labelKey: 'invoices.detail.content' },
    { id: 'logistics', labelKey: 'invoices.detail.logistics' },
    { id: 'finance', labelKey: 'invoices.detail.finance' },
  ];
  lineItemSearch = signal('');
  @ViewChild('lineSearch') private lineSearch?: ElementRef<HTMLInputElement>;

  filteredLineItems = computed(() => {
    const items = this.invoice()?.lineItems || [];
    const search = this.lineItemSearch().toLowerCase();
    if (!search) return items;
    return items.filter(item =>
      item.description.toLowerCase().includes(search) ||
      item.productId?.toLowerCase().includes(search)
    );
  });

  /** Whether any line carries a discount, to show the discount column only when it says something. */
  readonly hasLineDiscounts = computed(() => (this.invoice()?.lineItems ?? []).some((item) => Number(item.discountAmount) > 0));

  /** A line's total as charged: its net subtotal (after discount) plus its tax (QA R3-M01). */
  lineTotal(item: InvoiceLineItem): number {
    const net = item.lineSubtotal ?? item.quantity * item.price - (item.discountAmount || 0);
    return Number(net) + Number(item.taxAmount || 0);
  }

  /**
   * What a list row's menu asked of this invoice (QA R3-B08): the same methods its own buttons run,
   * with their dialogs, checks and messages, once the invoice has loaded.
   */
  private readonly intents = handleDocumentIntents({
    route: () => (this.id() ? `/invoices/${this.id()}` : null),
    ready: () => this.invoice()?.id === this.id(),
    actions: {
      issue: () => this.previewIssue(),
      collect: () => this.withInvoice((invoice) => this.collect(invoice)),
      email: () => this.emailInvoice(),
      pdf: () => this.downloadPdf(),
      print: () => this.printInvoice(),
      duplicate: () => this.handleCopyTo(),
      'credit-note': () => this.createCreditNote(),
      void: () => this.withInvoice((invoice) => this.voidInvoice(invoice)),
      'delete-draft': () => this.discardDraft(),
    },
  });

  constructor() {
    // An issued invoice is read here, not edited: when a payment or a credit note lands from
    // another tab, its balance and status follow (QA M-06: it stayed «parcial» after being paid).
    refreshWhenStale(() => {
      if (this.id()) this.loadInvoice();
    });
    effect(() => {
        const currentId = this.id();
        if (currentId) {
            this.loadInvoice();
            this.loadNavigation();
        }
    });
  }

  ngOnInit(): void {
    // The tenant's market's config (its tax identifier's name), when not already loaded.
    const market = this.localeStore.tenantContext()?.countryCode;
    if (market && this.countries.currentCountry()?.countryCode?.toUpperCase() !== market.toUpperCase()) {
      this.countries.getCountryConfig(market).subscribe({ error: () => undefined });
    }
    this.route.params.subscribe(params => {
        if (params['id']) {
            this.id.set(params['id']);
        }
    });
  }

  loadInvoice(): void {
    this.invoicesService.getInvoiceById(this.id()).subscribe({
        next: (data) => {
            this.invoice.set(data);
            //  La pestaña se abrió con el UUID en la URL y el título estático del manifiesto;
            //  ahora que se sabe el número del documento, se llama por su nombre.
            this.tab?.setTitle(this.documentTitle(data));
            // Asked for every document: the endpoint answers `null` when it owes no authority
            // anything, which is an ordinary answer and not an error.
            this.loadSubmission();
        },
        error: (err) => {
            this.notificationService.showError('invoices.detail.invoice_could_not_loaded');
            console.error(err);
        }
    });
  }

  loadSubmission(): void {
    this.submission.set(null);
    this.rejection.set(null);
    this.delivery.set(null);
    this.customerAnswer.set(null);
    this.einvoicingService.getInvoiceStatus(this.id()).subscribe({
        // `null` means this document owes no authority anything — a market with no regime, or a
        // document that is not electronic — which the endpoint says plainly instead of with a 404.
        next: (submission) => {
          this.submission.set(submission);
          if (submission) this.loadRejection();
          if (submission) this.loadDelivery();
          if (submission) this.loadCustomerAnswer();
        },
        error: () => this.submission.set(null),
    });
  }

  // ── Delivery to the buyer's electronic receptor (audit 2026-12-12, N-01) ───────

  /** Where the delivery of the filed document to the buyer stands; null when it has none. */
  readonly delivery = signal<CounterpartyDeliveryView | null>(null);
  readonly deliveryBusy = signal(false);

  loadDelivery(): void {
    this.einvoicingService.getDelivery(this.id()).subscribe({
      next: (delivery) => this.delivery.set(delivery),
      error: () => this.delivery.set(null),
    });
  }

  /** What the buyer answered about the document (QA-16); null while it answered nothing. */
  readonly customerAnswer = signal<CustomerAnswerView | null>(null);

  loadCustomerAnswer(): void {
    this.einvoicingService.getCustomerAnswer(this.id()).subscribe({
      next: (answer) => this.customerAnswer.set(answer),
      error: () => this.customerAnswer.set(null),
    });
  }

  retryDelivery(): void {
    this.deliveryBusy.set(true);
    this.einvoicingService.retryDelivery(this.id()).subscribe({
      next: (delivery) => {
        this.delivery.set(delivery);
        this.deliveryBusy.set(false);
        this.notificationService.showSuccess('invoices.detail.delivery.retried');
      },
      error: (err) => {
        this.deliveryBusy.set(false);
        this.notificationService.showHttpError(err, 'invoices.detail.delivery.retry_failed');
      },
    });
  }

  downloadAcknowledgement(): void {
    this.einvoicingService.downloadAcknowledgement(this.id()).subscribe({
      next: (blob) => saveFile({ blob, fileName: `ARECF-${this.submission()?.fiscalNumber || 'documento'}.xml` }),
      error: () => this.notificationService.showError('invoices.detail.delivery.no_acknowledgement'),
    });
  }

  /** A stored message key is translated; anything else is the counterparty's own words. */
  deliveryMessage(value: string | null): string {
    if (!value) return '';
    const key = value.split(' (')[0];
    return /^einvoicing\.[a-z_.]+$/.test(key) ? this.translate.instant(key) : value;
  }

  // ── A document the authority rejected or never received (N-02, QA-05) ──────────

  /**
   * Where the document stands when the authority holds no valid document for it, with its history;
   * null while unknown, or for a document that never stood that way.
   */
  readonly rejection = signal<InvoiceRejectionState | null>(null);
  /** The authority rejected it. */
  readonly rejectedByAuthority = computed(() => this.rejection()?.cause === 'REJECTED');
  /** The authority never received it: its rules refused it before it was sent, or it was held back. */
  readonly neverReceived = computed(() => this.rejection()?.cause === 'NEVER_DELIVERED');
  /** The reasons its regime refused to build it, each in the reader's words. */
  readonly refusalReasons = computed(() =>
    (this.rejection()?.refusal?.issues ?? this.submission()?.refusal?.issues ?? []).map((issue) => ({
      field: issue.field,
      text: this.translate.instant(issue.messageKey, this.format.localizeParams({ ...(issue.params ?? {}) })) as string,
    })),
  );
  /** The reissue being composed: what may be corrected before the document goes again. */
  readonly reissuing = signal(false);
  readonly reissueReason = signal('');
  readonly reissueTaxId = signal('');
  readonly reissueName = signal('');
  readonly reissueAddress = signal('');
  /** The type the corrected document is issued as; empty keeps the one it has. */
  readonly reissueType = signal('');
  /**
   * The electronic types the corrected invoice may be issued as, other than its own: an E44 that
   * charged ITBIS to a buyer who is a taxpayer goes as an E31, for one. A note's type follows the
   * document it modifies, and offers none.
   */
  readonly reissueTypes = computed(() => {
    const invoice = this.invoice();
    if (!invoice || invoice.type !== 'INVOICE') return [];
    return (this.invoicingContext()?.fiscalDocumentTypes ?? []).filter(
      (option) => option.electronic && option.issuable && option.code !== invoice.fiscalDocumentType,
    );
  });

  loadRejection(): void {
    this.invoicesService.rejection(this.id()).subscribe({
      next: (state) => this.rejection.set(state.cause || state.history.length ? state : null),
      error: () => this.rejection.set(null),
    });
  }

  /** Whether the outbox stopped at a document its regime refuses to build, and waits for a person. */
  refusedByRules(submission: FiscalSubmissionView): boolean {
    return submission.status === 'ERROR' && submission.lastError === 'einvoicing.document_refused_by_regime_rules';
  }

  /**
   * The hint under the status, saying what happens next as it is: a refused document is not
   * «retried automatically» (QA-05), one the outbox stopped at waits for a person, and one still
   * retried says when (QA-25).
   */
  submissionHint(submission: FiscalSubmissionView): { key: string; params: Record<string, unknown> } {
    const params: Record<string, unknown> = { authority: this.fiscalAuthority() };
    if (this.refusedByRules(submission)) return { key: 'invoices.detail.regime.hint.refused', params };
    if (submission.reviewRequiredAt && STOPPABLE.includes(submission.status)) return { key: 'invoices.detail.regime.hint.review', params };
    if (submission.status === 'ERROR' && submission.nextAttemptAt) {
      return { key: 'invoices.detail.regime.hint.error', params: { ...params, when: this.format.date(submission.nextAttemptAt, 'dateTime') } };
    }
    return { key: `invoices.detail.regime.hint.${submission.status.toLowerCase()}`, params };
  }

  /** This application's notice on the document, in the reader's words; null when it has none (QA-25). */
  submissionNotice(submission: FiscalSubmissionView): { text: string; repeated: string | null } | null {
    const notice = submission.notice;
    if (!notice?.messageKey) return null;
    const localize = (params: Record<string, unknown>) => this.format.localizeParams(params);
    const text = this.translate.instant(notice.messageKey, localize(wordCitedParams(this.translate, notice.params ?? {}, localize))) as string;
    const repeated =
      (notice.occurrences ?? 1) > 1
        ? (this.translate.instant('invoices.detail.regime.notice_repeated', {
            count: notice.occurrences,
            since: this.format.date(notice.since, 'dateTime'),
            at: this.format.date(notice.at, 'dateTime'),
          }) as string)
        : null;
    return { text, repeated };
  }

  openReissue(invoice: Invoice): void {
    this.reissueReason.set('');
    this.reissueTaxId.set(invoice.customerTaxId ?? '');
    this.reissueName.set(invoice.customerName ?? '');
    this.reissueAddress.set(invoice.customerAddress ?? '');
    this.reissueType.set('');
    this.reissuing.set(true);
  }

  closeReissue(): void {
    this.reissuing.set(false);
  }

  /** Send the corrected document: only what changed goes, so an untouched field is not rewritten. */
  confirmReissue(): void {
    const invoice = this.invoice();
    if (!invoice) return;
    const reason = this.reissueReason().trim();
    if (reason.length < 5) {
      this.notificationService.showError('invoices.detail.credit_note_reason_too_short');
      return;
    }
    const changed = <T>(next: T, current: T | null | undefined) => (next !== (current ?? '') ? next : undefined);
    const request = {
      reason,
      customerTaxId: changed(this.reissueTaxId().trim(), invoice.customerTaxId),
      customerName: changed(this.reissueName().trim(), invoice.customerName),
      customerAddress: changed(this.reissueAddress().trim(), invoice.customerAddress),
      documentType: this.reissueType() || undefined,
    };
    const neverReceived = this.neverReceived();
    this.documentBusy.set(true);
    this.invoicesService
      .reissueRejected(invoice.id, Object.fromEntries(Object.entries(request).filter(([, value]) => value !== undefined)) as typeof request)
      .subscribe({
        next: (saved) => {
          this.documentBusy.set(false);
          this.reissuing.set(false);
          this.notificationService.showSuccess(
            neverReceived ? 'invoices.detail.unreceived.reissued' : 'invoices.detail.rejection.reissued',
            { number: saved.fiscalNumber ?? saved.invoiceNumber },
          );
          this.loadInvoice();
        },
        error: (err) => {
          this.documentBusy.set(false);
          // A correction the authority's rules still refuse says why, item by item (QA-05).
          this.notificationService.showHttpError(err, 'invoices.detail.rejection.reissue_failed');
        },
      });
  }

  /**
   * Annul the document the authority rejected — or withdraw, unsent, one it never received
   * (QA-05): its entries reversed, its goods back, its number back to the range where unspent.
   */
  async annulRejected(invoice: Invoice): Promise<void> {
    const withdrawing = this.neverReceived();
    const reason = await this.dialog.prompt({
      title: withdrawing ? 'invoices.detail.unreceived.withdraw_title' : 'invoices.detail.rejection.annul_title',
      message: withdrawing
        ? 'invoices.detail.unreceived.withdraw_message'
        : this.rejection()?.numberReusable
          ? 'invoices.detail.rejection.annul_message_reusable'
          : 'invoices.detail.rejection.annul_message',
      messageParams: { number: invoice.fiscalNumber ?? invoice.invoiceNumber },
      placeholder: 'invoices.detail.credit_note_reason',
      minLength: 5,
      tooShort: 'invoices.detail.credit_note_reason_too_short',
      confirmText: withdrawing ? 'invoices.detail.unreceived.withdraw' : 'invoices.detail.rejection.annul',
      variant: 'danger',
    });
    if (!reason) return;
    this.documentBusy.set(true);
    this.invoicesService.annulRejected(invoice.id, { reason }).subscribe({
      next: () => {
        this.documentBusy.set(false);
        this.notificationService.showSuccess(
          withdrawing ? 'invoices.detail.unreceived.withdrawn' : 'invoices.detail.rejection.annulled',
          { number: invoice.fiscalNumber ?? invoice.invoiceNumber },
        );
        this.loadInvoice();
      },
      error: (err) => {
        this.documentBusy.set(false);
        this.notificationService.showHttpError(err, withdrawing ? 'invoices.detail.unreceived.withdraw_failed' : 'invoices.detail.rejection.annul_failed');
      },
    });
  }

  /** Transmit it now, or ask the authority again about one it already holds. */
  retrySubmission(): void {
    this.documentBusy.set(true);
    this.einvoicingService.submitInvoice(this.id()).subscribe({
        next: (submission) => {
            this.submission.set(submission);
            this.documentBusy.set(false);
            this.notificationService.showSuccess('invoices.detail.document_resent_to_authority');
        },
        error: (err) => {
            this.documentBusy.set(false);
            this.notificationService.showHttpError(err, 'invoices.detail.regime.retry_failed');
        },
    });
  }

  /**
   * A document of unknown fate the authority cannot be asked about (audit 2026-12-13, H-02): a
   * person who checked the authority's portal and found nothing authorizes resending it. Asks for
   * the reason and a fresh re-authentication; the server keeps who and why.
   */
  async authorizeRetransmission(): Promise<void> {
    const submission = this.submission();
    if (!submission || submission.status !== 'UNKNOWN') return;
    const reason = await this.dialog.prompt({
      title: 'invoices.detail.reconcile.authorize_title',
      message: 'invoices.detail.reconcile.authorize_message',
      messageParams: { authority: this.fiscalAuthority() },
      placeholder: 'invoices.detail.reconcile.reason_placeholder',
      minLength: 10,
      tooShort: 'invoices.detail.reconcile.reason_too_short',
      confirmText: 'invoices.detail.reconcile.authorize',
      variant: 'danger',
    });
    if (!reason) return;
    this.reconcile(() => this.einvoicingService.authorizeRetransmission(submission.id, reason));
  }

  /** The handle the authority's portal shows for this document, recorded by hand and confirmed with the authority. */
  async recordAuthorityHandle(): Promise<void> {
    const submission = this.submission();
    if (!submission || submission.status !== 'UNKNOWN') return;
    const trackingId = await this.dialog.prompt({
      title: 'invoices.detail.reconcile.handle_title',
      message: 'invoices.detail.reconcile.handle_message',
      messageParams: { authority: this.fiscalAuthority() },
      placeholder: 'invoices.detail.reconcile.handle_placeholder',
      minLength: 1,
      confirmText: 'common.continue',
    });
    if (!trackingId) return;
    const reason = await this.dialog.prompt({
      title: 'invoices.detail.reconcile.handle_title',
      message: 'invoices.detail.reconcile.handle_reason_message',
      messageParams: { trackingId: trackingId.trim() },
      placeholder: 'invoices.detail.reconcile.reason_placeholder',
      minLength: 10,
      tooShort: 'invoices.detail.reconcile.reason_too_short',
      confirmText: 'invoices.detail.reconcile.record_handle',
    });
    if (!reason) return;
    this.reconcile(() => this.einvoicingService.recordAuthorityHandle(submission.id, trackingId.trim(), reason));
  }

  private reconcile(action: () => Observable<FiscalSubmissionView>): void {
    this.documentBusy.set(true);
    this.stepUp.requireStepUp(StepUpScope.RECONCILE_FISCAL_DOCUMENT, this.viewContainerRef, action).subscribe({
      next: (submission) => {
        this.submission.set(submission);
        this.documentBusy.set(false);
        this.notificationService.showSuccess('invoices.detail.reconcile.done');
      },
      error: (err) => {
        this.documentBusy.set(false);
        this.notificationService.showHttpError(err, 'invoices.detail.reconcile.failed');
      },
      complete: () => this.documentBusy.set(false),
    });
  }

  downloadSubmissionXml(): void {
    this.einvoicingService.downloadXml(this.id()).subscribe({
        next: (blob) =>
            saveFile({ blob, fileName: `${this.submission()?.fiscalNumber || this.invoice()?.invoiceNumber || 'documento'}.xml` }),
        error: () => this.notificationService.showError('invoices.detail.no_signed_xml_available'),
    });
  }

  /**
   * What the authority's verdict MEANS, as a tone.
   *
   * The badge used to take `status.toLowerCase()` as its CSS class — `accepted`, `rejected`,
   * `contingency` — none of which this page's stylesheet defined. So every state rendered in the
   * same default grey, including REJECTED: the one state on this screen that needs somebody to do
   * something showed the same as the one that needs nobody.
   */
  protected readonly submissionTone = submissionTone;

  /**
   * Previous / next across the tenant's documents.
   *
   * It used to download EVERY invoice of the tenant, sort them client-side and read the neighbours
   * out of the array — a full-table request on each document opened. One page of fifty, ordered by
   * the server, gives the same navigation for a fraction of the cost.
   */
  loadNavigation(): void {
    this.invoicesService.getInvoices({ limit: 50 }).subscribe((result) => {
      const ids = result.items.map((invoice) => invoice.id);
      const index = ids.indexOf(this.id());
      if (index < 0) {
        this.navigationIds.set(null);
        return;
      }
      this.navigationIds.set({
        first: ids[0],
        // None at the ends: the arrows used to «go» to the same invoice (QA R3-B04).
        prev: ids[index - 1] ?? null,
        next: ids[index + 1] ?? null,
        last: ids[ids.length - 1],
      });
    });
  }

  handleNavigate(direction: 'first' | 'prev' | 'next' | 'last'): void {
    const nav = this.navigationIds();
    if (nav && nav[direction]) {
        this.router.navigate(['/invoices', nav[direction]]);
    }
  }
  
  /**
   * Print the fiscal representation, not the application.
   *
   * `window.print()` printed the whole shell around the document: rail, tabs and toolbar. The
   * server renders the same representation the PDF uses (`/invoices/:id/print`). It is printed
   * from a sandboxed frame of its own (`printDocument`), where nothing it carries can run, and
   * no pop-up blocker stands in the way.
   */
  printInvoice(): void {
    const invoice = this.invoice();
    if (!invoice) return;
    this.invoicesService.printableHtml(invoice.id).subscribe({
      next: (html) => void printDocument(html).catch(() => this.notificationService.showError('invoices.detail.print_failed')),
      error: (err) => this.notificationService.showHttpError(err, 'invoices.detail.print_failed'),
    });
  }

  /** True while a send is in flight; a second request waits for the first. */
  readonly sendingEmail = signal(false);

  /** The send dialog: to whom, and a personal note the assistant can draft. */
  readonly isEmailOpen = signal(false);
  // The note is the assistant's: the permission, and a plan that includes it (`ai_assistant`).
  readonly canComposeEmail = computed(() => this.auth.hasPermissions(['ai_copilot:use']) && this.auth.hasFeature('ai_assistant'));

  /** Send the document to the customer, with its PDF attached. */
  emailInvoice(): void {
    const invoice = this.invoice();
    if (!invoice || this.sendingEmail()) return;
    if (invoice.status === 'Draft') {
      this.notificationService.showError('invoices.draft_cannot_be_sent');
      return;
    }
    this.isEmailOpen.set(true);
  }

  sendEmail(body: { to?: string; message?: string }): void {
    const invoice = this.invoice();
    if (!invoice || this.sendingEmail()) return;
    // The PDF is rendered before the message is queued, which can take several seconds. With
    // nothing on screen meanwhile, the confirmation arrived after the reader had moved on and the
    // send looked like it had done nothing (QA M6) — and a second click sent it twice.
    this.sendingEmail.set(true);
    this.notificationService.showInfo('invoices.detail.email_sending');
    this.invoicesService
      .sendInvoice(invoice.id, body)
      .pipe(finalize(() => this.sendingEmail.set(false)))
      .subscribe({
        next: (result) => {
          this.isEmailOpen.set(false);
          this.notificationService.showSuccess('invoices.detail.email_queued', { to: result.to });
        },
        error: (err) => this.notificationService.showHttpError(err, 'invoices.detail.email_failed'),
      });
  }

  /** The search box over the lines — what the toolbar's magnifier means on a document. */
  focusLineSearch(): void {
    this.activeTab.set('content');
    queueMicrotask(() => this.lineSearch?.nativeElement.focus());
  }

  /** "Parametrizaciones": the fiscal and numbering settings this document follows. */
  openInvoicingSettings(): void {
    void this.router.navigate([], { fragment: 'settings/fiscal' });
  }

  async openHelp(): Promise<void> {
    await this.dialog.alert({
      title: 'invoices.detail.help_title',
      message: this.translate.instant('invoices.detail.help_body'),
    });
  }

  handleExport(format: 'pdf' | 'excel'): void {
    if (format === 'pdf') {
      this.downloadPdf();
    } else {
      void this.downloadExcel();
    }
  }

  /**
   * The document's lines as a spreadsheet — the export an accountant actually reconciles from.
   * It announced "coming soon" (QA A-09); `exceljs` was already a dependency.
   */
  private async downloadExcel(): Promise<void> {
    const invoice = this.invoice();
    if (!invoice) return;
    const { Workbook } = await import('exceljs');
    const workbook = new Workbook();
    const sheet = workbook.addWorksheet(exportBaseName(invoice).slice(0, 31));
    const t = (key: string) => this.translate.instant(key);
    // Who, what and when first: a sheet of bare lines could not be filed, matched to a payment or
    // handed to an accountant without the document it came from.
    const header: Array<[string, string | number]> = [
      [t('invoices.detail.fiscal_number'), invoice.fiscalNumber ?? '—'],
      [t('invoices.list.invoice_number'), invoice.invoiceNumber],
      [t('invoices.detail.bill'), invoice.customerName],
      [t('invoices.detail.customer_tax_id'), invoice.customerTaxId ?? '—'],
      [t('invoices.detail.date'), String(invoice.issueDate).slice(0, 10)],
      [t('invoices.detail.due'), String(invoice.dueDate).slice(0, 10)],
      [t('invoices.detail.currency'), invoice.currencyCode],
    ];
    for (const [label, value] of header) {
      sheet.addRow([label, value]).getCell(1).font = { bold: true };
    }
    sheet.addRow([]);
    const columns = sheet.addRow([t('invoices.detail.description'), t('invoices.detail.qty'), t('invoices.detail.price'), t('invoices.detail.tax'), t('invoices.detail.total')]);
    columns.font = { bold: true };
    for (const line of invoice.lineItems ?? []) {
      sheet.addRow([
        line.description,
        Number(line.quantity),
        Number(line.price),
        Number(line.taxAmount ?? 0),
        Number(line.lineSubtotal ?? 0) + Number(line.taxAmount ?? 0),
      ]);
    }
    sheet.addRow([]);
    sheet.addRow([t('invoices.detail.subtotal'), '', '', '', Number(invoice.subtotal)]);
    sheet.addRow([t('invoices.detail.tax'), '', '', '', Number(invoice.tax)]);
    sheet.addRow([t('invoices.detail.total'), '', '', '', Number(invoice.total)]).font = { bold: true };
    sheet.columns.forEach((column, index) => (column.width = index === 0 ? 48 : 16));
    const buffer = await workbook.xlsx.writeBuffer();
    saveFile({
      blob: new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      fileName: `${exportBaseName(invoice)}.xlsx`,
    });
  }

  downloadPdf(): void {
    const invoice = this.invoice();
    this.invoicesService.downloadInvoicePdf(this.id()).subscribe({
      next: (blob) => saveFile({ blob, fileName: `${invoice ? exportBaseName(invoice) : 'invoice'}.pdf` }),
      error: () => {
        this.notificationService.showError('invoices.detail.invoice_pdf_could_not_downloaded');
      }
    });
  }

  /** A draft is edited in the screen it was composed in; issued documents are corrected by note. */
  editDraft(): void {
    const invoice = this.invoice();
    if (!invoice || invoice.status !== 'Draft') return;
    void this.router.navigate(['/invoices', invoice.id, 'edit']);
  }

  /**
   * "Copiar de" only makes sense on a draft: it pulls another document's lines into this one.
   *
   * It opened `/invoices/new` with a `replaceDraft` parameter nothing read, so saving created a
   * second document beside the draft. It opens this draft's edit screen with the picker instead,
   * and saving replaces the draft.
   */
  handleCopyFrom(): void {
    const invoice = this.invoice();
    if (!invoice || invoice.status !== 'Draft') return;
    void this.router.navigate(['/invoices', invoice.id, 'edit'], { queryParams: { pickSource: 1 } });
  }

  handleCopyTo(): void {
    this.notificationService.showInfo('invoices.detail.copying_current_document_into_new_draft');
    // Lógica para navegar a /new con el ID actual como base
    this.router.navigate(['/invoices/new'], { queryParams: { copyFrom: this.id() } });
  }

  goBack(): void {
    this.location.back();
  }

  goForward(): void {
    this.location.forward();
  }

  /**
   * Ask the server what issuing would do, and show it before doing it.
   *
   * The preview runs the real transition and rolls it back, so what appears here is not a guess:
   * it is the journal entry that will be posted, the fiscal number that will be consumed and the
   * stock that will move. An accountant who sees that before pressing the button is accepting
   * responsibility for numbers they have actually read.
   */
  previewIssue(): void {
    const invoice = this.invoice();
    if (!invoice) return;
    this.previewBusy.set(true);
    this.invoicesService.previewIssue(invoice.id).subscribe({
      next: (preview) => {
        this.previewBusy.set(false);
        this.issuePreview.set(preview);
      },
      error: (err) => {
        this.previewBusy.set(false);
        this.notificationService.showHttpError(err, 'errors.issue_document');
      },
    });
  }

  dismissPreview(): void {
    this.issuePreview.set(null);
  }

  /**
   * Escape closes the issue preview.
   *
   * The dialog could only be dismissed by clicking — the backdrop or the Cancel button — so a
   * keyboard user who opened it had no way out of it, on the screen that asks them to confirm
   * issuing a fiscal document.
   */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.issuePreview()) this.dismissPreview();
  }

  /** Issue a draft: assigns the e-NCF, posts the ledger entry and transmits the comprobante. */
  issue(): void {
    const invoice = this.invoice();
    if (!invoice) return;
    this.issuePreview.set(null);
    this.documentBusy.set(true);
    this.invoicesService.issue(invoice.id).subscribe({
      next: (issued) => {
        this.documentBusy.set(false);
        this.notificationService.showSuccess('invoices.detail.document_issued', {
          number: issued.fiscalNumber ?? issued.invoiceNumber,
        });
        this.loadInvoice();
      },
      error: (err) => {
        this.documentBusy.set(false);
        this.notificationService.showHttpError(err, 'errors.issue_document');
      },
    });
  }

  /** Discard a draft. It consumed no fiscal numbering, so nothing has to be declared. */
  async discardDraft(): Promise<void> {
    const invoice = this.invoice();
    if (!invoice) return;
    const confirmed = await this.dialog.confirm({
      title: 'dialog.delete_invoice_draft.title',
      message: 'dialog.delete_invoice_draft.message',
      messageParams: { number: invoice.invoiceNumber },
      confirmText: 'common.delete',
      variant: 'danger',
    });
    if (!confirmed) return;

    this.invoicesService.discardDraft(invoice.id).subscribe({
      next: () => {
        this.notificationService.showSuccess('invoices.detail.draft_deleted');
        this.router.navigate(['/invoices']);
      },
      error: (err) =>
        this.notificationService.showHttpError(err, 'errors.delete_draft'),
    });
  }

  /** Whether the document can still be corrected: issued, not a note itself, not fully credited. */
  /** Whether «Registrar cobro» applies: an issued invoice that still has something owed. */
  canCollect(invoice: Invoice): boolean {
    return (
      invoice.type === 'INVOICE' &&
      ['Pending', 'Partially Paid'].includes(invoice.status) &&
      Number(invoice.balance ?? 0) > 0
    );
  }

  /** Runs a toolbar action on the invoice on screen, once it has loaded; before that, does nothing. */
  private withInvoice(action: (invoice: Invoice) => void): void {
    const invoice = this.invoice();
    if (invoice) action(invoice);
  }

  /**
   * Opens a receipt for this invoice with the customer, the invoice and its balance already filled
   * in (QA C-03): collecting used to require finding the receipts page, whose «New» button did
   * nothing, and pressing the invoice by hand.
   */
  collect(invoice: Invoice): void {
    void this.router.navigate(['/customer-receipts/new'], {
      queryParams: { customerId: invoice.customerId, invoiceId: invoice.id },
    });
  }

  canCredit(invoice: Invoice): boolean {
    return (
      invoice.type === 'INVOICE' &&
      !['Draft', 'Void', 'Credit Note'].includes(invoice.status) &&
      !this.standsUnreceived() &&
      Number(invoice.creditedTotal ?? 0) < Number(invoice.total ?? 0)
    );
  }

  /**
   * The authority rejected the document (QA-03), or never received it (QA-05), and it has not been
   * reissued: it is not valid, and takes no note — what it needs is the reissue, the annulment or
   * the withdrawal its card offers. The server refuses such a note too; the screen does not offer it.
   */
  readonly standsUnreceived = computed(() => !!this.rejection()?.cause);

  /** The partial credit note being composed: line id → quantity to credit. */
  readonly crediting = signal(false);
  readonly creditQuantities = signal<Record<string, number>>({});
  readonly creditReason = signal('');

  /** What can still be credited on each line. */
  creditable(line: { quantity: number; creditedQuantity?: number }): number {
    return Math.max(Number(line.quantity) - Number(line.creditedQuantity ?? 0), 0);
  }

  /**
   * A partial correction: which lines, how much of each, and why.
   *
   * It used a native `prompt()` with a Spanish sentence written in the code, credited the whole
   * balance whatever was meant, and was not reachable from the screen at all (QA A-09).
   */
  createCreditNote(): void {
    this.creditQuantities.set({});
    this.creditReason.set('');
    this.creditAdjustmentReason.set('GOODS_RETURN');
    this.crediting.set(true);
  }

  /**
   * Why the credit note is issued, in the product's own terms — the same taxonomy a debit note
   * carries, and each market writes its authority's code for it. It used to be the Dominican
   * `CodigoModificacion`, which no screen could offer and no other market could read, so the server
   * derived it from the amount credited.
   */
  readonly creditReasons: readonly CreditNoteReason[] = CREDIT_NOTE_REASONS;
  readonly creditAdjustmentReason = signal<CreditNoteReason>('GOODS_RETURN');

  setCreditAdjustmentReason(reason: CreditNoteReason): void {
    this.creditAdjustmentReason.set(reason);
  }

  /** `ANNULMENT` → `invoices.adjustment_reason.annulment`: one key family for either note. */
  reasonKey(reason: AdjustmentReason): string {
    return `invoices.adjustment_reason.${reason.toLowerCase()}`;
  }

  setCreditQuantity(lineId: string, value: string): void {
    this.creditQuantities.update((current) => ({ ...current, [lineId]: Math.max(Number(value) || 0, 0) }));
  }

  cancelCredit(): void {
    this.crediting.set(false);
  }

  confirmCredit(): void {
    const invoice = this.invoice();
    if (!invoice) return;
    const reason = this.creditReason().trim();
    if (reason.length < 5) {
      this.notificationService.showError('invoices.detail.credit_note_reason_too_short');
      return;
    }
    const items = Object.entries(this.creditQuantities())
      .filter(([, quantity]) => quantity > 0)
      .map(([lineId, quantity]) => ({ lineId, quantity }));
    if (items.length === 0) {
      this.notificationService.showError('invoices.detail.credit_note_no_lines');
      return;
    }
    for (const item of items) {
      const line = invoice.lineItems.find((candidate) => candidate.id === item.lineId);
      if (line && item.quantity - this.creditable(line) > 0.000001) {
        this.notificationService.showError('invoices.detail.credit_note_exceeds', { description: line.description });
        return;
      }
    }
    this.crediting.set(false);
    this.issueCredit(invoice.id, { adjustmentReason: this.creditAdjustmentReason(), reason, items });
  }

  // ── Cancellation, the way the invoice's market allows (FAC-INV-05) ─────────────

  /** The cancellation being composed: the market's route and, where it keeps one, its reasons. */
  readonly cancelling = signal<CancellationOptions | null>(null);
  readonly cancelReason = signal('');
  readonly cancelReasonCode = signal('');

  /**
   * «Anular» asks the server how this market cancels this document and does exactly that: a void
   * for a commercial document, an annulment with the authority's reason where it keeps a catalogue,
   * and — where the authority only accepts a credit note, or registers cancellations itself — it
   * says so and offers the full credit note. It used to issue a full credit note everywhere.
   */
  voidInvoice(invoice: Invoice): void {
    // The authority rejected it or never received it: it is annulled, or withdrawn, from its card —
    // not reversed by a credit note citing a document the authority does not hold (QA-05).
    if (this.standsUnreceived()) {
      void this.annulRejected(invoice);
      return;
    }
    this.invoicesService.cancellationOptions(invoice.id).subscribe({
      next: async (options) => {
        if (options.cancellable) {
          this.cancelReason.set('');
          this.cancelReasonCode.set('');
          this.cancelling.set(options);
          return;
        }
        const reversible = options.route === 'CREDIT_NOTE_ONLY' || options.route === 'AUTHORITY_EVENT' || options.blockedBy === 'invoices.cancellation_only_untouched';
        if (!reversible || !options.blockedBy) {
          this.notificationService.showError(options.blockedBy ?? 'errors.issue_credit_note', { authority: options.authority });
          return;
        }
        const reason = await this.dialog.prompt({
          title: 'invoices.detail.void_title',
          message: options.blockedBy,
          messageParams: { authority: options.authority, number: invoice.fiscalNumber ?? invoice.invoiceNumber },
          placeholder: 'invoices.detail.credit_note_reason',
          minLength: 5,
          tooShort: 'invoices.detail.credit_note_reason_too_short',
          confirmText: 'invoices.detail.void_with_credit_note',
          variant: 'danger',
        });
        if (reason) this.issueCredit(invoice.id, { reason });
      },
      error: (err) => this.notificationService.showHttpError(err, 'invoices.detail.cancel_failed'),
    });
  }

  closeCancel(): void {
    this.cancelling.set(null);
  }

  confirmCancel(): void {
    const invoice = this.invoice();
    const options = this.cancelling();
    if (!invoice || !options) return;
    const reason = this.cancelReason().trim();
    if (reason.length < 5) {
      this.notificationService.showError('invoices.detail.credit_note_reason_too_short');
      return;
    }
    if (options.route === 'REPORT' && !this.cancelReasonCode()) {
      this.notificationService.showError('invoices.cancellation_reason_code_required');
      return;
    }
    this.documentBusy.set(true);
    this.invoicesService
      .cancelInvoice(invoice.id, { reason, ...(options.route === 'REPORT' ? { reasonCode: this.cancelReasonCode() } : {}) })
      .subscribe({
        next: () => {
          this.documentBusy.set(false);
          this.cancelling.set(null);
          this.notificationService.showSuccess('invoices.detail.cancelled', { number: invoice.fiscalNumber ?? invoice.invoiceNumber });
          this.loadInvoice();
        },
        error: (err) => {
          this.documentBusy.set(false);
          this.notificationService.showHttpError(err, 'invoices.detail.cancel_failed');
        },
      });
  }

  // ── Debit notes (FAC-INV-05) ─────────────────────────────────────────────────

  readonly debitReasons: readonly DebitNoteReason[] = DEBIT_NOTE_REASONS;
  /** The market's invoicing context: what it supports, and which types the company can issue now. */
  private readonly invoicingContext = toSignal(this.invoicesService.context(), { initialValue: null });
  readonly debitNotesSupported = computed(() => this.invoicingContext()?.debitNotes === true);
  readonly debiting = signal(false);
  readonly debitReason = signal<DebitNoteReason>('LATE_PAYMENT_INTEREST');
  readonly debitDescription = signal('');
  readonly debitLines = signal<DebitNoteRequest['lines']>([]);

  canDebit(invoice: Invoice): boolean {
    // Nobody owes a delivery free of charge, so nothing can be added to what they owe (F-07).
    return this.debitNotesSupported() && invoice.type === 'INVOICE' && invoice.consideration !== 'GRATUITOUS'
      && !['Draft', 'Void', 'Credit Note'].includes(invoice.status) && !this.standsUnreceived();
  }

  /** Each correction under the permission the server checks for it: void for credits, create for debits. */
  readonly mayCredit = computed(() => this.auth.hasPermissions(['invoices:void']));
  readonly mayDebit = computed(() => this.auth.hasPermissions(['invoices:create']));

  /**
   * A charge added to the invoice. Each charge states its tax treatment and whether it is a
   * service: interest bears VAT in some markets and not in others, and the screen proposes rather
   * than decides — a price increase repeats the invoice's goods, a charge defaults to a service.
   */
  startDebitNote(): void {
    this.debitReason.set('LATE_PAYMENT_INTEREST');
    this.debitDescription.set('');
    this.debitLines.set([this.blankDebitLine('LATE_PAYMENT_INTEREST')]);
    this.debiting.set(true);
  }

  setDebitReason(reason: DebitNoteReason): void {
    this.debitReason.set(reason);
    this.debitLines.update((lines) => lines.map((line) => ({ ...line, isService: reason !== 'PRICE_INCREASE' })));
  }

  addDebitLine(): void {
    this.debitLines.update((lines) => [...lines, this.blankDebitLine(this.debitReason())]);
  }

  removeDebitLine(index: number): void {
    this.debitLines.update((lines) => lines.filter((_, i) => i !== index));
  }

  patchDebitLine(index: number, patch: Partial<DebitNoteRequest['lines'][number]>): void {
    this.debitLines.update((lines) => lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  cancelDebit(): void {
    this.debiting.set(false);
  }

  confirmDebit(): void {
    const invoice = this.invoice();
    if (!invoice) return;
    const description = this.debitDescription().trim();
    const lines = this.debitLines().filter((line) => line.description.trim() && line.quantity > 0 && line.unitPrice > 0);
    if (description.length < 3 || lines.length === 0) {
      this.notificationService.showError('invoices.detail.debit_note_incomplete');
      return;
    }
    this.documentBusy.set(true);
    this.invoicesService.createDebitNote(invoice.id, { reason: this.debitReason(), description, lines }).subscribe({
      next: (note) => {
        this.documentBusy.set(false);
        this.debiting.set(false);
        this.notificationService.showSuccess('invoices.detail.debit_note_issued', { number: note.fiscalNumber ?? note.invoiceNumber });
        this.loadInvoice();
      },
      error: (err) => {
        this.documentBusy.set(false);
        this.notificationService.showHttpError(err, 'invoices.detail.debit_note_failed');
      },
    });
  }

  private blankDebitLine(reason: DebitNoteReason): DebitNoteRequest['lines'][number] {
    return { description: '', quantity: 1, unitPrice: 0, taxTreatment: 'TAXED', isService: reason !== 'PRICE_INCREASE' };
  }

  private issueCredit(invoiceId: string, request: CreditNoteRequest): void {
    this.documentBusy.set(true);
    this.invoicesService.createCreditNote(invoiceId, request).subscribe({
      next: (note) => {
        this.documentBusy.set(false);
        this.notificationService.showSuccess('invoices.detail.credit_note_issued', {
          number: note.fiscalNumber ?? note.invoiceNumber,
        });
        this.loadInvoice();
      },
      error: (err) => {
        this.documentBusy.set(false);
        this.notificationService.showHttpError(err, 'errors.issue_credit_note');
      },
    });
  }
}

/**
 * One file name for every export of a document: its fiscal number once it has one, its internal
 * number before. The PDF and the Word file were named `factura-FAC-…` in Spanish whatever the
 * reader's language, and the spreadsheet by the fiscal number, so three exports of one invoice
 * sorted apart in a folder.
 */
export function exportBaseName(invoice: { fiscalNumber?: string | null; invoiceNumber: string }): string {
  return (invoice.fiscalNumber || invoice.invoiceNumber).replace(/[^A-Za-z0-9._-]+/g, '-');
}
