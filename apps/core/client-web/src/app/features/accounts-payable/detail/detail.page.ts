import { handleDocumentIntents } from '../../../core/navigation/document-intent.service';
import {
  Component,
  ChangeDetectionStrategy,
  computed,
  DestroyRef,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ChevronLeft, LucideAngularModule } from 'lucide-angular';
import { TranslateService } from '@ngx-translate/core';
import { combineLatest, EMPTY, forkJoin, of, Subject } from 'rxjs';
import { catchError, startWith, switchMap } from 'rxjs/operators';

import {
  AccountsPayableService,
  VendorBill,
  VendorDebitNoteRow,
  VendorPayment,
} from '../../../core/services/accounts-payable';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { DialogService } from '../../../core/services/dialog.service';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { DocumentShellComponent, DocumentTone } from '../../../shared/components/gestures';
import { VxOptionCodePipe } from '../../../shared/components/fiscal-fields';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { refreshWhenStale } from '../../../core/data/data-version.service';
import { AiProvenanceBadgeComponent } from '../../ai/provenance/ai-provenance-badge.component';
import { CapitalizationSource, FixedAssetsService } from '../../accounting/data/fixed-assets.service';
import { VxLocalizedNamePipe } from '@virtex/shared/ui-i18n';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { ActionBarComponent, injectDocumentActions } from '../../../shared/components/action-bar';
import { MenuItem } from '../../../shared/components/context-menu';
import { AuthService } from '../../../core/services/auth';
import { VendorBillAction, vendorBillActions } from '../data/vendor-bill.actions';
import { SelfIssuedDocumentComponent } from './self-issued-document.component';
import { roundTyped } from '@virtex/shared/money';
import { isOwedBill } from '@virtex/shared/types';
import { VxDueDateComponent } from '../../../shared/components/date';

/** The number typed is of a document the company issues, electronic or on paper: only the person knows where it came from. */
const OWN_DOCUMENT_REFUSALS: ReadonlySet<string> = new Set(['accounts_payable.self_issued_document_typed', 'accounts_payable.self_issued_document_on_paper']);

/**
 * A supplier bill, in full.
 *
 * ## What was here
 *
 * A header printing `billNumber` and `vendorName` — neither of which the API has ever returned —
 * and, where the lines belong, a paragraph reading "this section will be implemented here". So the
 * page showed a blank title, a blank supplier, blank dates, and no lines: everything a person opens
 * a bill to look at.
 *
 * It now shows what the document actually holds, including the fiscal breakdown the ledger entry is
 * built from and the payments applied against it, and it can submit for approval as well as annul —
 * the submit route existed on the server with nothing calling it.
 */
@Component({
  selector: 'app-vendor-bill-detail-page',
  standalone: true,
  imports: [ActionBarComponent, SelfIssuedDocumentComponent, NonePipe, AiProvenanceBadgeComponent, RouterLink, LucideAngularModule, TranslateModule, VxLocalizedNamePipe, ...FORMAT_PIPES, DocumentShellComponent, HasPermissionDirective, VxOptionCodePipe, VxDueDateComponent],
  templateUrl: './detail.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorBillDetailPage implements OnInit {
  protected readonly isOwedBill = isOwedBill;
  /**
   * What a list row's menu asked of this document (QA R3-B08): the same methods its own buttons
   * run, once it has loaded, and only while its own rules still allow them.
   */
  private readonly documentIntents = handleDocumentIntents({
    route: () => (this.bill()?.id ? `/accounts-payable/${this.bill()!.id}` : null),
    ready: () => !!this.bill(),
    actions: injectDocumentActions(() => this.actions()),
  });

  protected readonly BackIcon = ChevronLeft;

  private readonly auth = inject(AuthService);
  private readonly consequences = inject(ConsequencesService);
  private readonly dialog = inject(DialogService);
  /** What this company's market asks about a purchase (QA C-06): declared by the market, not here. */
  private readonly countryPack = inject(CountryPackService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly accountsPayable = inject(AccountsPayableService);
  private readonly notifications = inject(NotificationService);
  /** Optional: the page is also reachable through the router outlet, where there is no tab. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  readonly bill = signal<VendorBill | null>(null);
  /**
   * What this bill debited to fixed-asset accounts and nobody registered as an asset yet (FINB-15):
   * each one, a «register as a fixed asset» that opens the asset's form on it.
   */
  readonly fixedAssetSources = signal<CapitalizationSource[]>([]);
  private readonly fixedAssets = inject(FixedAssetsService);
  readonly payments = signal<VendorPayment[]>([]);
  readonly debitNotes = signal<VendorDebitNoteRow[]>([]);
  /** Payments still standing: a voided one gave back everything it settled. */
  readonly livePayments = computed(() => this.payments().filter((payment) => payment.paymentBatch?.status !== 'VOID'));
  /** What can be done with the bill: declared once, for its bar and for its row in the list. */
  protected readonly actions = computed<MenuItem[]>(() => {
    const bill = this.bill();
    if (!bill) return [];
    const viewer = { userId: this.auth.currentUser()?.id ?? null, hasPayments: this.livePayments().length > 0 };
    return vendorBillActions(bill, viewer, (action) => this.runAction(action));
  });

  private runAction(action: VendorBillAction): void {
    const id = this.bill()!.id;
    const steps: Record<VendorBillAction, () => unknown> = {
      edit: () => this.router.navigate(['/accounts-payable', id, 'edit']),
      submit: () => this.submitForApproval(),
      'release-hold': () => this.releaseMatchHold(),
      pay: () => this.router.navigate(['/accounts-payable/payments/new'], { queryParams: { billId: id } }),
      'debit-note': () => this.router.navigate(['/accounts-payable/debit-notes/new'], { queryParams: { billId: id } }),
      'record-supplier-document': () => this.recordSupplierDocument(),
      void: () => this.voidBill(),
    };
    void steps[action]();
  }

  readonly isLoading = signal(true);
  readonly errorKey = signal<string | null>(null);

  /** The bill's tax was said line by line, not as one figure. */
  readonly hasLineRates = computed(() => (this.bill()?.lines ?? []).some((line) => line.taxRate !== null && line.taxRate !== undefined));

  /**
   * What the market's authority asks about this purchase, answer by answer: the label it declares
   * and what the bill states, or nothing where it states nothing.
   *
   * A purchase the authority wants classified and that nobody classified cannot be filed, and the
   * return says so by name rather than filing a guess — so the answer is given here, at month end,
   * by whoever reconciles the return.
   */
  readonly fiscalAnswers = computed(() => {
    const recorded = this.bill()?.fiscalAttributes ?? {};
    return this.countryPack.purchaseFiscalFields().map((field) => {
      const code = recorded[field.key] ?? null;
      const option = field.options.find((entry) => entry.code === code);
      return {
        key: field.key,
        labelKey: field.labelKey,
        label: field.label,
        required: field.required,
        code,
        hideCodes: field.hideCodes,
        optionLabelKey: option?.labelKey ?? null,
        optionLabel: option?.label ?? code,
      };
    });
  });

  /** A purchase this market's authority wants classified, and nobody has. */
  readonly needsFiscalAnswer = computed(
    () => !!this.bill() && this.fiscalAnswers().some((answer) => answer.required && !answer.code),
  );

  /** The questions still unanswered, to put in front of whoever is reconciling the return. */
  readonly unansweredFields = computed(() => {
    const recorded = this.bill()?.fiscalAttributes ?? {};
    return this.countryPack.purchaseFiscalFields().filter((field) => field.type === 'select' && !recorded[field.key]);
  });
  readonly withheldTotal = computed(() => {
    const bill = this.bill();
    if (!bill) return 0;
    return round2(bill.taxWithheld + bill.incomeTaxWithheld);
  });

  readonly hasFiscalDetail = computed(() => {
    const bill = this.bill();
    if (!bill) return false;
    return (
      bill.taxAmount > 0 ||
      !!bill.withholdingOverrideReason ||
      bill.taxWithheld > 0 ||
      bill.incomeTaxWithheld > 0 ||
      bill.taxToCost > 0 ||
      bill.taxProportional > 0 ||
      bill.exciseAmount > 0 ||
      bill.otherTaxes > 0 ||
      bill.serviceCharge > 0
    );
  });

  ngOnInit(): void {
    this.follow();
  }

  /** Asks for the bill on screen again. */
  private readonly again = new Subject<void>();
  private readonly destroyed = inject(DestroyRef);

  /** Read-only: a payment or a debit note from another tab updates the bill on return (QA M-06). */
  private readonly refresh = refreshWhenStale(() => this.load());

  /** A posted bill's purchases still waiting to be registered as fixed assets; none for someone who cannot see them. */
  private loadFixedAssetSources(bill: VendorBill): void {
    if (!bill.journalEntryId) {
      this.fixedAssetSources.set([]);
      return;
    }
    this.fixedAssets
      .capitalizationSources({ vendorBillId: bill.id, pageSize: 50 })
      .pipe(catchError(() => of({ rows: [] as CapitalizationSource[] })))
      .subscribe((page) => this.fixedAssetSources.set(page.rows));
  }

  /** The new asset's form, opened on what of this bill is waiting to be registered. */
  fixedAssetParams(source: CapitalizationSource, bill: VendorBill): Record<string, string> {
    const product = bill.lines?.find((line) => line.expenseAccountId === source.accountId)?.product;
    return {
      sourceKind: 'VENDOR_BILL',
      sourceId: bill.id,
      sourceAccountId: source.accountId,
      cost: String(source.available),
      date: source.date,
      ...(product ? { name: product } : {}),
    };
  }

  reload(): void {
    this.load();
  }

  private load(): void {
    this.again.next();
  }

  /**
   * The bill the address names, and again whenever one is asked for. The address is followed once:
   * following it on each reload left a watcher more after every action, all reading the next bill.
   * A bill that cannot be read says so and leaves the page able to read another.
   */
  private follow(): void {
    combineLatest([this.route.paramMap, this.again.pipe(startWith(undefined))])
      .pipe(
        switchMap(([params]) => {
          const id = params.get('id');
          if (!id) {
            this.handleError('accounts_payable.detail.bill_not_found');
            return EMPTY;
          }
          this.isLoading.set(true);
          return forkJoin({
            bill: this.accountsPayable.getVendorBillById(id),
            // A bill with payments cannot be annulled, and the payments are worth seeing anyway.
            // A failure here must not take the whole page down with it.
            payments: this.accountsPayable
              .listPayments(id)
              .pipe(catchError(() => of([] as VendorPayment[]))),
            debitNotes: this.accountsPayable
              .debitNotes({ vendorBillId: id, limit: 200 })
              .pipe(catchError(() => of({ items: [] as VendorDebitNoteRow[] }))),
          }).pipe(
            catchError(() => {
              this.handleError('accounts_payable.detail.supplier_bill_could_not_loaded');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroyed),
      )
      .subscribe(({ bill, payments, debitNotes }) => {
        this.debitNotes.set(debitNotes.items);
        this.bill.set(bill);
        this.loadFixedAssetSources(bill);
        //  Ya se conoce el NCF: la pestaña deja de llamarse por el UUID de la ruta.
        this.tab?.setTitle(this.documentTitle(bill));
        this.payments.set(payments);
        this.errorKey.set(null);
        this.isLoading.set(false);
      });
  }

  async submitForApproval(): Promise<void> {
    const bill = this.bill();
    if (!bill) return;
    const { id } = bill;

    const consent = await this.consequences.ask('submit_supplier_bill', { number: this.numberOf(bill) });
    if (!consent) return;

    this.isLoading.set(true);
    this.accountsPayable.submitForApproval(id, consent).subscribe({
      //  What happened, not what was asked: with no approval policy the bill is already posted, and one
      //  that does not match its order is held. All three answered «se envió a aprobación» (V-14).
      next: ({ status }) => {
        if (status === 'ON_HOLD') this.notifications.showWarning('accounts_payable.detail.submitted.on_hold');
        else if (status === 'PENDING_APPROVAL') this.notifications.showSuccess('accounts_payable.detail.submitted.pending_approval');
        else this.notifications.showSuccess('accounts_payable.detail.submitted.open');
        this.load();
      },
      error: (error: unknown) => {
        // With its parameters: «falta la cédula de {{supplier}}» names the supplier.
        this.notifications.showHttpError(error, 'accounts_payable.detail.bill_could_not_submitted_approval');
        this.isLoading.set(false);
      },
    });
  }

  /** The number people know it by: the supplier's fiscal one, or else the invoice's own. */
  private numberOf(bill: VendorBill): string {
    return bill.supplierFiscalNumber || bill.supplierInvoiceNumber || (bill.vendor?.name ?? '');
  }

  async releaseMatchHold(): Promise<void> {
    const id = this.bill()?.id;
    if (!id) return;
    const consent = await this.consequences.ask('release_match_hold');
    if (!consent) return;
    this.isLoading.set(true);
    this.accountsPayable.releaseMatchHold(id, consent).subscribe({
      next: () => {
        this.notifications.showSuccess('accounts_payable.detail.hold_released');
        this.load();
      },
      error: (error: unknown) => {
        this.notifications.showHttpError(error, 'accounts_payable.detail.hold_not_released');
        this.isLoading.set(false);
      },
    });
  }

  async recordSupplierDocument(): Promise<void> {
    const id = this.bill()?.id;
    if (!id) return;
    // No length is asked for here: how long the number is, and what shape it takes, is the
    // market's rule, and the server answers in that authority's name when it refuses one.
    const document = await this.dialog.prompt({
      title: 'accounts_payable.detail.record_document_title',
      message: 'accounts_payable.detail.record_document_message',
      // The shape to type is the market's own, so the example comes from the market's pack.
      messageParams: { example: this.countryPack.pack()?.documents.supplierDocumentExample ?? '' },
      placeholder: 'accounts_payable.detail.record_document_placeholder',
      minLength: 1,
      tooShort: 'accounts_payable.detail.record_document_too_short',
    });
    if (!document) return;
    this.sendSupplierDocument(id, document.trim(), false);
  }

  private sendSupplierDocument(id: string, document: string, issuedElsewhere: boolean): void {
    this.accountsPayable.recordSupplierFiscalNumber(id, document, issuedElsewhere).subscribe({
      next: () => {
        this.notifications.showSuccess('accounts_payable.detail.document_recorded');
        this.load();
      },
      error: (error: unknown) => {
        // The number is of a document the company issues, not the supplier: ask where it came from.
        if (!issuedElsewhere && OWN_DOCUMENT_REFUSALS.has(serverKey(error))) {
          void this.confirmIssuedElsewhere(id, document);
          return;
        }
        this.notifications.showHttpError(error, 'accounts_payable.detail.document_not_recorded');
      },
    });
  }

  private async confirmIssuedElsewhere(id: string, document: string): Promise<void> {
    const confirmed = await this.dialog.confirm({
      title: 'accounts_payable.detail.issued_elsewhere_title',
      message: 'accounts_payable.detail.issued_elsewhere_message',
      messageParams: { document },
      confirmText: 'accounts_payable.detail.issued_elsewhere_confirm',
      variant: 'warning',
    });
    if (confirmed) this.sendSupplierDocument(id, document, true);
  }

  /**
   * Answer one of the market's questions about this purchase, on a bill already posted.
   *
   * The answers travel as a whole — the server checks them against the market's own declaration and
   * refuses a key it does not ask for — so what is already recorded is sent with the new answer.
   */
  answerFiscalField(key: string, value: string): void {
    const bill = this.bill();
    if (!bill || !value) return;
    const answers = { ...(bill.fiscalAttributes ?? {}), [key]: value };
    this.accountsPayable.recordFiscalAttributes(bill.id, answers).subscribe({
      next: () => {
        this.notifications.showSuccess('accounts_payable.detail.fiscal_attributes_recorded');
        this.load();
      },
      error: (error: unknown) => {
        this.notifications.showHttpError(error, 'accounts_payable.detail.fiscal_attributes_not_recorded');
      },
    });
  }

  async voidBill(): Promise<void> {
    const bill = this.bill();
    if (!bill) return;
    const { id } = bill;

    const consent = await this.consequences.ask('void_supplier_bill', { number: this.numberOf(bill) });
    if (!consent) return;

    this.isLoading.set(true);
    this.accountsPayable.voidBill(id, consent).subscribe({
      next: () => {
        this.notifications.showSuccess('accounts_payable.detail.invoice_voided');
        this.load();
      },
      error: (error: unknown) => {
        this.notifications.showHttpError(error, 'accounts_payable.detail.bill_could_not_annulled');
        this.isLoading.set(false);
      },
    });
  }

  statusKey(status: string): string {
    return `accounts_payable.status.${status}`;
  }

  /**
   * Cómo se pinta el estado en el encabezado. Semántico: dice si la factura admite trabajo.
   *
   * Estaba dentro de la ficha «Información general», junto a la fecha y la moneda, como un dato
   * más. No lo es: una factura anulada no se paga y una pendiente de aprobación no se contabiliza,
   * y eso condiciona los botones que hay al lado.
   */
  statusTone(status: string): DocumentTone {
    switch (status) {
      case 'PAID':
        return 'ok';
      case 'OPEN':
      case 'PARTIALLY_PAID':
        return 'neutral';
      case 'PENDING_APPROVAL':
        return 'warning';
      case 'VOID':
      case 'REJECTED':
        return 'danger';
      case 'DRAFT':
        return 'draft';
      default:
        return 'neutral';
    }
  }

  /** Nombre del documento, ya compuesto: el armazón lo pone junto al estado. */
  documentTitle(bill: VendorBill): string {
    const document =
      bill.supplierFiscalNumber ||
      (bill.selfIssuedDocumentType
        ? this.translate.instant('accounts_payable.list.self_issued_unnumbered', { type: bill.selfIssuedDocumentType })
        : this.translate.instant('accounts_payable.list.no_fiscal_number'));
    return `${this.translate.instant('accounts_payable.detail.supplier_bill')} ${document}`;
  }

  goToList(): void {
    void this.router.navigate(['/accounts-payable']);
  }

  private handleError(key: string): void {
    this.errorKey.set(key);
    this.isLoading.set(false);
  }

  backToList(): void {
    this.router.navigate(['/accounts-payable']);
  }
}

function round2(value: number): number {
  return roundTyped(value);
}

function serverKey(error: unknown): string {
  return String((error as { error?: { messageKey?: unknown } })?.error?.messageKey ?? '');
}
