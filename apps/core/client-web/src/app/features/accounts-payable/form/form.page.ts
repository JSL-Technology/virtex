import { VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import {
  Component,
  ChangeDetectionStrategy,
  computed,
  effect,
  inject,
  OnInit,
  signal,
  untracked,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import {
  FormArray,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideAngularModule, Plus, Trash2, FileText, Sparkles, Paperclip } from 'lucide-angular';
import { Observable, of, map } from 'rxjs';
import { catchError, switchMap } from 'rxjs/operators';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { PaymentMethodsService } from '../../../core/api/payment-methods.service';

import {
  AccountsPayableService,
  BillCaptureSuggestion,
  CreateVendorBillDto,
  VendorBillAttachment,
  UpdateVendorBillDto,
} from '../../../core/services/accounts-payable';
import { NotificationService } from '../../../core/services/notification';
import { DialogService } from '../../../core/services/dialog.service';
import { PurchasingService } from '../../purchasing/data/purchasing.service';
import { SuppliersService } from '../../../core/api/suppliers.service';
import { CurrenciesService, Currency } from '../../../core/api/currencies.service';
import { TreasuryService } from '../../../core/api/treasury.service';
import { ChartOfAccountsApiService } from '../../../core/api/chart-of-accounts.service';
import { chargeableExpenseAccounts } from '../../../core/services/account-selection';
import { DraftShellComponent, DraftProblem, draftProblems } from '../../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES, VxNumberInputDirective, LocaleStore } from '@virtex/shared/ui-i18n';
import { toIsoDate } from '../../../shared/utils/date.util';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxDateFieldComponent, dateOrder } from '../../../shared/components/date';
import { VX_SELECT } from '../../../shared/components/select';
import { Supplier } from '../../../core/models/supplier.model';
import { Account } from '../../../core/models/account.model';
import { AiService } from '../../ai/data/ai.service';
import { addDaysToIsoDate, composeKey, minorUnitsFor, roundToCurrency, sumInCurrency, termCreditDays, PERMISSIONS } from '@virtex/shared/types';
import { PaymentTermOption, PaymentTermsService } from '../../../core/api/payment-terms.service';
import { VxPaymentTermSelectComponent } from '../../../shared/components/payment-term-select';
import { toSignal } from '@angular/core/rxjs-interop';
import { AuthService } from '../../../core/services/auth';
import { InboundMailService } from '../../inbound-mail/inbound-mail.service';
import { FileViewer } from '../../../core/files/file-viewer.service';

/** The date pickers hand back `YYYY-MM-DD` already; this only normalises what the API returns. */
function isoOf(value: string | Date): string {
  return typeof value === 'string' ? value.slice(0, 10) : toIsoDate(value);
}

/** The document totals, recomputed as the user types. The server checks them again. */
interface BillTotals {
  subtotal: number;
  taxAmount: number;
  withheld: number;
  payable: number;
  total: number;
}

/**
 * Recording a supplier bill.
 *
 * ## Why this is a rewrite rather than a patch
 *
 * Every field name in the previous form was wrong. It posted `supplierId`, `billNumber`,
 * `issueDate` and `lineItems[{description, quantity, price}]`; the server's DTO requires
 * `vendorId`, `date`, `dueDate` and `lines[{product, quantity, unitPrice, total}]`. With the global
 * pipe running `whitelist` and `forbidNonWhitelisted`, the request failed on both counts — unknown
 * properties *and* three missing required ones — so **no bill could ever be created from this
 * screen**. The component reported it as a generic "could not save" and the real error never
 * reached the user.
 *
 * Supplier and expense account were `<input type="text">`, so the intended interaction was for
 * someone to type a uuid by hand. Both are pickers now, loaded from the endpoints that already
 * existed.
 *
 * ## The fiscal breakdown
 *
 * `VendorBill` models the whole DGII 606 breakdown — tax borne, tax withheld, income tax withheld,
 * tax carried to cost, the proportionality remainder, excise — and the posting service books a
 * ledger line for each. No client could send any of it, so every field was stored at its default of
 * zero: the 606 reported zeros and the withholdings never became a liability. They are on the form,
 * in a section that stays collapsed until a bill needs it.
 */
@Component({
  selector: 'app-vendor-bill-form-page',
  standalone: true,
  imports: [VxNumberInputDirective, 
    VxBranchPickerComponent,
    CommonModule,
    ReactiveFormsModule,
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    DraftShellComponent,
    ...VX_FORM_A11Y, VxDateFieldComponent, ...VX_SELECT, RouterLink, VxPaymentTermSelectComponent],
  templateUrl: './form.page.html',
  styleUrls: ['./form.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorBillFormPage implements OnInit {
  /** Names kept in several languages, in the language the company's data is shown in. */
  protected readonly locale = inject(LocaleStore);
  /** La ventana que hospeda esta página, cuando la hay. Nula si la monta el router. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  protected readonly AddIcon = Plus;
  protected readonly RemoveIcon = Trash2;
  protected readonly DocumentIcon = FileText;
  protected readonly ReadIcon = Sparkles;
  protected readonly AttachIcon = Paperclip;
  // ── The company's market (its country pack, QA C-06) ───────────────────────
  //
  // The bill used to ask every company for an «NCF», a DGII 606 purchase type and withholding —
  // the Dominican purchase — whatever its country. Each now follows the market's pack.

  private readonly countryPack = inject(CountryPackService);
  private readonly paymentMethodsApi = inject(PaymentMethodsService);
  /** What the supplier's document number is called here: NCF, CFDI UUID, or the supplier's invoice number. */
  protected readonly supplierNumberKey = computed(
    () => this.countryPack.pack()?.documents.supplierDocumentNumberKey ?? 'accounts_payable.form.supplier_document_number',
  );
  /** A number of that shape, as the field's placeholder; empty where the market publishes none. */
  protected readonly supplierNumberExample = computed(() => this.countryPack.pack()?.documents.supplierDocumentExample ?? '');
  /**
   * What this market's authority asks about the purchase, beyond its figures and its document: the
   * fields, their labels and the only codes each accepts, declared by the market and drawn here.
   *
   * The screen used to hold the DGII's own classification table in its source and offer it to every
   * company, and there was nowhere for another authority's question to go.
   */
  protected readonly fiscalFields = this.countryPack.purchaseFiscalFields;
  protected readonly withholdingApplies = this.countryPack.withholding;
  /**
   * The company's own payment methods, as it keeps them. What an authority calls one is the method's
   * own business (`payment_methods.fiscal_code`), not a code on every purchase: a Dominican
   * company's methods carry the DGII's 606 codes because its methods do, not because this screen
   * holds that catalogue.
   */
  protected readonly paymentMethods = signal<ReadonlyArray<{ code: string; name: string }>>([]);

  private readonly fb = inject(FormBuilder);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly accountsPayable = inject(AccountsPayableService);
  private readonly suppliers = inject(SuppliersService);
  private readonly currenciesService = inject(CurrenciesService);
  private readonly treasury = inject(TreasuryService);
  private readonly accounts = inject(ChartOfAccountsApiService);
  private readonly notifications = inject(NotificationService);
  private readonly files = inject(FileViewer);
  private readonly dialog = inject(DialogService);
  /** Identifies this form to the server: one bill per form however many times «Guardar» is pressed. */
  private readonly draftKey = crypto.randomUUID();
  /**
   * Whether the market's own supplier-document field already IS the supplier's invoice number
   * (the United States, say). Elsewhere it is the fiscal identifier — NCF, CFDI UUID, CUFE — and
   * the supplier's commercial number is asked for on its own.
   */
  readonly asksSupplierInvoiceNumber = computed(
    () => !this.supplierNumberKey().endsWith('.invoice_number'),
  );
  private readonly purchasing = inject(PurchasingService);
  private readonly ai = inject(AiService);
  private readonly inboundMail = inject(InboundMailService);
  /** The mail message this bill was opened from, and whether it is the message's only bill. */
  readonly mailSource = signal<{ messageId: string; single: boolean } | null>(null);
  private readonly auth = inject(AuthService);

  // ── The supplier's document ────────────────────────────────────────────────
  //
  // A photo or PDF of the bill can be read into the form (with the AI plan and permission) or just
  // kept with it. Either way the file is the bill's evidence: the DGII can ask for the comprobante
  // behind any line of the 606.

  /** Whether the plan and the server can read documents now; asked only of someone who may. */
  private readonly visionAvailable = signal(false);
  readonly canRead = computed(() => !this.isEditMode() && this.visionAvailable());
  readonly documentState = signal<'idle' | 'reading' | 'uploading' | 'done' | 'error'>('idle');
  /** Files staged for the bill being entered, or kept with the bill being edited. */
  readonly attachments = signal<VendorBillAttachment[]>([]);
  readonly capture = signal<BillCaptureSuggestion | null>(null);
  /** Fields the reading filled, with how sure it was; a field leaves this as soon as it is edited. */
  private readonly suggested = signal<Record<string, number>>({});

  /** What the person should check before saving a bill read from a document. */
  readonly captureNotes = computed(() => {
    const result = this.capture();
    if (!result) return [] as Array<{ key: string; params?: Record<string, unknown>; tone: 'warning' | 'info' }>;
    const notes: Array<{ key: string; params?: Record<string, unknown>; tone: 'warning' | 'info' }> = [];
    if (result.documentKind === 'not_a_bill') notes.push({ key: 'accounts_payable.capture.not_a_bill', tone: 'warning' });
    if (result.documentKind === 'credit_note') notes.push({ key: 'accounts_payable.capture.is_credit_note', tone: 'warning' });
    if (result.supplier.taxId && result.supplier.taxIdValid === false) {
      notes.push({ key: 'accounts_payable.capture.tax_id_invalid', params: { taxId: result.supplier.taxId }, tone: 'warning' });
    }
    const document = result.bill.supplierFiscalNumber;
    if (result.checks.supplierDocument.status === 'invalid') {
      notes.push({
        key: composeKey('accounts_payable.capture.document_error', result.checks.supplierDocument.error ?? 'format'),
        params: { document },
        tone: 'warning',
      });
    }
    if (result.checks.supplierDocument.status === 'unverified' && document) {
      notes.push({ key: 'accounts_payable.capture.document_unverified', params: { document }, tone: 'info' });
    }
    if (result.market.generic) {
      notes.push({ key: 'accounts_payable.capture.generic_market', tone: 'info' });
    }
    for (const warning of result.checks.supplierDocument.warnings) {
      notes.push({ key: composeKey('accounts_payable.capture.document_warning', warning), params: { document }, tone: 'info' });
    }
    for (const issue of result.checks.arithmetic) {
      notes.push({ key: composeKey('accounts_payable.capture.arithmetic', issue.kind), params: { ...issue }, tone: 'warning' });
    }
    return notes;
  });

  /** The model's confidence in a field it filled, or null once the person has made it theirs. */
  confidenceOf(field: string): number | null {
    const control = this.form?.get(field);
    if (!control || control.dirty) return null;
    return this.suggested()[field] ?? null;
  }

  onDocumentSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    // Choosing the same file again must fire `change` again.
    input.value = '';
    if (!file) return;
    const billId = this.billId();
    if (billId) {
      this.documentState.set('uploading');
      this.accountsPayable.attachToBill(billId, file).subscribe({
        next: (attachment) => this.keepAttachment(attachment),
        error: (err) => this.documentFailed(err),
      });
      return;
    }
    if (!this.canRead()) {
      this.documentState.set('uploading');
      this.accountsPayable.stageAttachment(file).subscribe({
        next: (attachment) => this.keepAttachment(attachment),
        error: (err) => this.documentFailed(err),
      });
      return;
    }
    this.documentState.set('reading');
    this.accountsPayable.captureBill(file).subscribe({
      next: (result) => {
        this.capture.set(result);
        this.keepAttachment({ ...result.attachment, vendorBillId: null, fileSize: file.size, createdAt: new Date().toISOString() });
        this.applyCapture(result);
      },
      error: (err) => this.documentFailed(err),
    });
  }

  removeAttachment(id: string): void {
    // Only a file staged for this form: one kept with a saved bill is its evidence.
    if (this.billId()) return;
    this.attachments.update((list) => list.filter((item) => item.id !== id));
  }

  /** Beside the bill, in a tab of its own, when it is a PDF or a picture; anything else is saved. */
  openAttachment(attachment: VendorBillAttachment): void {
    this.accountsPayable.downloadAttachment(attachment.id).subscribe({
      next: (blob) => this.files.show({ blob, fileName: attachment.fileName }),
      error: (err) => this.notifications.showHttpError(err, 'accounts_payable.attachment_not_found'),
    });
  }

  private keepAttachment(attachment: VendorBillAttachment): void {
    this.attachments.update((list) => (list.some((item) => item.id === attachment.id) ? list : [...list, attachment]));
    this.documentState.set('done');
  }

  private documentFailed(err: unknown): void {
    // The form works by hand exactly as before.
    this.documentState.set('error');
    this.notifications.showHttpError(err, 'accounts_payable.capture.failed');
  }

  /**
   * Fill what the document says into the fields nobody has touched. A suggestion is help, not
   * authority: an edited field keeps the person's value, and a value that failed its check (an NCF
   * of the wrong shape) is shown as a warning rather than written in as if it were right.
   */
  private applyCapture(result: BillCaptureSuggestion): void {
    const filled: Record<string, number> = {};
    const set = (field: string, value: unknown, confidence: number) => {
      const control = this.form.get(field);
      if (!control || control.dirty || control.disabled || value === null || value === undefined || value === '') return;
      control.setValue(value);
      filled[field] = confidence;
    };
    const { bill, confidence } = result;
    if (result.supplier.match) set('vendorId', result.supplier.match.id, confidence.supplier);
    // A number the market's rule rejected is shown as a warning, never written in; one the market has
    // no rule for is written in and flagged as not verified.
    if (bill.supplierFiscalNumber && (result.checks.supplierDocument.status === 'ok' || result.checks.supplierDocument.status === 'unverified')) {
      set('supplierFiscalNumber', bill.supplierFiscalNumber, confidence.document);
    }
    set('date', bill.date, confidence.dates);
    set('dueDate', bill.dueDate ?? bill.date, confidence.dates);
    if (bill.currencyCode && this.currencies().some((currency) => currency.code === bill.currencyCode)) {
      set('currencyCode', bill.currencyCode, confidence.amounts);
    }
    set('paymentMethodCode', bill.paymentMethodCode, confidence.amounts);
    // Whatever this market's authority asks about the purchase, by its own keys.
    let readAnAttribute = false;
    for (const [key, value] of Object.entries(bill.fiscalAttributes ?? {})) {
      set(`fiscalAttributes.${key}`, value, confidence.lines);
      readAnAttribute = readAnAttribute || filled[`fiscalAttributes.${key}`] !== undefined;
    }
    set('taxAmount', bill.taxAmount, confidence.amounts);
    set('serviceCharge', bill.serviceCharge, confidence.amounts);
    if (filled['taxAmount'] !== undefined || filled['serviceCharge'] !== undefined || readAnAttribute) {
      this.showFiscalDetail.set(true);
    }

    // The lines only when the person has not started on them: one untouched, empty line.
    const untouched = this.lines.controls.every((line) => !line.dirty && !line.value.product);
    if (untouched && result.lines.length) {
      this.lines.clear();
      for (const line of result.lines) {
        this.lines.push(
          this.createLine({
            product: line.description,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            productId: line.productId ?? '',
            expenseAccountId: line.expenseAccountId ?? '',
          }),
        );
      }
      filled['lines'] = confidence.lines;
    }
    this.suggested.set(filled);
    this.recomputeTotals();
  }

  /** Register the supplier a document names, when the company has none with that RNC. */
  newSupplierQuery(): Record<string, string> | null {
    const supplier = this.capture()?.supplier;
    if (!supplier || supplier.match || !supplier.taxId || supplier.taxIdValid !== true) return null;
    return { name: supplier.registry?.legalName ?? supplier.name ?? '', taxId: supplier.taxId };
  }

  form!: FormGroup;
  readonly isEditMode = signal(false);
  readonly billId = signal<string | null>(null);
  readonly isLoading = signal(false);
  readonly showFiscalDetail = signal(false);

  /** Busca proveedores en el servidor. Campo de función: `vx-select` lo recibe como entrada. */
  protected readonly searchSuppliers = (query: string, limit: number): Observable<Supplier[]> =>
    this.suppliers.searchSuppliers(query, limit);

  /** Nombra el proveedor que un id designa: una factura guardada se reabre con el suyo puesto. */
  protected readonly resolveSupplier = (id: string): Observable<Supplier> =>
    this.suppliers.getSupplierById(id);

  protected readonly supplierName = (supplier: Supplier): string => supplier.name;
  protected readonly supplierId = (supplier: Supplier): string => supplier.id;
  protected readonly supplierTaxId = (supplier: Supplier): string | null => supplier.taxId ?? null;

  /** The currencies the tenant transacts in. Same source the sales invoice uses. */
  readonly currencies = signal<Currency[]>([]);
  /**
   * The account's name stays as the server sent it — a translation map — and `| vxName` resolves it
   * in the template. Resolving it here instead would freeze the language at fetch time, so
   * switching language would leave the list in the old one until the next refetch.
   */
  /**
   * Busca cuentas de gasto en el servidor, dejando fuera las de sub-mayor.
   *
   * El filtro sigue siendo del cliente porque es una regla del PRODUCTO: `chargeableExpenseAccounts`
   * lee el mismo `systemRole` contra el que resuelven los asientos automáticos, de modo que el
   * campo y el mayor no pueden discrepar sobre qué cuentas pertenecen a un sub-mayor. Aplicarlo
   * sobre la página que devuelve el servidor puede dejar menos de `limit` filas — un precio muy
   * inferior al de traerse el plan entero por cada línea de la factura.
   */
  protected readonly searchExpenseAccounts = (
    query: string,
    limit: number,
  ): Observable<Account[]> =>
    this.accounts
      .searchAccounts(query, limit)
      .pipe(map((list) => chargeableExpenseAccounts(list ?? [])));

  /** Nombra la cuenta que un id designa: una factura guardada se reabre con cuentas puestas. */
  protected readonly resolveAccount = (id: string): Observable<Account> =>
    this.accounts.getAccountById(id);

  /** «6101 — Servicios profesionales». El código primero: es como se busca una cuenta. */
  protected readonly accountLabel = (account: Account): string =>
    `${account.code} — ${this.locale.nameOf(account.name)}`;

  protected readonly accountId = (account: Account): string => account.id;
  readonly totals = signal<BillTotals>({
    subtotal: 0,
    taxAmount: 0,
    withheld: 0,
    payable: 0,
    total: 0,
  });

  /** The document has to have at least one line with an amount before it can be saved. */
  readonly canSave = computed(() => !this.isLoading() && this.totals().total > 0);

  constructor() {
    // The pack arrives after the form is built, and a company's market can change under the same
    // session (switching company): the controls follow whatever the market declares, each time.
    effect(() => {
      this.fiscalFields();
      this.syncFiscalFields();
    });
  }

  ngOnInit(): void {
    if (this.auth.hasPermissions([PERMISSIONS.AI_BILL_CAPTURE_USE])) {
      this.ai.status().pipe(catchError(() => of(null))).subscribe((status) => this.visionAvailable.set(!!status?.vision.available));
    }
    this.initForm();
    this.loadPickers();
    this.loadPaymentMethods();
    this.checkMode();
  }

  /** What the bill being edited already answered, kept so the controls can be filled once they exist. */
  private readonly recordedAttributes = signal<Record<string, string>>({});

  /** The group holding one control per field the market's authority asks about. */
  protected get fiscalAttributesGroup(): FormGroup {
    return this.form.get('fiscalAttributes') as FormGroup;
  }

  /**
   * One control per field the market declares — added when the pack arrives, removed when a market
   * stops asking. A control a person has typed in is left alone; the rest take what the bill
   * recorded, so loading a bill before the pack arrives still fills them.
   */
  private syncFiscalFields(): void {
    if (!this.form) return;
    const group = this.fiscalAttributesGroup;
    const fields = this.fiscalFields();
    const recorded = this.recordedAttributes();
    for (const name of Object.keys(group.controls)) {
      if (!fields.some((field) => field.key === name)) group.removeControl(name, { emitEvent: false });
    }
    for (const field of fields) {
      const existing = group.get(field.key);
      if (!existing) {
        group.addControl(field.key, this.fb.control(recorded[field.key] ?? ''), { emitEvent: false });
      } else if (!existing.dirty && recorded[field.key] !== undefined) {
        existing.setValue(recorded[field.key], { emitEvent: false });
      }
    }
  }

  /**
   * What the purchase states, by the market's own keys — only the fields answered.
   *
   * Nothing is defaulted and nothing is guessed: an unanswered field is simply absent, the server
   * accepts the purchase without it, and the purchases return names the purchases it cannot file
   * rather than filing a guess (`PATCH /accounts-payable/:id/fiscal-attributes` is the repair).
   */
  private answeredAttributes(): Record<string, string> | undefined {
    const answered: Record<string, string> = {};
    for (const field of this.fiscalFields()) {
      const value = this.fiscalAttributesGroup.get(field.key)?.value;
      if (typeof value === 'string' && value.trim()) answered[field.key] = value.trim();
    }
    return Object.keys(answered).length ? answered : undefined;
  }

  /** The company's active payment methods; a bill that has none of them yet takes the first. */
  private loadPaymentMethods(): void {
    this.paymentMethodsApi.active().subscribe({
      next: (methods) => {
        if (methods.length === 0) return;
        this.paymentMethods.set(methods.map((method) => ({ code: method.code, name: method.name })));
        const control = this.form.get('paymentMethodCode');
        if (control && !control.dirty && !methods.some((method) => method.code === control.value)) {
          control.setValue(methods[0].code, { emitEvent: false });
        }
      },
      error: () => undefined,
    });
  }

  private initForm(): void {
    const today = toIsoDate(new Date());
    this.form = this.fb.group({
      vendorId: ['', [Validators.required]],
      supplierFiscalNumber: [''],
      supplierInvoiceNumber: ['', [Validators.maxLength(60)]],
      date: [today, [Validators.required]],
      dueDate: [today, [Validators.required]],
      // A term chosen on the bill (ARQ-11). Empty: the supplier's, else the company default.
      paymentTermId: [null as string | null],
      //  Filled in once the books' base currency is known — see `loadBaseCurrency`. Not from
      //  `LocaleStore.currency()`, which is the currency this READER's numbers are formatted in
      //  and is a different fact: this tenant's locale says USD while its books are kept in DOP,
      //  so that source preselected the wrong currency on every purchase invoice.
      currencyCode: [''],
      branchId: [null as string | null],
      // What the market's authority asks: one control per field it declares, created when the pack
      // arrives (`syncFiscalFields`). Nothing is defaulted — the previous version defaulted the
      // Dominican classification to «Compras de mercancías» on every purchase of every market, and
      // the purchases return filed that guess.
      fiscalAttributes: this.fb.group({}),
      paymentMethodCode: [''],
      taxAmount: [0, [Validators.min(0)]],
      taxWithheld: [0, [Validators.min(0)]],
      incomeTaxWithheld: [0, [Validators.min(0)]],
      taxToCost: [0, [Validators.min(0)]],
      taxProportional: [0, [Validators.min(0)]],
      exciseAmount: [0, [Validators.min(0)]],
      otherTaxes: [0, [Validators.min(0)]],
      serviceCharge: [0, [Validators.min(0)]],
      lines: this.fb.array([this.createLine()]),
    },
      {
        //  El orden de las dos fechas, que no comprobaba nadie: un rango invertido se
        //  guardaba tal cual. El error cae en el grupo Y en el control tardío, para que
        //  el resumen del armazón de borrador pueda nombrar un campo.
        validators: dateOrder('date', 'dueDate'),
      },
    );

    this.form.valueChanges.subscribe(() => this.recomputeTotals());
    this.recomputeTotals();

    //  El vencimiento sale de la condición de pago (ARQ-11): la elegida en la factura, la del
    //  proveedor o la predeterminada. Este formulario nacía con vencimiento = hoy y lo enviaba
    //  siempre, así que la condición del proveedor nunca llegaba a aplicarse desde la pantalla.
    this.form.get('vendorId')!.valueChanges.subscribe((id: string) => this.loadSupplierTerm(id));
    this.form.get('date')!.valueChanges.subscribe(() => this.applyPaymentTerm());
    this.form.get('paymentTermId')!.valueChanges.subscribe((id: string | null) => {
      if (id) this.dueDateTouched = false;
      this.applyPaymentTerm();
    });
    this.form.get('dueDate')!.valueChanges.subscribe(() => {
      if (this.settingDueDate) return;
      // A date typed (or read from the photo) is the bill's own: one installment, no term.
      this.dueDateTouched = true;
      this.form.get('paymentTermId')!.setValue(null, { emitEvent: false });
    });
  }

  /** The company's payment terms (ARQ-11). */
  readonly paymentTermOptions = toSignal(
    inject(PaymentTermsService).options().pipe(catchError(() => of([] as PaymentTermOption[]))),
    { initialValue: [] as PaymentTermOption[] },
  );
  /**
   * The terms arrive after the form is built. Until then the due date is the issue date, so the
   * default or the party's term is applied again once they are here; a typed date is left alone.
   */
  private readonly applyTermsOnArrival = effect(() => {
    this.paymentTermOptions();
    untracked(() => {
      if (this.form) this.applyPaymentTerm();
    });
  });
  /** The chosen supplier's own term, for the due date and the selector's empty option. */
  readonly supplierTermId = signal<string | null>(null);
  /** True once the due date was set by hand; the term stops deciding it. */
  private dueDateTouched = false;
  private settingDueDate = false;

  private loadSupplierTerm(id: string): void {
    this.supplierTermId.set(null);
    if (!id) return;
    this.suppliers.getSupplierById(id).pipe(catchError(() => of(null))).subscribe((supplier) => {
      this.supplierTermId.set(supplier?.paymentTermId ?? null);
      this.applyPaymentTerm();
    });
  }

  /** The term the bill falls due under, as the server will resolve it; null for a typed date. */
  termInForce(): PaymentTermOption | null {
    const chosen = this.form?.get('paymentTermId')?.value as string | null;
    if (this.dueDateTouched && !chosen) return null;
    const options = this.paymentTermOptions();
    return (
      options.find((term) => term.id === chosen) ??
      options.find((term) => term.id === this.supplierTermId()) ??
      options.find((term) => term.isDefault) ??
      null
    );
  }

  private applyPaymentTerm(): void {
    if (this.dueDateTouched) return;
    const date = this.form.get('date')!.value as string;
    if (!date) return;
    const term = this.termInForce();
    const outer = this.settingDueDate;
    this.settingDueDate = true;
    this.form.get('dueDate')!.setValue(term ? addDaysToIsoDate(date, termCreditDays(term)) : date);
    this.settingDueDate = outer;
  }

  private createLine(seed: Partial<BillLineSeed> = {}): FormGroup {
    const stocked = !!seed.productId;
    return this.fb.group({
      product: [seed.product ?? '', [Validators.required]],
      quantity: [seed.quantity ?? 1, [Validators.required, Validators.min(0.0001)]],
      unitPrice: [seed.unitPrice ?? 0, [Validators.required, Validators.min(0)]],
      //  Una línea de un artículo de inventario va a la cuenta de inventario (o liquida la
      //  mercancía recibida no facturada); solo la de un gasto necesita una cuenta de gasto.
      expenseAccountId: [seed.expenseAccountId ?? '', stocked ? [] : [Validators.required]],
      productId: [seed.productId ?? ''],
      purchaseOrderLineId: [seed.purchaseOrderLineId ?? ''],
      //  Bien o servicio: el 606 separa las dos bases y la retención de ISR solo grava servicios.
      //  Una línea de catálogo toma el tipo del producto en el servidor.
      nature: [seed.nature ?? 'SERVICES'],
    });
  }

  /**
   * The purchase order this bill is being raised from, when it came from one.
   *
   * «Crear factura de proveedor» on a received order opens this form with `purchaseOrderId`: the
   * supplier, the currency and one line per item still to bill arrive filled in, each line tied to
   * its order line. That link is what lets the server clear "goods received not invoiced" instead
   * of receiving the goods a second time (QA C-07, three-way match).
   */
  readonly sourceOrder = signal<{ id: string; number: string } | null>(null);

  /**
   * A supplier's bill that arrived by mail and was read, but left for a person: what was read
   * fills the form exactly as a document uploaded here would, and the file comes with it.
   */
  private prefillFromMail(messageId: string, attachmentId: string): void {
    this.inboundMail.messages('BILLS', ['NEEDS_REVIEW']).subscribe({
      next: (messages) => {
        const message = messages.find((item) => item.id === messageId);
        const bills = ((message?.review?.['bills'] as Array<{ attachmentId: string; fileName: string; suggestion: BillCaptureSuggestion }>) ?? []);
        const item = bills.find((bill) => bill.attachmentId === attachmentId);
        if (!item) return;
        this.capture.set(item.suggestion);
        this.applyCapture(item.suggestion);
        this.keepAttachment({
          id: item.suggestion.attachment.id,
          vendorBillId: null,
          fileName: item.suggestion.attachment.fileName,
          mimeType: item.suggestion.attachment.mimeType,
          fileSize: 0,
          createdAt: '',
        });
        this.mailSource.set({ messageId, single: bills.length === 1 });
      },
      error: (err) => this.notifications.showHttpError(err, 'inbound_mail.message_not_found'),
    });
  }

  private prefillFromPurchaseOrder(orderId: string): void {
    this.isLoading.set(true);
    this.purchasing.getOrder(orderId).subscribe({
      next: (order) => {
        this.sourceOrder.set({ id: order.id, number: order.number });
        const seeds: BillLineSeed[] = (order.lines ?? [])
          .map((line) => {
            const billed = Number(line.billedQuantity ?? 0);
            const received = Number(line.receivedQuantity ?? 0);
            // What arrived and has not been billed; for an order billed before delivery, what
            // was ordered and has not been billed.
            const pending = received > billed ? received - billed : Number(line.quantity) - billed;
            return {
              product: line.description,
              quantity: Math.round(pending * 1e6) / 1e6,
              unitPrice: Number(line.unitPrice),
              productId: line.productId ?? '',
              purchaseOrderLineId: line.id ?? '',
              taxRate: Number(line.taxRate ?? 0),
            };
          })
          .filter((seed) => seed.quantity > 0);

        this.lines.clear();
        for (const seed of seeds) this.lines.push(this.createLine(seed));
        if (this.lines.length === 0) this.addLine();

        const currencyCode = order.currencyCode ?? this.form.get('currencyCode')?.value;
        this.form.patchValue({ vendorId: order.supplierId, currencyCode });
        this.recomputeTotals();
        this.prefillTaxFromOrder(seeds, currencyCode);
      },
      error: (err) => {
        this.isLoading.set(false);
        this.notifications.showHttpError(err, 'procurement.order_not_found');
      },
    });
  }

  /**
   * The tax the order's lines bear, as the server's engine computes it on the bill's date and in
   * its currency (ARQ-05). It pre-fills the figure the supplier printed, which the user then checks
   * against the paper; the form used to multiply and round to cents on its own, so a bill in a
   * currency without cents arrived with a tax the supplier never charged.
   */
  private prefillTaxFromOrder(seeds: readonly BillLineSeed[], currencyCode: string | undefined): void {
    if (seeds.length === 0) {
      this.isLoading.set(false);
      return;
    }
    this.accountsPayable
      .previewTotals({
        date: this.form.get('date')?.value || undefined,
        currencyCode: currencyCode || undefined,
        lines: seeds.map((seed) => ({ quantity: seed.quantity, unitPrice: seed.unitPrice, taxRate: seed.taxRate ?? 0 })),
      })
      .subscribe({
        next: (priced) => {
          this.form.patchValue({ taxAmount: priced.taxTotal });
          this.isLoading.set(false);
        },
        // The order's rates are not in force on this date, or the server could not be reached:
        // the tax stays for the user to type from the supplier's document, and they are told why.
        error: (err) => {
          this.isLoading.set(false);
          this.notifications.showHttpError(err, 'accounts_payable.form.order_tax_not_computed');
        },
      });
  }

  get lines(): FormArray {
    return this.form.get('lines') as FormArray;
  }

  addLine(): void {
    this.lines.push(this.createLine());
  }

  removeLine(index: number): void {
    if (this.lines.length === 1) return;
    this.lines.removeAt(index);
  }

  toggleFiscalDetail(): void {
    this.showFiscalDetail.update((open) => !open);
  }

  /** The bill's currency, in which every amount is rounded; empty (two decimals) until it is known. */
  private currencyCode(): string {
    return this.form?.get('currencyCode')?.value || '';
  }

  /** `1.0-0` for a currency without minor units, `1.2-2` for most: the amounts' own precision. */
  readonly amountFormat = signal('1.2-2');

  lineTotal(index: number): number {
    const line = this.lines.at(index).value;
    return roundToCurrency(Number(line.quantity ?? 0) * Number(line.unitPrice ?? 0), this.currencyCode());
  }

  private recomputeTotals(): void {
    const value = this.form.getRawValue();
    const currency = this.currencyCode();
    const round = (amount: number) => roundToCurrency(amount, currency);
    // Each line rounded to the currency, then summed: the server's rule (ARQ-05).
    const subtotal = sumInCurrency(
      (value.lines ?? []).map((line: { quantity: number; unitPrice: number }) =>
        round(Number(line.quantity ?? 0) * Number(line.unitPrice ?? 0)),
      ),
      currency,
    );
    const taxAmount = Number(value.taxAmount ?? 0);
    const excise = Number(value.exciseAmount ?? 0);
    const other = Number(value.otherTaxes ?? 0);
    const serviceCharge = Number(value.serviceCharge ?? 0);
    const withheld = sumInCurrency([Number(value.taxWithheld ?? 0), Number(value.incomeTaxWithheld ?? 0)], currency);

    // The same arithmetic the server does, so the figure on screen is the figure it will accept:
    // total = subtotal + tax + excise + other + service charge, and the supplier is owed that less
    // whatever is withheld from them.
    const total = sumInCurrency([subtotal, taxAmount, excise, other, serviceCharge], currency);
    const digits = minorUnitsFor(currency);
    this.amountFormat.set(`1.${digits}-${digits}`);
    this.totals.set({
      subtotal,
      taxAmount,
      withheld,
      payable: round(total - withheld),
      total,
    });
  }

  private loadPickers(): void {
    this.currenciesService.getCurrencies().subscribe({
      next: (list) => this.currencies.set(list ?? []),
      //  A failed load must not leave an empty list that silently blanks the field.
      error: () => this.currencies.set([]),
    });

    /**
     * The currency the books are kept in, which is what a bill is in unless somebody says
     * otherwise — and what the SERVER already defaults to when the field is omitted. Reading it
     * from the same place the payment screen in this module reads it keeps one answer.
     *
     * Only applied while the field is still empty: an edit loads the bill's own currency, and a
     * user who has already chosen one is not overruled by a response that arrives afterwards.
     */
    this.treasury.cashPosition().subscribe({
      next: (position) => {
        const control = this.form.get('currencyCode');
        if (control && !control.value) control.setValue(position.baseCurrency);
      },
      error: () => undefined,
    });

    // Only accounts a purchase may actually be charged to.
    //
    // Postable and unblocked was not enough: Cash and Accounts Receivable are postable asset
    // accounts, so the list invited the operator to charge a supplier invoice to the till or to
    // what customers owe us. `chargeableExpenseAccounts` reads the same `systemRole` the automatic
    // postings resolve against, so the picker and the ledger cannot disagree about which accounts
    // belong to a sub-ledger.
  }

  private checkMode(): void {
    // A new bill from this supplier — from the supplier's row menu (QA R3-B08).
    const presetSupplier = this.route.snapshot?.queryParamMap?.get('supplierId');
    if (presetSupplier && !this.route.snapshot?.paramMap?.get('id')) {
      this.form.get('vendorId')?.setValue(presetSupplier);
    }
    const fromOrder = this.route.snapshot?.queryParamMap?.get('purchaseOrderId');
    if (fromOrder && !this.route.snapshot?.paramMap?.get('id')) {
      this.prefillFromPurchaseOrder(fromOrder);
    }
    const fromMail = this.route.snapshot?.queryParamMap?.get('fromMail');
    const mailAttachment = this.route.snapshot?.queryParamMap?.get('attachment');
    if (fromMail && mailAttachment && !this.route.snapshot?.paramMap?.get('id')) {
      this.prefillFromMail(fromMail, mailAttachment);
    }
    this.route.paramMap
      .pipe(
        switchMap((params) => {
          const id = params.get('id');
          if (!id) return of(null);
          this.isEditMode.set(true);
          this.billId.set(id);
          this.isLoading.set(true);
          return this.accountsPayable.getVendorBillById(id);
        }),
      )
      .subscribe({
        next: (bill) => {
          if (!bill) return;
          this.recordedAttributes.set({ ...(bill.fiscalAttributes ?? {}) });
          this.syncFiscalFields();
          // The bill's dates are its own: a bill under a term keeps following it (the same term
          // gives the same dates), one with a typed date keeps that date (ARQ-11).
          this.dueDateTouched = !bill.paymentTermId;
          this.settingDueDate = true;
          this.form.patchValue({
            vendorId: bill.vendorId,
            supplierFiscalNumber: bill.supplierFiscalNumber ?? '',
            supplierInvoiceNumber: bill.supplierInvoiceNumber ?? '',
            date: isoOf(bill.date),
            dueDate: isoOf(bill.dueDate),
            paymentTermId: bill.paymentTermId ?? null,
            currencyCode: bill.currencyCode,
            branchId: bill.branchId ?? null,
            fiscalAttributes: { ...(bill.fiscalAttributes ?? {}) },
            paymentMethodCode: bill.paymentMethodCode ?? '',
            taxAmount: bill.taxAmount,
            taxWithheld: bill.taxWithheld,
            incomeTaxWithheld: bill.incomeTaxWithheld,
            taxToCost: bill.taxToCost,
            taxProportional: bill.taxProportional,
            exciseAmount: bill.exciseAmount,
            otherTaxes: bill.otherTaxes,
            serviceCharge: bill.serviceCharge,
          });
          this.settingDueDate = false;

          this.lines.clear();
          for (const line of bill.lines ?? []) {
            this.lines.push(
              this.createLine({
                product: line.product,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                expenseAccountId: line.expenseAccountId ?? '',
                productId: (line as { productId?: string }).productId ?? '',
                purchaseOrderLineId: (line as { purchaseOrderLineId?: string }).purchaseOrderLineId ?? '',
                nature: (line as { nature?: 'GOODS' | 'SERVICES' | null }).nature ?? undefined,
              }),
            );
          }
          if (this.lines.length === 0) this.addLine();
          this.accountsPayable.billAttachments(bill.id).subscribe({
            next: (list) => this.attachments.set(list),
            error: () => this.attachments.set([]),
          });

          // Lines are immutable once the bill exists: the server refuses a patch that carries them
          // and tells the caller to raise a debit or credit note instead. Disabling them says so
          // before the request rather than after it.
          this.lines.disable({ emitEvent: false });
          this.isLoading.set(false);
          this.recomputeTotals();
        },
        error: () => {
          this.notifications.showError('accounts_payable.form.invoice_could_not_loaded');
          this.isLoading.set(false);
        },
      });
  }

  /** Qué falta antes de guardar. Entra en las líneas y nombra la que falla. */
  readonly problems = signal<DraftProblem[]>([]);

  cancel(): void {
    void this.router.navigate(['/accounts-payable']);
  }

  save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.problems.set(
        draftProblems(this.form, {
          vendorId: 'accounts_payable.form.supplier',
          supplierFiscalNumber: 'accounts_payable.list.number',
          date: 'accounts_payable.detail.issue_date',
          dueDate: 'accounts_payable.detail.due_date',
          currencyCode: 'accounts_payable.detail.currency',
          description: 'accounts_payable.detail.item',
          product: 'accounts_payable.detail.item',
          quantity: 'accounts_payable.detail.quantity',
          unitPrice: 'accounts_payable.detail.unit_price',
          expenseAccountId: 'accounts_payable.form.expense_account',
        }),
      );
      return;
    }

    this.problems.set([]);

    this.isLoading.set(true);
    const value = this.form.getRawValue();

    const dto: CreateVendorBillDto = {
      vendorId: value.vendorId,
      date: value.date,
      // A typed date travels alone; otherwise the term does, and the server gives the dates shown.
      ...(this.dueDateTouched && !value.paymentTermId
        ? { dueDate: value.dueDate }
        : { paymentTermId: value.paymentTermId || undefined }),
      purchaseOrderId: this.sourceOrder()?.id,
      lines: (value.lines ?? []).map(
        (line: {
          product: string;
          quantity: number;
          unitPrice: number;
          expenseAccountId: string;
          productId: string;
          purchaseOrderLineId: string;
          nature: 'GOODS' | 'SERVICES';
        }) => ({
          product: line.product,
          quantity: Number(line.quantity),
          unitPrice: Number(line.unitPrice),
          total: roundToCurrency(Number(line.quantity) * Number(line.unitPrice), this.currencyCode()),
          expenseAccountId: line.expenseAccountId || undefined,
          productId: line.productId || undefined,
          purchaseOrderLineId: line.purchaseOrderLineId || undefined,
          nature: line.productId ? undefined : line.nature,
        }),
      ),
      total: this.totals().total,
      supplierFiscalNumber: value.supplierFiscalNumber || undefined,
      supplierInvoiceNumber: (this.asksSupplierInvoiceNumber() && value.supplierInvoiceNumber?.trim()) || undefined,
      currencyCode: value.currencyCode || undefined,
      branchId: value.branchId || undefined,
      // Only the fields this market's authority asks about, and only the ones answered.
      fiscalAttributes: this.answeredAttributes(),
      paymentMethodCode: value.paymentMethodCode || undefined,
      taxAmount: Number(value.taxAmount ?? 0),
      // Zero where the market has no withholding at source: the fields are not offered there.
      taxWithheld: this.countryPack.pack()?.withholding.applies === false ? 0 : Number(value.taxWithheld ?? 0),
      incomeTaxWithheld:
        this.countryPack.pack()?.withholding.applies === false ? 0 : Number(value.incomeTaxWithheld ?? 0),
      taxToCost: Number(value.taxToCost ?? 0),
      taxProportional: Number(value.taxProportional ?? 0),
      exciseAmount: Number(value.exciseAmount ?? 0),
      otherTaxes: Number(value.otherTaxes ?? 0),
      serviceCharge: Number(value.serviceCharge ?? 0),
      attachmentIds: this.isEditMode() ? undefined : this.attachments().map((attachment) => attachment.id),
    };
    this.submit(dto);
  }

  /** The server found a live bill of this supplier, date and total, and nothing to tell them apart. */
  private async confirmPossibleDuplicate(dto: CreateVendorBillDto, error: unknown): Promise<void> {
    const params = (error as { error?: { params?: Record<string, unknown> } })?.error?.params ?? {};
    const confirmed = await this.dialog.confirm({
      title: 'accounts_payable.form.possible_duplicate_title',
      message: 'accounts_payable.possible_duplicate_bill',
      messageParams: params,
      confirmText: 'accounts_payable.form.confirm_possible_duplicate',
      variant: 'warning',
    });
    if (!confirmed) return;
    this.isLoading.set(true);
    this.submit({ ...dto, allowPossibleDuplicate: true });
  }

  private submit(dto: CreateVendorBillDto): void {
    const operation = this.isEditMode()
      ? this.accountsPayable.updateVendorBill(
          this.billId() as string,
          stripLines(dto) as UpdateVendorBillDto,
        )
      : this.accountsPayable.createVendorBill(dto, this.draftKey);

    operation.subscribe({
      next: (bill) => {
        this.notifications.showSuccess(
          this.isEditMode()
            ? 'accounts_payable.form.invoice_updated'
            : 'accounts_payable.form.invoice_created',
        );
        this.isLoading.set(false);
        // The bill was the message's only one: the message is done and leaves the mail inbox.
        const source = this.mailSource();
        if (source?.single && !this.isEditMode()) this.inboundMail.dismiss('BILLS', source.messageId).subscribe({ error: () => undefined });
        //  Esta ventana ya cumplió: el registro existe y la página se va a la lista. Si se dejara
        //  abierta seguiría anunciándose como «el formulario nuevo», y el siguiente clic en «Nuevo»
        //  la enfocaría con el documento ya guardado dentro. Ver `TabContext.close`.
        void this.router.navigate(['/accounts-payable', bill.id]).then(() => this.tab?.close());
      },
      error: (error: unknown) => {
        // Nothing on the document tells it from one already recorded: ask, rather than refuse.
        if (!this.isEditMode() && !dto.allowPossibleDuplicate && serverKey(error) === 'accounts_payable.possible_duplicate_bill') {
          this.isLoading.set(false);
          void this.confirmPossibleDuplicate(dto, error);
          return;
        }
        // The server's own message, not a generic one. Every rejection this screen produced was
        // reported as "could not save the bill", which is why a DTO that could never validate went
        // unnoticed for as long as it did.
        this.notifications.showHttpError(error, 'accounts_payable.form.error_saving_invoice');
        this.isLoading.set(false);
      },
    });
  }
}

function serverKey(error: unknown): string {
  return String((error as { error?: { messageKey?: unknown } })?.error?.messageKey ?? '');
}

/** What a bill line is built from: typed in, loaded from a saved bill, or carried from an order. */
interface BillLineSeed {
  product: string;
  quantity: number;
  unitPrice: number;
  expenseAccountId?: string;
  productId?: string;
  purchaseOrderLineId?: string;
  taxRate?: number;
  nature?: 'GOODS' | 'SERVICES';
}


function stripLines(dto: CreateVendorBillDto): Omit<CreateVendorBillDto, 'lines'> {
  const { lines: _lines, ...rest } = dto;
  return rest;
}
