import { VxBranchPickerComponent } from '../../../../shared/components/branch-picker';
import { handleDocumentIntents } from '../../../../core/navigation/document-intent.service';
import { ChangeDetectionStrategy, Component, DestroyRef, Input, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucideAngularModule, Plus, Trash2 } from 'lucide-angular';

import { Observable, Subject, debounceTime, merge, switchMap, tap, catchError, of, map } from 'rxjs';
import { PriceListsService } from '../../../masters/data/price-lists.service';
import { TranslateModule, FORMAT_PIPES, FormatService, LocaleStore, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { DraftShellComponent, DraftProblem, draftProblems } from '../../../../shared/components/gestures';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { VxDateFieldComponent, dateOrder } from '../../../../shared/components/date';
import { VX_SELECT } from '../../../../shared/components/select';
import { PercentInputDirective } from '../../../../shared/directives/percent-input.directive';
import { CustomersService } from '../../../../core/api/customers.service';
import { CurrenciesService } from '../../../../core/api/currencies.service';
import { InventoryService } from '../../../../core/api/inventory.service';
import { ProductUnitsService, pricePerLineUnit, quantityInStockUnits } from '../../../inventory/data/product-units.service';
import { Customer } from '../../../../core/models/customer.model';
import { Product } from '../../../../core/models/product.model';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationService } from '../../../../core/services/notification';
import { InvoicePreview } from '../../../../core/services/invoices';
import { TAB_CONTEXT } from '../../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../../core/tenancy/active-organization.service';
import { Quote, QuoteInput, QuotesService } from '../data/quotes.service';
import { QUOTE_TONE } from '../list/quotes.page';
import { AiProvenanceBadgeComponent } from '../../../ai/provenance/ai-provenance-badge.component';
import { InboundMailService } from '../../../inbound-mail/inbound-mail.service';
import { ActionBarComponent, injectDocumentActions } from '../../../../shared/components/action-bar';
import { MenuItem } from '../../../../shared/components/context-menu';
import { injectScreenAccess } from '../../../../core/modules/screen-access';
import { RecordLinkDirective } from '../../../../shared/components/record-link';
import { QuoteAction, quoteActions } from '../data/quote.actions';

const DEFAULT_VALIDITY_DAYS = 15;

/**
 * Writing a quote and taking it through its life (QA M-09).
 *
 * A draft is edited freely; its totals — tax included — are asked of the server as the lines
 * change, from the same engine that will price the invoice, so the figure the customer accepts
 * is the figure they are billed. Once it has gone out it is no longer edited: it is accepted,
 * rejected with the customer's reason, cancelled, or duplicated into a new draft. An accepted
 * quote becomes a draft invoice in one step, and the quote then links to it.
 */
@Component({
  selector: 'app-quote-form-page',
  standalone: true,
  imports: [RecordLinkDirective, ActionBarComponent, VxNumberInputDirective, AiProvenanceBadgeComponent, 
    VxBranchPickerComponent,
    ReactiveFormsModule,
    RouterLink,
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    ...VX_FORM_A11Y,
    ...VX_SELECT,
    DraftShellComponent,
    VxBadgeComponent,
    VxAmountComponent,
    VxDateFieldComponent,
    PercentInputDirective,
  ],
  templateUrl: './quote-form.page.html',
  styleUrls: ['./quote-form.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class QuoteFormPage implements OnInit {
  /**
   * What a list row's menu asked of this document (QA R3-B08): the same methods its own buttons
   * run, once it has loaded, and only while its own rules still allow them.
   */
  private readonly documentIntents = handleDocumentIntents({
    route: () => (this.current()?.id ? `/quotes/${this.current()!.id}/edit` : null),
    ready: () => !!this.current(),
    actions: injectDocumentActions(() => this.actions(), () => this.form.dirty),
  });

  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly quotes = inject(QuotesService);
  private readonly customersApi = inject(CustomersService);
  private readonly inventory = inject(InventoryService);
  private readonly currencies = inject(CurrenciesService);
  private readonly notifications = inject(NotificationService);
  private readonly dialog = inject(DialogService);
  private readonly locale = inject(LocaleStore);
  private readonly format = inject(FormatService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly priceListsApi = inject(PriceListsService);
  /** The units each product's lines can be in (INV-14); prices scale by the factor of the one chosen. */
  readonly lineUnits = inject(ProductUnitsService).forForm();
  /** Lines whose price follows the customer's price list (FAC-PL-01); see `onUnitPriceTyped`. */
  private readonly repriceRequests = new Subject<void>();
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  @Input() id?: string;
  /** A new quote for this customer — from the customer's row menu (QA R3-B08). */
  @Input() customerId?: string;
  /** A customer's order that arrived by mail and waits for a person: it fills the new quote. */
  @Input() fromMail?: string;
  private readonly inboundMail = inject(InboundMailService);

  protected readonly AddIcon = Plus;
  protected readonly RemoveIcon = Trash2;

  form!: FormGroup;
  readonly current = signal<Quote | null>(null);
  readonly saving = signal(false);
  readonly problems = signal<DraftProblem[]>([]);
  readonly totals = signal<InvoicePreview | null>(null);
  readonly totalsPending = signal(false);
  readonly currencyCodes = signal<string[]>([]);
  readonly currencyCode = signal<string>('');
  private readonly previewRequests = new Subject<QuoteInput>();

  readonly status = computed(() => this.current()?.status ?? null);
  readonly editableByStatus = computed(() => !this.current() || this.status() === 'DRAFT');
  private readonly access = injectScreenAccess();
  readonly editable = computed(() => this.editableByStatus() && this.access.canEdit());

  /** What can be done with the quote: declared once, for its bar and for its row in the list. */
  protected readonly actions = computed<MenuItem[]>(() => {
    const quote = this.current();
    return quote ? quoteActions(quote, (action) => this.runAction(action)) : [];
  });

  private runAction(action: QuoteAction): void {
    const steps: Record<QuoteAction, () => unknown> = {
      'mark-sent': () => this.markSent(),
      accept: () => this.accept(),
      convert: () => this.convert(),
      duplicate: () => this.duplicate(),
      reject: () => this.reject(),
      cancel: () => this.cancelQuote(),
    };
    void steps[action]();
  }

  readonly invoiceLink = computed(() => {
    const invoiceId = this.current()?.invoiceId;
    return invoiceId ? this.organization.urlFor(`/invoices/${invoiceId}`) : null;
  });

  readonly statusTone = computed<VxTone>(() => {
    const quote = this.current();
    if (!quote) return 'draft';
    return quote.expired ? 'warning' : QUOTE_TONE[quote.status];
  });
  readonly statusKey = computed(() => {
    const quote = this.current();
    if (!quote) return '';
    return quote.expired ? 'sales.quotes.status.expired' : `sales.quotes.status.${quote.status.toLowerCase()}`;
  });

  readonly currencyOptions = computed(() => {
    const codes = new Set([this.locale.currency(), ...this.currencyCodes()].filter((code): code is string => !!code));
    const own = this.current()?.currencyCode;
    if (own) codes.add(own);
    return [...codes];
  });

  // ── pickers ────────────────────────────────────────────────────────────────

  protected readonly searchCustomers = (query: string, limit: number): Observable<Customer[]> =>
    this.customersApi.searchCustomers(query, limit);
  protected readonly resolveCustomer = (id: string): Observable<Customer> => this.customersApi.getCustomerById(id);
  protected readonly customerName = (customer: Customer): string => customer.companyName;
  protected readonly customerIdOf = (customer: Customer): string => customer.id;

  protected readonly searchProducts = (query: string, limit: number): Observable<Product[]> =>
    this.inventory.searchProducts(query, limit);
  protected readonly resolveProduct = (id: string): Observable<Product> => this.inventory.getProductById(id);
  protected readonly productName = (product: Product): string => product.name;
  protected readonly productId = (product: Product): string => product.id;
  protected readonly identity = (code: string): string => code;

  ngOnInit(): void {
    const today = isoToday();
    this.form = this.fb.group(
      {
        customerId: ['', [Validators.required]],
        currencyCode: [this.locale.currency() ?? '', [Validators.required]],
        branchId: [null as string | null],
        issueDate: [today, [Validators.required]],
        expiryDate: [addDays(today, DEFAULT_VALIDITY_DAYS), [Validators.required]],
        documentDiscountRate: [0, [Validators.min(0), Validators.max(0.999999)]],
        notes: [''],
        lines: this.fb.array([]),
      },
      { validators: dateOrder('issueDate', 'expiryDate') },
    );
    if (!this.id && this.customerId) this.form.patchValue({ customerId: this.customerId });
    this.currencyCode.set(this.locale.currency() ?? '');
    this.form.get('currencyCode')?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((code: string) => this.currencyCode.set(code));

    this.currencies.getCurrencies().subscribe({
      next: (all) => this.currencyCodes.set(all.map((currency) => currency.code)),
      error: () => this.currencyCodes.set([]),
    });

    // `switchMap` drops the answer to a superseded question; an unpriceable form shows no figures
    // rather than stale ones — the reason surfaces on save.
    this.previewRequests
      .pipe(
        debounceTime(300),
        switchMap((input) => this.quotes.preview(input).pipe(catchError(() => of(null)))),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((preview) => {
        this.totals.set(preview);
        this.totalsPending.set(false);
      });
    this.form.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.requestPreview());

    //  Prices follow the customer's list: re-asked when the customer, currency or date moves, or a
    //  line's quantity crosses a break — except on lines whose price someone typed.
    merge(
      this.form.get('customerId')!.valueChanges,
      this.form.get('currencyCode')!.valueChanges,
      this.form.get('issueDate')!.valueChanges,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.repriceRequests.next());
    this.repriceRequests
      .pipe(
        debounceTime(250),
        switchMap(() => {
          const { customerId, currencyCode, issueDate } = this.form.getRawValue();
          const targets = this.lines.controls.filter((line) => line.get('productId')?.value && line.get('autoPrice')?.value);
          if (targets.length === 0) return of(null);
          return this.priceListsApi
            .resolvePrices({
              customerId,
              currencyCode,
              date: issueDate,
              //  Las listas tarifan por unidad de inventario (INV-14).
              lines: targets.map((line) => ({
                productId: line.get('productId')!.value as string,
                quantity: quantityInStockUnits(Number(line.get('quantity')!.value) || 1, line.get('unitFactor')!.value),
              })),
            })
            .pipe(
              map((priced) => ({ targets, priced })),
              catchError(() => of(null)),
            );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((answer) => {
        answer?.priced.forEach((priced, k) => {
          const line = answer.targets[k];
          if (!line.get('autoPrice')?.value || line.get('productId')?.value !== priced.productId) return;
          line.patchValue({
            ...(priced.price !== null
              ? { unitPrice: pricePerLineUnit(priced.price, line.get('unitFactor')!.value), stockUnitPrice: priced.price }
              : {}),
            priceListName: priced.source === 'PRICE_LIST' ? priced.priceListName : '',
          });
        });
      });

    if (this.id) {
      this.quotes.get(this.id).subscribe({
        next: (quote) => this.load(quote),
        error: (error: unknown) => this.notifications.showHttpError(error, 'sales.quotes.load_failed'),
      });
    } else if (this.fromMail) {
      this.prefillFromMail(this.fromMail);
    } else {
      this.addLine();
    }
  }

  /**
   * What was read from the customer's e-mail: the customer if recognised, each item with the
   * product it was matched to (at its catalogue price) or, unmatched, as the customer wrote it —
   * with a price of zero for the person to set. The customer's reference and wishes go to the notes.
   */
  private prefillFromMail(messageId: string): void {
    this.inboundMail.messages('ORDERS', ['NEEDS_REVIEW']).subscribe({
      next: (messages) => {
        const message = messages.find((item) => item.id === messageId);
        const order = message?.review?.['order'] as
          | {
              customer: { id: string } | null;
              items: Array<{ description: string; quantity: number; productId: string | null; productName: string | null; unitPrice: number | null }>;
              requestedDate: string | null;
              customerReference: string | null;
              notes: string | null;
            }
          | undefined;
        if (!order) {
          this.addLine();
          return;
        }
        this.mailSource = messageId;
        this.form.patchValue({
          customerId: order.customer?.id ?? '',
          notes: [`${message!.from}: ${message!.subject}`, order.customerReference ? `Ref. ${order.customerReference}` : null, order.requestedDate ? `→ ${order.requestedDate}` : null, order.notes]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 1000),
        });
        for (const item of order.items) {
          this.addLine();
          this.lines.at(this.lines.length - 1).patchValue({
            productId: item.productId ?? '',
            description: item.productName ?? item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice ?? 0,
            // A matched product takes the customer's list price, as the server would.
            autoPrice: Boolean(item.productId),
          });
        }
        this.repriceRequests.next();
        if (!order.items.length) this.addLine();
      },
      error: () => this.addLine(),
    });
  }

  /** The mail message this quote was opened from; it leaves the inbox once the quote is saved. */
  private mailSource: string | null = null;

  get lines(): FormArray {
    return this.form.get('lines') as FormArray;
  }

  addLine(): void {
    this.lines.push(
      this.lineGroup({
        productId: [''],
        description: ['', [Validators.required, Validators.maxLength(500)]],
        quantity: [1, [Validators.required, Validators.min(0.000001)]],
        unitOfMeasure: [''],
        unitPrice: [0, [Validators.required, Validators.min(0)]],
        discountRate: [0, [Validators.min(0), Validators.max(0.999999)]],
      }),
    );
  }

  /**
   * A line, plus page-only controls that are never sent: whether its price follows the list, which
   * list set it, the factor of its unit and its price per stock unit (INV-14). A quantity change on
   * a following line asks again (quantity breaks).
   */
  private lineGroup(controls: Record<string, unknown>, autoPrice = false, unitFactor = 1): FormGroup {
    const group = this.fb.group({
      ...controls,
      autoPrice: [autoPrice],
      priceListName: [''],
      unitFactor: [unitFactor],
      stockUnitPrice: [null as number | null],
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
    this.lines.at(index).patchValue({ autoPrice: false, priceListName: '' }, { emitEvent: false });
  }

  removeLine(index: number): void {
    this.lines.removeAt(index);
  }

  /** A product fills the line with its name and selling price; what was typed stays. */
  onProductChange(index: number, product: Product | null): void {
    if (!product) return;
    const line = this.lines.at(index);
    const price = Number((product as { price?: number }).price) || 0;
    line.patchValue({
      description: line.value.description || product.name,
      // The catalogue price at once, then the customer's list price when the server answers.
      unitPrice: price,
      stockUnitPrice: price,
      unitOfMeasure: product.unitOfMeasure ?? '',
      unitFactor: 1,
      autoPrice: true,
      priceListName: '',
    });
    //  Then the line in the product's sales unit, at the price of one of it (INV-14).
    this.lineUnits.load(product.id, (units) => {
      if (line.get('productId')?.value !== product.id) return;
      this.applyUnit(index, units.salesUnit);
    });
    this.repriceRequests.next();
  }

  /** The units a line's product can be in; the line's own alone while they load. */
  unitOptionsFor(index: number): string[] {
    const line = this.lines.at(index);
    return this.lineUnits.options(line.get('productId')?.value, line.get('unitOfMeasure')?.value);
  }

  stockUnitOf(index: number): string | null {
    return this.lineUnits.stockUnit(this.lines.at(index).get('productId')?.value);
  }

  /** A line moved to another unit: its factor and — unless its price was typed — its price. */
  onUnitChange(index: number, unit: string): void {
    this.applyUnit(index, unit);
    this.repriceRequests.next();
  }

  private applyUnit(index: number, unit: string): void {
    const line = this.lines.at(index);
    const factor = this.lineUnits.factor(line.get('productId')?.value, unit);
    const perStockUnit = line.get('stockUnitPrice')?.value as number | null;
    line.patchValue({
      unitOfMeasure: unit,
      unitFactor: factor,
      ...(line.get('autoPrice')?.value && perStockUnit !== null ? { unitPrice: pricePerLineUnit(perStockUnit, factor) } : {}),
    });
  }

  lineTax(index: number): number | null {
    return this.totals()?.lines[index]?.taxAmount ?? null;
  }

  lineSubtotal(index: number): number | null {
    return this.totals()?.lines[index]?.subtotal ?? null;
  }

  save(): void {
    if (this.form.invalid || this.lines.length === 0) {
      this.form.markAllAsTouched();
      const problems = draftProblems(this.form, {
        customerId: 'sales.quotes.customer',
        issueDate: 'sales.quotes.issue_date',
        expiryDate: 'sales.quotes.expiry_date',
        description: 'sales.quotes.description',
        quantity: 'sales.quotes.quantity',
        unitPrice: 'sales.quotes.unit_price',
      });
      if (this.lines.length === 0) problems.push({ message: 'sales.quotes.lines_required' });
      this.problems.set(problems);
      return;
    }
    this.problems.set([]);
    const input = this.input();
    const creating = !this.current();
    this.saving.set(true);
    const request = creating ? this.quotes.create(input) : this.quotes.update(this.current()!.id, input);
    request.subscribe({
      next: (quote) => {
        this.saving.set(false);
        this.notifications.showSuccess('sales.quotes.saved', { number: quote.quoteNumber });
        if (creating && this.mailSource) {
          this.inboundMail.dismiss('ORDERS', this.mailSource).subscribe({ error: () => undefined });
          this.mailSource = null;
        }
        if (creating && this.tab) {
          this.tab.replaceRoute(`/quotes/${quote.id}/edit`, { title: quote.quoteNumber });
          return;
        }
        this.load(quote);
      },
      error: (error: unknown) => this.fail(error, 'sales.quotes.save_failed'),
    });
  }

  markSent(): void {
    this.act(this.quotes.markSent(this.current()!.id), 'sales.quotes.sent');
  }

  accept(): void {
    this.act(this.quotes.accept(this.current()!.id), 'sales.quotes.accepted', (quote) => this.warnShortfalls(quote));
  }

  /**
   * Accepting sets the quoted goods aside in the warehouse it ships from (INV-07). What could not
   * be set aside in full is said at once, with the way to the reservations: the seller promised
   * more than is there, and purchasing or a transfer has to cover it before the invoice.
   */
  private warnShortfalls(quote: Quote): void {
    const short = quote.stockShortfalls ?? [];
    if (!short.length) return;
    const items = short.map((line) => `${line.productName} (${this.format.number(line.shortfall, '1.0-6')})`).join(', ');
    this.notifications.showWarning(
      'sales.quotes.accepted_short_stock',
      { number: quote.quoteNumber, count: short.length, items },
      { labelKey: 'sales.quotes.view_reservations', commands: [this.organization.urlFor('/inventory/reservations')], queryParams: { sourceType: 'quote', sourceId: quote.id } },
    );
  }

  async reject(): Promise<void> {
    const reason = await this.dialog.prompt({
      title: 'sales.quotes.reject_title',
      message: 'sales.quotes.reject_message',
      placeholder: 'sales.quotes.reject_placeholder',
      minLength: 3,
      tooShort: 'sales.quotes.reason_too_short',
      variant: 'danger',
    });
    if (!reason) return;
    this.act(this.quotes.reject(this.current()!.id, reason), 'sales.quotes.rejected');
  }

  async cancelQuote(): Promise<void> {
    const reason = await this.dialog.prompt({
      title: 'sales.quotes.cancel_title',
      message: 'sales.quotes.cancel_message',
      placeholder: 'sales.quotes.reject_placeholder',
      variant: 'danger',
    });
    if (reason === null) return;
    this.act(this.quotes.cancel(this.current()!.id, reason || undefined), 'sales.quotes.cancelled');
  }

  duplicate(): void {
    this.saving.set(true);
    this.quotes.duplicate(this.current()!.id).subscribe({
      next: (copy) => {
        this.saving.set(false);
        this.notifications.showSuccess('sales.quotes.duplicated', { number: copy.quoteNumber });
        void this.router.navigateByUrl(this.organization.urlFor(`/quotes/${copy.id}/edit`));
      },
      error: (error: unknown) => this.fail(error, 'sales.quotes.save_failed'),
    });
  }

  async convert(): Promise<void> {
    const quote = this.current();
    if (!quote) return;
    const confirmed = await this.dialog.confirm({
      title: 'sales.quotes.convert_title',
      message: 'sales.quotes.convert_message',
      messageParams: { number: quote.quoteNumber },
      confirmText: 'sales.quotes.convert',
    });
    if (!confirmed) return;
    this.saving.set(true);
    this.quotes.convertToInvoice(quote.id).subscribe({
      next: (invoice) => {
        this.saving.set(false);
        this.notifications.showSuccess('sales.quotes.converted', { number: quote.quoteNumber });
        void this.router.navigateByUrl(this.organization.urlFor(`/invoices/${invoice.id}`));
      },
      error: (error: unknown) => this.fail(error, 'sales.quotes.convert_failed'),
    });
  }

  cancel(): void {
    void this.router.navigateByUrl(this.organization.urlFor('/quotes'));
  }

  // ── internals ──────────────────────────────────────────────────────────────

  private input(): QuoteInput {
    const raw = this.form.getRawValue();
    return {
      customerId: raw.customerId,
      issueDate: raw.issueDate,
      expiryDate: raw.expiryDate,
      currencyCode: raw.currencyCode || undefined,
      branchId: raw.branchId || undefined,
      documentDiscountRate: Number(raw.documentDiscountRate) || undefined,
      notes: raw.notes?.trim() || undefined,
      lines: (raw.lines as Record<string, unknown>[]).map((line) => ({
        productId: (line['productId'] as string) || undefined,
        description: String(line['description'] ?? '').trim(),
        quantity: Number(line['quantity']),
        unitOfMeasure: (line['unitOfMeasure'] as string)?.trim() || undefined,
        unitPrice: Number(line['unitPrice']),
        discountRate: Number(line['discountRate']) || undefined,
      })),
    };
  }

  private requestPreview(): void {
    if (!this.editable()) return;
    const input = this.input();
    const priceable =
      !!input.customerId &&
      input.lines.length > 0 &&
      input.lines.every((line) => line.description && line.quantity > 0 && line.unitPrice >= 0);
    if (!priceable) {
      this.totals.set(null);
      return;
    }
    this.totalsPending.set(true);
    this.previewRequests.next(input);
  }

  private act(request: Observable<Quote>, successKey: string, after?: (quote: Quote) => void): void {
    this.saving.set(true);
    request.pipe(tap(() => this.saving.set(false))).subscribe({
      next: (quote) => {
        this.notifications.showSuccess(successKey, { number: quote.quoteNumber });
        this.load(quote);
        after?.(quote);
      },
      error: (error: unknown) => this.fail(error, 'sales.quotes.action_failed'),
    });
  }

  private fail(error: unknown, fallbackKey: string): void {
    this.saving.set(false);
    this.notifications.showHttpError(error, fallbackKey);
  }

  private load(quote: Quote): void {
    this.current.set(quote);
    this.tab?.setTitle(quote.quoteNumber);
    this.lines.clear({ emitEvent: false });
    for (const line of quote.lines ?? []) {
      this.lines.push(
        this.lineGroup({
          productId: [line.product?.id ?? ''],
          description: [line.description, [Validators.required, Validators.maxLength(500)]],
          quantity: [Number(line.quantity), [Validators.required, Validators.min(0.000001)]],
          unitOfMeasure: [line.unitOfMeasure ?? ''],
          unitPrice: [Number(line.unitPrice), [Validators.required, Validators.min(0)]],
          discountRate: [Number(line.discountRate) || 0, [Validators.min(0), Validators.max(0.999999)]],
        }, false, Number(line.stockFactor) || 1),
        { emitEvent: false },
      );
      this.lineUnits.load(line.product?.id);
    }
    this.form.patchValue(
      {
        customerId: quote.customer?.id ?? '',
        currencyCode: quote.currencyCode,
        branchId: quote.branchId ?? null,
        issueDate: String(quote.issueDate).slice(0, 10),
        expiryDate: String(quote.expiryDate).slice(0, 10),
        documentDiscountRate: Number(quote.documentDiscountRate) || 0,
        notes: quote.notes ?? '',
      },
      { emitEvent: false },
    );
    this.currencyCode.set(quote.currencyCode);
    // The stored figures, not a recomputation: they are what the customer was shown.
    this.totals.set({
      subtotal: quote.subtotal,
      discountTotal: quote.discountTotal,
      tax: quote.taxTotal,
      total: quote.total,
      lines: (quote.lines ?? []).map((line) => ({ subtotal: line.lineTotal, taxAmount: line.taxAmount, taxRate: line.taxRate })),
    } as InvoicePreview);
    if (this.editable()) this.form.enable({ emitEvent: false });
    else this.form.disable({ emitEvent: false });
    this.form.markAsPristine();
    this.tab?.markClean();
  }
}

function isoToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${`${now.getMonth() + 1}`.padStart(2, '0')}-${`${now.getDate()}`.padStart(2, '0')}`;
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, '0')}-${`${date.getDate()}`.padStart(2, '0')}`;
}
