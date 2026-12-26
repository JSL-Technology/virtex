import { rateRange } from '../../../shared/validators/rate-range.validator';
import {
  RATE_LIMITS,
  addDaysToIsoDate,
  earlyPaymentDiscountOffer,
  paymentSchedule,
  termCreditDays,
  type EarlyPaymentDiscountOffer,
  type PaymentScheduleLine,
} from '@virtex/shared/types';
import { PaymentTermOption, PaymentTermsService } from '../../../core/api/payment-terms.service';
import { VxPaymentTermSelectComponent } from '../../../shared/components/payment-term-select';
import { VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import {
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
  computed,
  ChangeDetectionStrategy,
  ViewChild,
  effect,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { Observable, Subject, catchError, debounceTime, merge, of, switchMap, tap } from 'rxjs';
import { PriceListsService } from '../../masters/data/price-lists.service';
import { FormBuilder, FormGroup, FormArray, Validators, ReactiveFormsModule } from '@angular/forms';
import { TranslateService } from '@ngx-translate/core';
import { translateOrLiteral, VxNumberInputDirective, tenantToday } from '@virtex/shared/ui-i18n';
import { Router, RouterLink, ActivatedRoute } from '@angular/router';
import { CommonModule } from '@angular/common';
import {
  Invoice,
  InvoicesService,
  CreateInvoiceDto,
  CreateInvoiceLine,
  InvoicePreview,
  InvoicingContext,
  TaxTreatment,
} from '../../../core/services/invoices';
import { CustomersService } from '../../../core/api/customers.service';
import { InventoryService } from '../../../core/api/inventory.service';
import { CurrenciesService, Currency } from '../../../core/api/currencies.service';
import { Customer } from '../../../core/models/customer.model';
import { Product } from '../../../core/models/product.model';
import { NotificationService } from '../../../core/services/notification';
import { InvoiceToolbarComponent } from '../components/invoice-toolbar/invoice-toolbar.component';
import { InvoiceSelectionDialogComponent } from '../components/invoice-selection-dialog/invoice-selection-dialog.component';
import { DraftShellComponent, DraftProblem, draftProblems } from '../../../shared/components/gestures';
import { VX_SELECT } from '../../../shared/components/select';
import { CustomerQuickCreateComponent } from '../../contacts/customer-quick-create/customer-quick-create.component';
import { FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { LivePreview } from '../../../core/data/live-preview';
import { VxFieldErrorComponent } from '../../../shared/components/field-error';
import { VxAmountComponent } from '../../../shared/components/amount';
import { VxTabsComponent, VxTab } from '../../../shared/components/tabs';
import { VxDateFieldComponent, dateOrder } from '../../../shared/components/date';
import { PercentInputDirective } from '../../../shared/directives/percent-input.directive';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { PaymentMethodRow, PaymentMethodsService } from '../../../core/api/payment-methods.service';
import { VxFiscalFieldsComponent, answeredFiscalFields, syncFiscalFieldControls } from '../../../shared/components/fiscal-fields';

/**
 * Issuing a sales document.
 *
 * ## What changed and why
 *
 * The form used to open with `USD` and an 18 % rate on every line, for every market — so a Mexican
 * tenant saw the Dominican rate and a Dominican one invoiced in dollars by default. Neither is
 * something a client can know, so both now come from `GET /invoices/context`, together with the
 * fiscal document types the tenant may actually issue and whether its market's tax base needs
 * configuring at all.
 *
 * The totals shown here are an ESTIMATE, computed only so the operator sees the shape of the
 * document as they type. The figures that end up on the comprobante are the server's: the request
 * carries quantities, prices and intent, never amounts.
 */
@Component({
  selector: 'app-new-invoice-page',
  standalone: true,
  imports: [VxNumberInputDirective, PercentInputDirective, VxFiscalFieldsComponent,
    CommonModule,
    ReactiveFormsModule,
    RouterLink,
    InvoiceToolbarComponent,
    InvoiceSelectionDialogComponent,
    TranslateModule,
    ...FORMAT_PIPES,
    DraftShellComponent,
    VxBranchPickerComponent,
    ...VX_SELECT,
    CustomerQuickCreateComponent,
    ...VX_FORM_A11Y, VxFieldErrorComponent, VxAmountComponent, VxTabsComponent, VxDateFieldComponent, VxPaymentTermSelectComponent],
  templateUrl: './new.page.html',
  styleUrls: ['./new.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewInvoicePage implements OnInit {
  /** La ventana que hospeda esta página, cuando la hay. Nula si la monta el router. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private fb = inject(FormBuilder);
  protected router = inject(Router);
  private route = inject(ActivatedRoute);
  /**
   * The draft being edited, when the page was opened at `invoices/:id/edit` (QA-005). A draft
   * exists to be corrected before it is issued; the API always allowed it (`PUT /invoices/:id`) but
   * no screen called it, so a mistake in a draft could only be fixed by deleting it.
   */
  readonly editingNumber = signal<string | null>(null);
  private invoicesService = inject(InvoicesService);
  /** One per form opened: every attempt to create THIS invoice shares the idempotency key. */
  private readonly draftKey = crypto.randomUUID();
  private customersService = inject(CustomersService);
  private inventoryService = inject(InventoryService);
  private currenciesService = inject(CurrenciesService);
  private notificationService = inject(NotificationService);
  private readonly countryPack = inject(CountryPackService);
  private readonly paymentMethodsService = inject(PaymentMethodsService);
  /** The company's payment terms (ARQ-11): what the due date and the schedule come from. */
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
      if (this.invoiceForm) this.applyPaymentTerms();
    });
  });
  private readonly priceListsApi = inject(PriceListsService);
  /** Lines whose price follows the price list; see `repriceLines`. */
  private readonly repriceRequests = new Subject<void>();

  invoiceForm: FormGroup;

  // ── What the company's market has (its country pack, QA C-06) ───────────────
  //
  // The withholding card, the fiscal-document section and the payment-method list were the same
  // for every market — the Dominican ones — so a US invoice offered «Withholding at source». Each is
  // now shown only where the market has it, and the decision is the pack's, not a country name here.

  /** Withholding at source exists in the market. */
  readonly withholdingApplies = this.countryPack.withholding;
  /** The market is known to have none (false while the pack loads, so nothing is dropped early). */
  readonly withholdingAbsent = computed(() => this.countryPack.pack()?.withholding.applies === false);
  /** Sales documents carry an authority number (NCF, CFDI folio…). */
  readonly fiscalNumbering = this.countryPack.fiscalNumbering;
  /** The market has no authority numbering at all: the document is numbered internally, and that is complete. */
  readonly numberedInternally = computed(() => this.countryPack.pack()?.documents.fiscalNumbering === false);
  /** The company keeps its own payment methods (ACH, Zelle…) rather than the authority's fixed list. */
  readonly ownPaymentMethods = computed(() => this.countryPack.pack()?.paymentMethods.catalogue === 'EDITABLE');
  readonly paymentMethods = signal<PaymentMethodRow[]>([]);
  /** The rate is determined from the buyer's state, not chosen per line (US sales tax). */
  readonly taxByDestination = computed(() => this.context()?.taxModel === 'BY_JURISDICTION');
  readonly registeredJurisdictions = computed(() => this.context()?.registeredJurisdictions ?? []);
  /** LOC-03: only a market where no registration means no tax may say the invoice goes out untaxed. */
  readonly untaxedWithoutRegistration = computed(() => this.context()?.untaxedWithoutRegistration === true);
  /**
   * The header of the tax column: what the company's market calls its principal consumption tax.
   *
   * Verbatim from the market's own declaration, so Honduras reads ISV, Panama ITBMS and Peru IGV
   * without a wording patch per market — the regional patches carried this for five of nineteen and
   * the rest read the neutral «Impuesto». Null until the pack arrives; the template then translates
   * the neutral key, which is the right thing to show while the market is unknown.
   */
  readonly taxColumnHeader = computed(() => this.countryPack.pack()?.taxes.principalName ?? null);

  /** The server's figures for the document as it stands; see `requestPreview`. */
  private readonly preview = new LivePreview<CreateInvoiceDto, InvoicePreview>(
    (payload) => this.invoicesService.preview(payload),
    this.destroyRef,
  );
  /**
   * Los productos que este formulario ha visto, por id.
   *
   * Mismo motivo que con los clientes: el catálogo ya no se descarga entero, pero las líneas
   * siguen necesitando el REGISTRO y no solo el id —el aviso de existencias insuficientes lee el
   * stock—. Así que en vez de una lista de todos, se recuerdan los que han pasado por delante.
   */
  private readonly productsById = new Map<string, Product>();

  /** Busca productos en el servidor. Campo de función: `vx-select` lo recibe como entrada. */
  protected readonly searchProducts = (query: string, limit: number): Observable<Product[]> =>
    this.inventoryService
      .searchProducts(query, limit)
      .pipe(tap((products) => products.forEach((product) => this.rememberProduct(product))));

  /** Nombra el producto que un id designa: una factura copiada llega con líneas de catálogo. */
  protected readonly resolveProduct = (id: string): Observable<Product> =>
    this.inventoryService.getProductById(id).pipe(tap((product) => this.rememberProduct(product)));

  protected readonly productName = (product: Product): string => product.name;
  protected readonly productId = (product: Product): string => product.id;
  protected readonly productSku = (product: Product): string | null =>
    (product as { sku?: string }).sku ?? null;

  private rememberProduct(product: Product): void {
    this.productsById.set(product.id, product);
  }

  /** Una línea que vuelve a texto libre deja de tener existencias que vigilar. */
  private forgetProduct(id: string | null | undefined): void {
    if (id) this.productsById.delete(id);
  }
  currencies = signal<Currency[]>([]);
  context = signal<InvoicingContext | null>(null);
  isSaving = signal(false);
  activeTab = signal<'content' | 'logistics' | 'finance'>('content');

  /** Las secciones del documento. Declaradas como datos porque `vx-tabs` las dibuja. */
  protected readonly TABS: VxTab[] = [
    { id: 'content', labelKey: 'invoices.new.content' },
    { id: 'finance', labelKey: 'invoices.new.tax_collection' },
  ];

  /**
   * Document types the tenant may issue. Empty in a market with no stamping regime.
   *
   * The labels used to be a hardcoded record of the twelve Dominican comprobantes, in Spanish, in
   * this file — which is why no other market could present a type even after its adapter existed.
   * The server names each type with a translation key and the catalogue holds the wording.
   */
  fiscalTypes = computed(() => {
    const types = this.context()?.fiscalDocumentTypes ?? [];
    // A delivery free of charge travels only on the types its market names (F-07).
    const gratuitous = this.gratuitousTypes();
    return this.gratuitous() && gratuitous ? types.filter((type) => gratuitous.includes(type.code)) : types;
  });

  /**
   * A delivery free of charge — a sample, a gift — offered only where the market has one (F-07):
   * the lines state the goods' value, the tax on it is the company's, and the customer owes
   * nothing, so the payment, discount, service-charge and withholding fields do not apply.
   */
  readonly gratuitousOffer = computed(() => this.context()?.gratuitousTransfer ?? null);
  private readonly gratuitousTypes = computed(() => this.gratuitousOffer()?.documentTypes ?? null);
  readonly gratuitous = signal(false);

  /** What the market's authority asks of each document, with the company's own answer. */
  readonly documentFiscalFields = computed(() => this.context()?.documentFiscalFields ?? []);
  readonly documentFiscalDefaults = computed(() =>
    Object.fromEntries(this.documentFiscalFields().map((field) => [field.key, field.companyAnswer])),
  );

  get fiscalAttributesGroup(): FormGroup {
    return this.invoiceForm.get('fiscalAttributes') as FormGroup;
  }

  /**
   * The types, grouped where the market has two kinds — electronic (e-CF) and traditional (NCF) —
   * and within each group the ones the company can issue now first. The rest stay visible but
   * disabled, each saying what it lacks («sin rango vigente», «falta el certificado»), because a
   * missing option explains nothing and an enabled one that fails on «Issue» explains it too late
   * (QA U57).
   */
  fiscalTypeGroups = computed(() => {
    const types = this.fiscalTypes();
    const ordered = (list: typeof types) => [
      ...list.filter((t) => t.issuable !== false && t.available !== false),
      ...list.filter((t) => t.issuable === false || t.available === false),
    ];
    const electronic = types.filter((t) => t.electronic === true);
    const traditional = types.filter((t) => t.electronic === false);
    const unclassified = types.filter((t) => t.electronic === undefined);
    return [
      { labelKey: 'invoices.new.fiscal_group_electronic', types: ordered(electronic) },
      { labelKey: 'invoices.new.fiscal_group_traditional', types: ordered(traditional) },
      { labelKey: null, types: ordered(unclassified) },
    ].filter((group) => group.types.length > 0);
  });

  /** What «automatic» will issue, in words: the kind the server will issue it as. */
  automaticTypeLabelKey = computed(() => {
    switch (this.context()?.automaticKind) {
      case 'TRADITIONAL':
        return 'invoices.new.automatic_traditional';
      case 'ELECTRONIC':
        return 'invoices.new.automatic_electronic';
      default:
        return 'invoices.new.automatic_according_buyer';
    }
  });

  /** A type that cannot be issued now, and why — the reason is a catalogue key from the server. */
  fiscalTypeBlocked(type: { issuable?: boolean; available?: boolean }): boolean {
    return type.issuable === false || type.available === false;
  }

  /** Tax rates the market levies, for the per-line selector. */
  taxRates = computed(() => this.context()?.taxRates ?? []);

  /** Whether the tenant can issue at all, and what is missing when it cannot. */
  blockers = computed(() => this.context()?.missing ?? []);

  /**
   * One gap, worded for the reader.
   *
   * The banner printed these raw, so the gap this screen exists to explain appeared as
   * `invoices.gaps.fiscal_sequence`. `translateOrLiteral` because the list mixes catalogue keys
   * with prose the provisioner still writes out; prose is printed, keys are looked up.
   */
  blockerText(gap: string): string {
    return translateOrLiteral(this.translate, gap);
  }

  constructor() {
    this.invoiceForm = this.fb.group({
      customerId: ['', Validators.required],
      issueDate: [today(), Validators.required],
      dueDate: [today(), Validators.required],
      // A term chosen on the invoice (ARQ-11). Empty: the customer's, else the company default.
      paymentTermId: [null as string | null],
      // Filled from the tenant's context once it loads; never assumed.
      currencyCode: ['', Validators.required],
      // Proposed by the picker (the person's default branch); absent for a company without branches.
      branchId: [null as string | null],
      fiscalDocumentType: [''],
      // What the authority asks of this document (`InvoicingContext.documentFiscalFields`); an
      // empty answer declares the company's (audit 2026-12-13, F-06).
      fiscalAttributes: this.fb.group({}),
      gratuitous: [false],
      paymentMethod: ['CASH'],
      // The company's own method, by code, in a market where it keeps its own list.
      paymentMethodCode: [''],
      documentDiscountRate: [0, [rateRange(RATE_LIMITS.discount.min, RATE_LIMITS.discount.max)]],
      serviceChargeRate: [0, [rateRange(RATE_LIMITS.serviceCharge.min, RATE_LIMITS.serviceCharge.max)]],
      taxWithholdingRate: [0, [rateRange(RATE_LIMITS.tax.min, RATE_LIMITS.tax.max)]],
      incomeTaxWithholdingRate: [0, [rateRange(RATE_LIMITS.tax.min, RATE_LIMITS.tax.max)]],
      //  Por qué la retención difiere de la del régimen del comprador. El servidor rechaza una tasa
      //  distinta sin razón; el formulario ofrecía las tasas y no la razón, así que cualquier
      //  excepción acababa en un error que no se podía resolver desde aquí.
      withholdingOverrideReason: ['', [Validators.maxLength(500)]],
      notes: [''],
      lineItems: this.fb.array([this.createLineItem()]),
    },
      {
        //  El orden de las dos fechas, que no comprobaba nadie: un rango invertido se
        //  guardaba tal cual. El error cae en el grupo Y en el control tardío, para que
        //  el resumen del armazón de borrador pueda nombrar un campo.
        validators: dateOrder('issueDate', 'dueDate'),
      },
    );
  }

  ngOnInit(): void {
    this.invoiceForm
      .get('gratuitous')!
      .valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((value: boolean) => this.applyGratuitous(Boolean(value)));
    this.loadContext();
    this.loadPaymentMethods();
    //  Los clientes ya NO se descargan enteros al abrir: el campo los busca en el servidor. Ver
    //  `searchCustomers` más abajo.
    this.currenciesService.getCurrencies().subscribe((data) => this.currencies.set(data));
    if (this.editingId) this.loadDraft(this.editingId);
    else this.checkCopyFrom();

    //  El vencimiento sale de las condiciones del cliente, no del día de hoy.
    //
    //  Nacía igual a la fecha de emisión —«al contado»— para todo el mundo, incluidos los clientes
    //  a los que el negocio da treinta días, y el informe de antigüedad los declaraba vencidos a la
    //  mañana siguiente. Se recalcula al elegir cliente y al mover la emisión; si alguien escribe
    //  un vencimiento a mano, se respeta (ver `dueDateTouched`).
    merge(
      this.invoiceForm.get('customerId')!.valueChanges,
      this.invoiceForm.get('issueDate')!.valueChanges,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyPaymentTerms());
    //  Elegir una condición vuelve a dejar que ella decida el vencimiento, aunque antes se hubiera
    //  escrito una fecha a mano (ARQ-11).
    this.invoiceForm
      .get('paymentTermId')!
      .valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((id) => {
        if (id) this.dueDateTouched = false;
        this.applyPaymentTerms();
      });

    //  El precio de cada línea sigue la lista de precios del cliente (FAC-PL-01): se recalcula al
    //  cambiar de cliente, de moneda, de fecha o de cantidad, salvo en las líneas cuyo precio
    //  alguien escribió a mano. `switchMap`: la respuesta a una pregunta ya superada no pisa la
    //  de la vigente.
    merge(
      this.invoiceForm.get('customerId')!.valueChanges,
      this.invoiceForm.get('currencyCode')!.valueChanges,
      this.invoiceForm.get('issueDate')!.valueChanges,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.repriceRequests.next());
    this.repriceRequests
      .pipe(
        debounceTime(250),
        switchMap(() => {
          const { customerId, currencyCode, issueDate } = this.invoiceForm.getRawValue();
          const targets = this.lineItems.controls.filter(
            (line) => line.get('productId')?.value && line.get('autoPrice')?.value,
          );
          if (targets.length === 0) return of(null);
          const lines = targets.map((line) => ({
            productId: line.get('productId')!.value as string,
            quantity: Number(line.get('quantity')!.value) || 1,
          }));
          return this.priceListsApi
            .resolvePrices({ customerId, currencyCode, date: issueDate, lines })
            .pipe(
              catchError(() => of(null)),
              switchMap((priced) => of(priced && { targets, priced })),
            );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((answer) => {
        if (!answer) return;
        answer.priced.forEach((priced, k) => {
          const line = answer.targets[k];
          //  La línea pudo cambiar de producto, o alguien pudo escribir su precio, mientras tanto.
          if (!line.get('autoPrice')?.value || line.get('productId')?.value !== priced.productId) return;
          line.patchValue({
            ...(priced.price !== null ? { unitPrice: priced.price } : {}),
            priceListName: priced.source === 'PRICE_LIST' ? priced.priceListName : '',
          });
        });
      });

    this.invoiceForm
      .get('dueDate')!
      .valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (!this.settingDueDate) {
          // A date typed by hand is the invoice's own: one installment on it, no term (ARQ-11).
          this.dueDateTouched = true;
          this.invoiceForm.get('paymentTermId')!.setValue(null, { emitEvent: false });
        }
        this.syncPaymentMethod();
      });

    this.invoiceForm.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.requestPreview());
    this.requestPreview();
  }

  private loadContext(): void {
    this.invoicesService.context().subscribe({
      next: (context) => {
        this.context.set(context);
        syncFiscalFieldControls(this.fiscalAttributesGroup, context.documentFiscalFields ?? [], this.fb, { required: false });
        // The tenant's today, not the browser's: see `InvoicingContext.today`. A date the person
        // already picked is left alone.
        const issueDate = this.invoiceForm.get('issueDate');
        if (issueDate && context.today && !issueDate.dirty) {
          issueDate.setValue(context.today, { emitEvent: false });
          this.applyPaymentTerms();
        }
        this.invoiceForm.patchValue(
          {
            currencyCode: context.baseCurrency ?? '',
            fiscalDocumentType: '',
            // The legal service charge is opt-in per document; it defaults to off, and the market's
            // rate is offered rather than a number the client invented.
            serviceChargeRate: 0,
          },
          { emitEvent: false },
        );
        // Line defaults follow the market's standard rate.
        this.lineItems.controls.forEach((control) =>
          control.patchValue({ taxRate: context.taxRates[0] ?? 0 }, { emitEvent: false }),
        );
        // A tenant that cannot issue yet is told so by the banner at the top of the form, which
        // lists each gap and links to where it is fixed. It used to be told twice: the same
        // sentence also came up as a red «Error» toast that covered the title (QA U52). Nothing
        // failed — it is the company's state — so the page states it once, where it stays.
        //  El borrador va DESPUÉS de los valores por defecto del contexto, que si no lo pisarían.
        if (this.pendingDraft) this.applyDraft();
      },
      error: () =>
        this.notificationService.showError('invoices.new.invoicing_configuration_could_not_loaded'),
    });
  }

  /**
   * The company's active payment methods, for a market where it keeps its own.
   *
   * Choosing one also sets the settlement kind (`paymentMethod`) the server and the e-invoicing
   * adapters read, so the two controls cannot disagree.
   */
  private loadPaymentMethods(): void {
    this.paymentMethodsService.active().subscribe({
      next: (methods) => {
        this.paymentMethods.set(methods);
        this.syncPaymentMethod();
      },
      error: () => this.paymentMethods.set([]),
    });
    this.invoiceForm
      .get('paymentMethodCode')!
      .valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((code: string) => {
        const method = this.paymentMethods().find((row) => row.code === code);
        if (method) this.invoiceForm.get('paymentMethod')!.setValue(method.kind, { emitEvent: false });
      });
  }

  /** Whether the list of the company's own methods drives the payment-method field. */
  protected usesOwnPaymentMethods(): boolean {
    return this.ownPaymentMethods() && this.paymentMethods().length > 0;
  }

  // ── El cliente ─────────────────────────────────────────────────────────────
  /**
   * The customers this form has seen, by id.
   *
   * The page used to hold the tenant's whole customer book in a signal, because a native `<select>`
   * needs every option in the DOM. It does not any more — the field asks the server — but the form
   * still needs the RECORD and not just the id: the due date comes from the buyer's credit terms.
   * So instead of a list of everyone, this remembers the ones that have actually gone past: search
   * results, the one resolved from a copied invoice, the one just created.
   */
  private readonly customersById = new Map<string, Customer>();

  /**
   * Search the tenant's customers, server-side.
   *
   * An arrow-function FIELD and not a method: it is handed to `vx-select` as an input and a method
   * reference would arrive without `this`. Declaring it this way also keeps the identity stable
   * across change-detection cycles, so the field does not treat it as a new search on every tick.
   */
  protected readonly searchCustomers = (query: string, limit: number): Observable<Customer[]> =>
    this.customersService
      .searchCustomers(query, limit)
      .pipe(tap((customers) => customers.forEach((customer) => this.remember(customer))));

  /**
   * Name the customer an id refers to.
   *
   * Needed because a `customerId` can arrive without anyone having picked it — "copy from invoice"
   * does exactly that. Without this the field would sit empty over a control that is not empty.
   */
  protected readonly resolveCustomer = (id: string): Observable<Customer> =>
    this.customersService.getCustomerById(id).pipe(tap((customer) => this.remember(customer)));

  protected readonly customerName = (customer: Customer): string => customer.companyName;
  protected readonly customerId = (customer: Customer): string => customer.id;
  /** La segunda línea de cada fila: el documento fiscal, que es como se distinguen dos homónimos. */
  protected readonly customerTaxId = (customer: Customer): string | null =>
    customer.taxId ?? null;

  /** Lo tecleado cuando se pidió crear, para que el diálogo arranque con ello. */
  protected readonly newCustomerName = signal('');
  protected readonly creatingCustomer = signal(false);
  /** Por dónde le responde el diálogo al campo. Ver `createCustomer`. */
  private customerCreation: Subject<Customer | null> | null = null;

  /**
   * Open the inline creation dialog and hand the field back whatever comes of it.
   *
   * The subject is the whole mechanism: `vx-select` subscribes, this page shows a dialog, and the
   * dialog's answer — a customer, or `null` for "never mind" — travels back down it. The field
   * selects what arrives and returns focus to itself, so the operator resumes the invoice exactly
   * where they left it.
   */
  protected readonly createCustomer = (query: string): Observable<Customer | null> => {
    this.customerCreation?.complete();
    const answer = new Subject<Customer | null>();
    this.customerCreation = answer;
    this.newCustomerName.set(query);
    this.creatingCustomer.set(true);
    return answer.asObservable();
  };

  /** El diálogo terminó, de una manera o de la otra. */
  protected onCustomerCreationResolved(customer: Customer | null): void {
    this.creatingCustomer.set(false);
    if (customer) this.remember(customer);
    this.customerCreation?.next(customer);
    this.customerCreation?.complete();
    this.customerCreation = null;
  }

  /**
   * File a customer away, and re-date the document if it is the one on the form.
   *
   * The second half matters for the copied invoice: the id is patched in before the record it
   * names has arrived, so the terms cannot be applied at that moment. When the record lands, this
   * is the moment they can be.
   */
  private remember(customer: Customer): void {
    this.customersById.set(customer.id, customer);
    if (this.invoiceForm.get('customerId')?.value === customer.id) this.applyPaymentTerms();
  }

  /**
   * Set the due date from the chosen customer's credit terms.
   *
   * The customer's own days win; a customer with none falls back to the organization's default,
   * which the invoicing context carries. Zero days — due on receipt — is a real answer and is why
   * `null` and `0` are not treated alike.
   *
   * Never overrides a date the user typed: once they have set one by hand, this stops.
   */
  private applyPaymentTerms(): void {
    if (this.dueDateTouched) return;

    const issueDate = this.invoiceForm.getRawValue().issueDate as string;
    if (!issueDate) return;

    // The last installment's date: by when everything is due. With no term at all, on receipt.
    const term = this.termInForce();
    const dueDate = term ? addDaysToIsoDate(issueDate, termCreditDays(term)) : issueDate;

    const outer = this.settingDueDate;
    this.settingDueDate = true;
    this.invoiceForm.get('dueDate')!.setValue(dueDate, { emitEvent: false });
    this.settingDueDate = outer;
    this.syncPaymentMethod();
    this.termTick.update((n) => n + 1);
  }

  /**
   * The term the invoice falls due under, as the server will resolve it (ARQ-11): the one chosen
   * here, else the customer's, else the company default. Null when the date was typed by hand.
   */
  termInForce(): PaymentTermOption | null {
    if (this.dueDateTouched && !this.invoiceForm.get('paymentTermId')?.value) return null;
    const options = this.paymentTermOptions();
    const value = this.invoiceForm.getRawValue();
    const customer = this.customersById.get(value.customerId);
    return (
      options.find((term) => term.id === value.paymentTermId) ??
      options.find((term) => term.id === customer?.paymentTermId) ??
      options.find((term) => term.isDefault) ??
      null
    );
  }

  /** The customer's own term, for the selector's empty option. */
  customerTermId(): string | null {
    return this.customersById.get(this.invoiceForm.get('customerId')?.value)?.paymentTermId ?? null;
  }

  /** Bumped when the term or the dates move, so the schedule below is recomputed. */
  private readonly termTick = signal(0);

  /**
   * The installments the invoice will carry, as the server will compute them: the shared
   * `paymentSchedule` on what the customer pays. Shown when there is more than one, or a discount.
   */
  readonly schedulePreview = computed<{ lines: PaymentScheduleLine[]; discount: EarlyPaymentDiscountOffer | null } | null>(() => {
    this.termTick();
    this.paymentTermOptions();
    const totals = this.totals();
    const term = this.termInForce();
    const value = this.invoiceForm?.getRawValue();
    if (!term || !value?.issueDate) return null;
    const discount = earlyPaymentDiscountOffer(term, value.issueDate) ?? null;
    if (term.installments.length < 2 && !discount) return null;
    const currency = value.currencyCode || this.context()?.baseCurrency || 'USD';
    return { lines: paymentSchedule(term, value.issueDate, totals.netReceivable ?? totals.total ?? 0, currency), discount };
  });

  /**
   * Cash or credit, following the terms, until the person picks a method themselves.
   *
   * The control opened on «Cash» and stayed there, so an invoice due in thirty days was recorded
   * — and reported to the DGII — as a cash sale. The method is the person's call once they make
   * it; until then it says what the due date says.
   */
  private syncPaymentMethod(): void {
    const control = this.invoiceForm.get('paymentMethod');
    if (!control || control.dirty || this.paymentMethodChosen) return;
    const { issueDate, dueDate, paymentMethod } = this.invoiceForm.getRawValue();
    const method = dueDate && issueDate && dueDate > issueDate ? 'CREDIT' : 'CASH';

    // With the company's own methods, the same rule picks the first of the right kind («On account»
    // for a credit sale, «Cash» for one paid on the spot) until the person chooses.
    const codeControl = this.invoiceForm.get('paymentMethodCode');
    if (this.usesOwnPaymentMethods() && codeControl && !codeControl.dirty && !this.paymentMethodChosen) {
      const current = this.paymentMethods().find((row) => row.code === codeControl.value);
      if (current && current.kind !== 'CASH' && current.kind !== 'CREDIT') return;
      const match = this.paymentMethods().find((row) => row.kind === method);
      if (match && match.code !== codeControl.value) codeControl.setValue(match.code);
      return;
    }

    if (paymentMethod !== 'CASH' && paymentMethod !== 'CREDIT') return;
    if (method !== paymentMethod) control.setValue(method, { emitEvent: false });
  }

  /** A draft being edited already carries the method someone chose; the dates no longer pick it. */
  private paymentMethodChosen = false;

  /** True once the user has set a due date themselves; the terms stop deciding for them. */
  private dueDateTouched = false;
  /** Guards the flag above while this page is the one writing the field. */
  private settingDueDate = false;

  /**
   * The draft being edited (`/invoices/:id/edit`), or null for a new document.
   *
   * The server has always replaced a draft's contents (`PUT /invoices/:id`); no screen called it.
   * A draft could only be issued as it stood or discarded, and «Copiar de» on a draft sent the
   * person here with a `replaceDraft` parameter nothing read, so it created a second document.
   */
  readonly editingId = this.route.snapshot.paramMap.get('id');
  /** Loaded, waiting for the invoicing context, whose defaults would otherwise overwrite it. */
  private pendingDraft: Invoice | null = null;

  /** Whether the form states a withholding rate of its own, which the server checks against the regime. */
  statesWithholding(): boolean {
    const { taxWithholdingRate, incomeTaxWithholdingRate } = this.invoiceForm.getRawValue();
    return Boolean(numberOrUndefined(taxWithholdingRate) || numberOrUndefined(incomeTaxWithholdingRate));
  }

  private loadDraft(id: string): void {
    this.invoicesService.getInvoiceById(id).subscribe({
      next: (invoice) => {
        if (invoice.status !== 'Draft') {
          //  Un documento emitido no se edita: se corrige con una nota de crédito.
          this.notificationService.showError('invoices.new.only_drafts_can_be_edited');
          void this.router.navigate(['/invoices', id]);
          return;
        }
        // The title names the draft being edited (QA-005).
        this.editingNumber.set(invoice.invoiceNumber);
        this.pendingDraft = invoice;
        if (this.context()) this.applyDraft();
      },
      error: (err) => {
        this.notificationService.showHttpError(err, 'invoices.new.draft_could_not_be_loaded');
        void this.router.navigate(['/invoices']);
      },
    });
  }

  /** Puts the draft's stated contents in the form, exactly as they will be sent back. */
  private applyDraft(): void {
    const invoice = this.pendingDraft;
    if (!invoice) return;
    this.pendingDraft = null;

    //  Las fechas y la forma de pago son las que alguien guardó: las condiciones del cliente no
    //  las recalculan al cargar. Un borrador bajo un término de pago (ARQ-11) lo sigue: el mismo
    //  término da las mismas fechas; uno con una fecha escrita a mano la conserva.
    this.dueDateTouched = !invoice.paymentTermId;
    this.paymentMethodChosen = true;
    const overridden = Boolean(invoice.withholdingOverrideReason);
    this.invoiceForm.patchValue(
      {
        customerId: invoice.customerId,
        issueDate: invoice.issueDate.slice(0, 10),
        dueDate: invoice.dueDate.slice(0, 10),
        paymentTermId: invoice.paymentTermId ?? null,
        currencyCode: invoice.currencyCode,
        branchId: invoice.branchId ?? null,
        fiscalDocumentType: invoice.fiscalDocumentType ?? '',
        paymentMethod: invoice.paymentMethod,
        paymentMethodCode: invoice.paymentMethodCode ?? '',
        documentDiscountRate: invoice.documentDiscountRate ?? 0,
        serviceChargeRate: invoice.serviceChargeRate ?? 0,
        //  Sin excepción, la retención es la del régimen: no se envía tasa y el servidor la resuelve.
        taxWithholdingRate: overridden ? (invoice.withholdingOverrideTaxRate ?? 0) : 0,
        incomeTaxWithholdingRate: overridden ? (invoice.withholdingOverrideIncomeTaxRate ?? 0) : 0,
        withholdingOverrideReason: invoice.withholdingOverrideReason ?? '',
        notes: invoice.notes ?? '',
      },
      { emitEvent: false },
    );
    for (const field of this.documentFiscalFields()) {
      const declared = invoice.fiscalAttributes?.[field.key];
      const control = this.fiscalAttributesGroup.get(field.key);
      if (control && declared) control.setValue(declared, { emitEvent: false });
    }
    this.fillLines(invoice);
    //  Al final, porque `applyGratuitous` limpia lo que una entrega gratuita no puede llevar.
    this.invoiceForm.get('gratuitous')!.setValue(invoice.consideration === 'GRATUITOUS');

    this.invoiceForm.markAsPristine();
    this.requestPreview();
    if (this.route.snapshot.queryParamMap.get('pickSource')) {
      queueMicrotask(() => this.openCopyFrom());
    }
  }

  /** The document's lines, with the prices they carry: a stored price is not re-priced on load. */
  private fillLines(invoice: Invoice): void {
    this.lineItems.clear();
    for (const item of invoice.lineItems) {
      const group = this.createLineItem();
      group.patchValue(
        {
          productId: item.productId ?? '',
          description: item.description,
          quantity: item.quantity,
          unitPrice: item.price,
          discountRate: item.discountRate,
          taxTreatment: item.taxTreatment,
          taxRate: item.taxRate,
          autoPrice: false,
        },
        { emitEvent: false },
      );
      this.lineItems.push(group, { emitEvent: false });
    }
    if (this.lineItems.length === 0) this.lineItems.push(this.createLineItem(), { emitEvent: false });
  }

  private checkCopyFrom(): void {
    // A new invoice for this customer — from the customer's row menu (QA R3-B08).
    const presetCustomer = this.route.snapshot.queryParamMap.get('customerId');
    if (presetCustomer && !this.invoiceForm.get('customerId')!.value) {
      this.invoiceForm.get('customerId')!.setValue(presetCustomer);
    }
    const copyFromId = this.route.snapshot.queryParamMap.get('copyFrom');
    if (copyFromId) this.copyFromInvoice(copyFromId);
    //  «Copiar de» desde un borrador ya guardado abre el selector nada más llegar.
    if (this.route.snapshot.queryParamMap.get('pickSource')) {
      queueMicrotask(() => this.openCopyFrom());
    }
  }

  /** «Copiar de»: choose a document and bring its customer and lines into this one. */
  @ViewChild(InvoiceSelectionDialogComponent) private sourcePicker?: InvoiceSelectionDialogComponent;

  openCopyFrom(): void {
    this.sourcePicker?.open((invoice) => this.copyFromInvoice(invoice.id));
  }

  /**
   * A delivery free of charge carries no terms of payment: they are cleared, not merely hidden, so
   * what is previewed and sent is what the screen shows. A type chosen that may not carry one goes
   * back to automatic.
   */
  private applyGratuitous(gratuitous: boolean): void {
    this.gratuitous.set(gratuitous);
    if (!gratuitous) return;
    this.invoiceForm.patchValue(
      { documentDiscountRate: 0, serviceChargeRate: 0, taxWithholdingRate: 0, incomeTaxWithholdingRate: 0 },
      { emitEvent: false },
    );
    for (const line of (this.invoiceForm.get('lineItems') as FormArray).controls) {
      line.get('discountRate')?.setValue(0, { emitEvent: false });
    }
    const type = this.invoiceForm.get('fiscalDocumentType')!;
    if (type.value && !(this.gratuitousTypes() ?? []).includes(type.value)) type.setValue('', { emitEvent: false });
    this.invoiceForm.updateValueAndValidity();
  }

  private copyFromInvoice(copyFromId: string): void {
    this.invoicesService.getInvoiceById(copyFromId).subscribe((invoice) => {
      const note = this.translate.instant('invoices.new.copied_from_note', {
        number: invoice.fiscalNumber ?? invoice.invoiceNumber,
      });
      this.invoiceForm.patchValue({
        customerId: invoice.customerId,
        currencyCode: invoice.currencyCode,
        paymentMethod: invoice.paymentMethod,
        paymentMethodCode: invoice.paymentMethodCode ?? '',
        notes: `${note} ${invoice.notes ?? ''}`.trim(),
      });
      // What the copied document declared, where it differs from what the company declares now:
      // a lease copied is a lease again. The same answer as the company's is left empty, so the
      // copy follows the company if its answer changes before this one is issued.
      for (const field of this.documentFiscalFields()) {
        const declared = invoice.fiscalAttributes?.[field.key];
        const control = this.fiscalAttributesGroup.get(field.key);
        if (control && declared && declared !== field.companyAnswer) control.setValue(declared);
      }

      this.fillLines(invoice);
      this.invoiceForm.markAsDirty();
      this.requestPreview();
      this.notificationService.showInfo('invoices.new.data_loaded_from_invoice_number', { invoiceNumber: invoice.invoiceNumber });
    });
  }

  get lineItems(): FormArray {
    return this.invoiceForm.get('lineItems') as FormArray;
  }

  createLineItem(): FormGroup {
    const group: FormGroup = this.fb.group({
      productId: [''],
      description: [''],
      // Fractional quantities: hours, kilos, litres, partial packs.
      quantity: [1, [Validators.required, Validators.min(0.000001)]],
      unitPrice: [0, [Validators.required, Validators.min(0)]],
      discountRate: [0, [rateRange(RATE_LIMITS.discount.min, RATE_LIMITS.discount.max)]],
      taxTreatment: ['TAXED' as TaxTreatment],
      taxRate: [this.context()?.taxRates[0] ?? 0, [rateRange(RATE_LIMITS.tax.min, RATE_LIMITS.tax.max)]],
      //  De la página, no del documento (no se envían): si el precio sigue a la lista de precios y
      //  qué lista lo puso. Escribir un precio a mano apaga lo primero (ver `onUnitPriceTyped`).
      autoPrice: [false],
      priceListName: [''],
    });
    group
      .get('quantity')!
      .valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (group.get('autoPrice')?.value) this.repriceRequests.next();
      });
    return group;
  }

  /** A price typed by hand is the price: the list stops moving it. The server records both. */
  onUnitPriceTyped(index: number): void {
    this.lineItems.at(index).patchValue({ autoPrice: false, priceListName: '' }, { emitEvent: false });
  }

  addLineItem(): void {
    this.lineItems.push(this.createLineItem());
  }

  removeLineItem(index: number): void {
    if (this.lineItems.length > 1) this.lineItems.removeAt(index);
  }

  /** Selecting a catalogue item fills the line from the catalogue, including its tax treatment. */
  onProductSelect(index: number, product: Product | null): void {
    const control = this.lineItems.at(index);
    //  El producto llega del campo, no de una lista que la página tuviera cargada: el catálogo ya
    //  no se descarga entero. Limpiarlo devuelve la línea a texto libre y deja lo tecleado.
    if (!product) {
      this.forgetProduct(control.get('productId')?.value);
      return;
    }
    this.rememberProduct(product);

    const treatment = (product as { taxTreatment?: TaxTreatment }).taxTreatment ?? 'TAXED';

    control.patchValue({
      description: product.name,
      //  The catalogue price at once, then the list's when the server answers.
      unitPrice: product.price,
      autoPrice: true,
      priceListName: '',
      taxTreatment: treatment,
      taxRate: this.rateForProduct(product as { taxRate?: number }, treatment),
    });
    this.repriceRequests.next();
  }

  /**
   * The rate a catalogue line should carry.
   *
   * `products.tax_rate` defaults to 0 while `products.tax_treatment` defaults to `TAXED`, and the
   * product form has no control for either — so every product in the catalogue arrives as "taxed
   * at zero per cent", which is not a tax position, it is an unconfigured column. The line used to
   * take that 0 through `??`, which only falls back on null and undefined: picking any product
   * silently moved the line from the tenant's 18 % to 0 %, the document was stored with the whole
   * amount in `exemptTotal`, and the invoice went out under-declaring ITBIS while the line still
   * read "Taxed" on screen.
   *
   * Zero-rating is expressed by the TREATMENT (`ZERO_RATED`, `EXEMPT`), which is respected here
   * untouched. A rate of zero under `TAXED` means nobody set one, so the tenant's own first rate
   * applies — the same value the line carries before a product is chosen.
   */
  private rateForProduct(product: { taxRate?: number }, treatment: TaxTreatment): number {
    if (treatment !== 'TAXED') return 0;
    const configured = product.taxRate;
    return configured && configured > 0 ? configured : (this.taxRates()[0] ?? 0);
  }

  /** A line billing a stocked good beyond what is on hand. Shown, never silently accepted. */
  stockShortfall(index: number): number {
    const control = this.lineItems.at(index);
    const product = this.productsById.get(control.get('productId')?.value);
    // A service is not stocked, so it can never be short: the line used to warn that billing one
    // hour of delivery was "1 units short of the stock on hand".
    if (!product || (product as { kind?: string }).kind === 'SERVICE') return 0;
    const quantity = Number(control.get('quantity')?.value) || 0;
    const available = Number((product as { stock?: number }).stock ?? 0);
    return quantity > available ? quantity - available : 0;
  }

  hasStockShortfall(): boolean {
    return this.lineItems.controls.some((_, index) => this.stockShortfall(index) > 0);
  }

  /**
   * A live preview of the document, using the same rules the server applies.
   *
   * It is deliberately labelled an estimate in the template: the authoritative figures are the ones
   * the server returns, and the request never carries an amount.
   */
  /**
   * What the server says the document comes to.
   *
   * ## Why this is no longer computed here
   *
   * It was, and it had already diverged. The page charged tax on each line's subtotal *before* the
   * document discount, which is the defect the server spent a release fixing; it knew nothing of
   * excise; and it applied whatever withholding rate the form carried, where the server resolves
   * it from the buyer's fiscal regime. So the operator watched one figure while composing and was
   * issued another — and the page was a second implementation of arithmetic that has one correct
   * home.
   *
   * The form now asks. `POST /invoices/preview` runs the same code that will issue the document
   * and writes nothing, so what is on screen is what will be on the comprobante.
   */
  readonly totals = computed<InvoicePreview>(() => this.preview.value() ?? EMPTY_TOTALS);

  /** True while a preview is in flight, so the panel can say the figures are being recomputed. */
  readonly totalsPending = this.preview.pending;

  /**
   * Why there are no figures, when there are none: a field out of range, or a refused preview.
   * The panel says so instead of showing 0.00, which read as «this invoice comes to nothing»
   * (QA-001).
   */
  readonly totalsUnavailable = computed<'invalid' | 'failed' | null>(() => {
    const status = this.preview.state().status;
    return status === 'invalid' || status === 'failed' ? status : null;
  });

  /**
   * The form is enough to price.
   *
   * A preview needs a customer (whose regime decides the withholding) and at least one line with a
   * quantity. Below that there is nothing to ask for, and asking would answer 400 on every
   * keystroke of an empty form.
   */
  private canPreview(): boolean {
    const value = this.invoiceForm.getRawValue();
    if (!value.customerId || !value.issueDate || !value.dueDate) return false;
    const lines = value.lineItems as Array<Record<string, unknown>>;
    // El servidor exige que cada línea lleve un producto o una descripción (y una cantidad > 0).
    // Sin esto, la línea vacía inicial disparaba un preview que respondía 400 en cada pulsación.
    return (
      lines.length > 0 &&
      lines.every((line) => {
        const hasConcept = !!line['productId'] || !!(line['description'] as string)?.trim();
        return Number(line['quantity']) > 0 && hasConcept;
      })
    );
  }

  /**
   * Ask the server to price the document as it stands.
   *
   * Debounced through a subject rather than called per keystroke: the figures are worth a request,
   * a request per character is not. `switchMap` drops the answer to a superseded question, so a
   * slow response cannot overwrite a newer one.
   */
  private requestPreview(): void {
    if (!this.canPreview()) {
      this.preview.hold('idle');
      return;
    }
    // A rate out of range would be refused (`@IsRate`); the field already says why, and the panel
    // says the figures wait for it, rather than asking a question whose answer is known.
    if (this.pricingInvalid()) {
      this.preview.hold('invalid');
      return;
    }
    this.preview.request(this.buildPayload(false));
  }

  /** A control that enters the price fails its own validation. */
  private pricingInvalid(): boolean {
    return (
      this.lineItems.invalid ||
      PRICING_CONTROLS.some((name) => this.invoiceForm.get(name)?.invalid ?? false)
    );
  }

  /** Save without issuing: no fiscal number is consumed and nothing is posted. */
  /** Qué falta antes de guardar o emitir. Entra en las líneas y nombra la que falla. */
  readonly problems = signal<DraftProblem[]>([]);

  saveDraft(): void {
    this.submit(false);
  }

  /** Issue: assigns the fiscal number, posts the ledger entry and transmits the e-CF. */
  issue(): void {
    this.submit(true);
  }

  /**
   * The request body, built once and used both to preview and to save.
   *
   * It carries quantities, prices and intent — never amounts. The totals come back from the
   * server, which is the only place the document arithmetic exists.
   */
  private buildPayload(issue: boolean): CreateInvoiceDto {
    const value = this.invoiceForm.getRawValue();
    const gratuitous = this.gratuitous();
    return {
      customerId: value.customerId,
      issueDate: value.issueDate,
      // A date typed by hand travels alone; otherwise the term does, and the server works out the
      // same dates this form shows (ARQ-11). Empty: the customer's term, else the company default.
      ...(this.dueDateTouched && !value.paymentTermId
        ? { dueDate: value.dueDate }
        : { paymentTermId: value.paymentTermId || undefined }),
      // El servidor valida `@Length(3,3)` y `@IsOptional` NO salta la cadena vacía: enviar
      // `currencyCode: ''` (antes de que el contexto del tenant cargue la moneda) devolvía 400
      // en cada preview. Vacío ⇒ undefined, y el backend resuelve la moneda por defecto.
      currencyCode: value.currencyCode || undefined,
      branchId: value.branchId || undefined,
      notes: value.notes || undefined,
      // A delivery free of charge states no payment, discount, charge or withholding: the server
      // refuses each by name rather than drop it.
      consideration: gratuitous ? 'GRATUITOUS' : undefined,
      paymentMethod: (!gratuitous && value.paymentMethod) || undefined,
      paymentMethodCode: (!gratuitous && this.usesOwnPaymentMethods() && value.paymentMethodCode) || undefined,
      // A market with no authority numbering has no document type to choose.
      fiscalDocumentType: (!this.numberedInternally() && value.fiscalDocumentType) || undefined,
      fiscalAttributes: nonEmpty(answeredFiscalFields(value.fiscalAttributes)),
      documentDiscountRate: gratuitous ? undefined : numberOrUndefined(value.documentDiscountRate),
      serviceChargeRate: gratuitous ? undefined : numberOrUndefined(value.serviceChargeRate),
      // Nothing is stated where the market has no withholding at source: the server refuses a rate
      // there rather than record an «override» of a regime that does not exist.
      taxWithholdingRate: gratuitous || this.withholdingAbsent() ? undefined : numberOrUndefined(value.taxWithholdingRate),
      incomeTaxWithholdingRate: gratuitous || this.withholdingAbsent()
        ? undefined
        : numberOrUndefined(value.incomeTaxWithholdingRate),
      withholdingOverrideReason: gratuitous || this.withholdingAbsent()
        ? undefined
        : (value.withholdingOverrideReason as string)?.trim() || undefined,
      issue,
      lineItems: (value.lineItems as Array<Record<string, unknown>>).map(
        (line): CreateInvoiceLine => ({
          productId: (line['productId'] as string) || undefined,
          description: (line['description'] as string) || undefined,
          quantity: Number(line['quantity']),
          unitPrice: numberOrUndefined(line['unitPrice']),
          discountRate: gratuitous ? undefined : numberOrUndefined(line['discountRate']),
          taxTreatment: line['taxTreatment'] as TaxTreatment,
          taxRate: numberOrUndefined(line['taxRate']),
        }),
      ),
    };
  }

  private submit(issue: boolean): void {
    if (this.invoiceForm.invalid) {
      this.invoiceForm.markAllAsTouched();
      //  «Revisa los campos marcados» obliga a buscarlos: en una factura de veinte líneas el campo
      //  marcado está fuera de la pantalla. El resumen nombra la línea concreta y lleva a ella.
      this.problems.set(draftProblems(this.invoiceForm, INVOICE_FIELD_LABELS));
      return;
    }
    if (issue && this.hasStockShortfall()) {
      //  No es un campo mal escrito: es que no hay existencias. Emitir lo rechazaría el servidor.
      this.problems.set([{ message: 'invoices.new.insufficient_stock' }]);
      return;
    }

    this.problems.set([]);

    const payload = this.buildPayload(issue);

    this.isSaving.set(true);
    if (this.editingId) {
      this.submitEdit(this.editingId, payload);
      return;
    }
    this.invoicesService.createInvoice(payload, this.draftKey).subscribe({
      next: (invoice) => {
        //  Estaban compuestos con literales en español dentro del componente, donde ninguna
        //  revisión de plantillas los habría encontrado.
        this.notificationService.showSuccess(
          this.translate.instant(
            issue ? 'invoices.new.invoice_number_issued' : 'invoices.new.draft_number_saved',
            { number: issue ? (invoice.fiscalNumber ?? invoice.invoiceNumber) : invoice.invoiceNumber },
          ),
        );
        //  Esta ventana ya cumplió: el registro existe y la página se va a la lista. Si se dejara
        //  abierta seguiría anunciándose como «el formulario nuevo», y el siguiente clic en «Nuevo»
        //  la enfocaría con el documento ya guardado dentro. Ver `TabContext.close`.
        void this.router.navigate(['/invoices', invoice.id]).then(() => this.tab?.close());
      },
      error: (err) => {
        this.notificationService.showHttpError(err, 'errors.save_document');
        this.isSaving.set(false);
      },
    });
  }

  /**
   * Save a draft being edited, and issue it if that was asked.
   *
   * Two requests, because they are two operations with their own permission, plan limit and
   * idempotency key on the server. If the issue is refused, the edit is already saved: the person
   * is told why it was not issued and stays on the draft they just saved, with nothing lost.
   */
  private submitEdit(id: string, payload: CreateInvoiceDto): void {
    const { issue, ...contents } = payload;
    this.invoicesService.updateDraft(id, contents).subscribe({
      next: (saved) => {
        this.invoiceForm.markAsPristine();
        if (!issue) {
          this.notificationService.showSuccess(
            this.translate.instant('invoices.new.draft_number_saved', { number: saved.invoiceNumber }),
          );
          void this.router.navigate(['/invoices', id]).then(() => this.tab?.close());
          return;
        }
        this.invoicesService.issue(id, payload.fiscalDocumentType).subscribe({
          next: (issued) => {
            this.notificationService.showSuccess(
              this.translate.instant('invoices.new.invoice_number_issued', {
                number: issued.fiscalNumber ?? issued.invoiceNumber,
              }),
            );
            void this.router.navigate(['/invoices', id]).then(() => this.tab?.close());
          },
          error: (err) => {
            this.notificationService.showHttpError(err, 'invoices.new.draft_saved_not_issued');
            this.isSaving.set(false);
          },
        });
      },
      error: (err) => {
        this.notificationService.showHttpError(err, 'errors.save_document');
        this.isSaving.set(false);
      },
    });
  }
}

function today(): string {
  return tenantToday();
}

function numberOrUndefined(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed !== 0 ? parsed : undefined;
}

/**
 * A document with nothing in it yet, or one the server declined to price.
 *
 * Zeroes rather than the last good figures: a total that lags the form is worse than no total,
 * because the operator cannot tell which one it belongs to.
 */
const EMPTY_TOTALS: InvoicePreview = {
  subtotal: 0,
  discountTotal: 0,
  taxedTotal: 0,
  exemptTotal: 0,
  goodsTotal: 0,
  servicesTotal: 0,
  tax: 0,
  excise: 0,
  serviceCharge: 0,
  taxWithheld: 0,
  incomeTaxWithheld: 0,
  total: 0,
  netReceivable: 0,
  lines: [],
};

/** Rótulo i18n de cada control, para el resumen de errores. El mismo que usa su `<label>`. */
/** The document-level controls that enter the price; the lines enter it whole. */
const PRICING_CONTROLS = [
  'documentDiscountRate',
  'serviceChargeRate',
  'taxWithholdingRate',
  'incomeTaxWithholdingRate',
] as const;

const INVOICE_FIELD_LABELS: Record<string, string> = {
  customerId: 'invoices.list.customer',
  issueDate: 'invoices.new.issue_date',
  dueDate: 'invoices.list.due',
  currencyCode: 'treasury.currency',
  fiscalDocumentTypeId: 'invoices.detail.fiscal_number',
  description: 'invoices.detail.description',
  quantity: 'invoices.detail.qty',
  price: 'invoices.detail.price',
  taxWithholdingRate: 'invoices.new.tax_withheld_fraction_tax',
  incomeTaxWithholdingRate: 'invoices.new.income_tax_withheld_fraction_base',
  documentDiscountRate: 'invoices.new.document_discount_fraction',
  serviceChargeRate: 'shell.field.service_charge_rate',
  discountRate: 'shell.field.discount_rate',
  taxRate: 'shell.field.tax_rate',
  taxTreatment: 'shell.field.tax_treatment',
};

/** An object with nothing in it is not sent: the server then applies the company's answers. */
function nonEmpty<T extends Record<string, unknown>>(value: T): T | undefined {
  return Object.keys(value).length ? value : undefined;
}
