import { rateRange } from '../../../../shared/validators/rate-range.validator';
import { RATE_LIMITS, PurchaseTaxPreviewRequest, PurchaseTaxResult } from '@virtex/shared/types';
import { roundTyped } from '@virtex/shared/money';
import { LivePreview } from '../../../../core/data/live-preview';
import { VxBranchPickerComponent } from '../../../../shared/components/branch-picker';
import { handleDocumentIntents } from '../../../../core/navigation/document-intent.service';
import { ChangeDetectionStrategy, Component, DestroyRef, Input, OnInit, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { LucideAngularModule, Plus, Trash2 } from 'lucide-angular';

import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { DraftShellComponent, DraftProblem, draftProblems } from '../../../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES, LocaleStore, VxNumberInputDirective, tenantToday, FormatService } from '@virtex/shared/ui-i18n';
import { CurrenciesService } from '../../../../core/api/currencies.service';
import { NotificationService } from '../../../../core/services/notification';
import { DialogService } from '../../../../core/services/dialog.service';
import {
  PurchaseOrder,
  PurchaseOrderStatus,
  PurchasingService,
  PurchaseOrderReceipt,
} from '../../../../core/api/purchasing.service';
import { SuppliersService } from '../../../../core/api/suppliers.service';
import { Supplier } from '../../../../core/models/supplier.model';
import { InventoryService } from '../../../../core/api/inventory.service';
import { Product } from '../../../../core/models/product.model';
import { TAB_CONTEXT } from '../../../../core/tabs/tab-context';
import { lifecycleCan, lifecycleEditable } from '../../../../core/lifecycle/lifecycle-editable';
import { isDocumentChanged } from '../../../../core/http/document-changed';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxFieldErrorComponent } from '../../../../shared/components/field-error';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { VxLifecycleStripComponent } from '../../../../shared/components/lifecycle-strip';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { VxDateFieldComponent, dateOrder } from '../../../../shared/components/date';
import { VX_SELECT } from '../../../../shared/components/select';
import { PercentInputDirective } from '../../../../shared/directives/percent-input.directive';
import { AiProvenanceBadgeComponent } from '../../../ai/provenance/ai-provenance-badge.component';

/**
 * Raising, approving, sending and receiving a purchase order.
 *
 * The screen this belongs to listed four orders invented in the browser and its "New order" button
 * led nowhere — there was no table, no endpoint and no form. What an order needs, and what this
 * carries: a supplier, the lines with the price actually agreed, the lifecycle that takes it from a
 * draft somebody wrote to a commitment the supplier has seen, and the receipt of what arrived,
 * which is what turns the order into an answer to "what is still outstanding".
 *
 * Nothing here posts to the ledger. An order is a commitment, not a transaction: the vendor bill
 * is what debits inventory and credits payables when the goods and the invoice arrive.
 */
@Component({
  selector: 'app-purchase-order-form-page',
  standalone: true,
  imports: [VxNumberInputDirective, AiProvenanceBadgeComponent, VxFieldErrorComponent, PercentInputDirective, VxBranchPickerComponent,
    CommonModule,
    ReactiveFormsModule,
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    DraftShellComponent,
    RouterLink,
    ...VX_FORM_A11Y, VxBadgeComponent, VxLifecycleStripComponent, VxAmountComponent, VxDateFieldComponent, ...VX_SELECT],
  templateUrl: './form.page.html',
  styleUrls: ['./form.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchaseOrderFormPage implements OnInit {
  /**
   * What a list row's menu asked of this document (QA R3-B08): the same methods its own buttons
   * run, once it has loaded, and only while its own rules still allow them.
   */
  private readonly documentIntents = handleDocumentIntents({
    route: () => (this.current()?.id ? `/purchasing/orders/${this.current()!.id}/edit` : null),
    ready: () => !!this.current(),
    actions: {
      'submit': () => this.canSubmit() && this.submit(),
      'approve': () => this.canApprove() && this.approve(),
      'send': () => this.canSend() && this.send(),
      'create-bill': () => this.canBill() && this.createBill(),
      'reject': () => this.canApprove() && this.startReject(),
      'cancel': () => this.canCancel() && this.startCancel(),
    },
  });

  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly purchasing = inject(PurchasingService);
  private readonly suppliersApi = inject(SuppliersService);
  private readonly inventory = inject(InventoryService);
  private readonly notifications = inject(NotificationService);
  private readonly dialog = inject(DialogService);
  private readonly format = inject(FormatService);
  private readonly locale = inject(LocaleStore);
  private readonly currencies = inject(CurrenciesService);
  /** La ventana que hospeda esta página, cuando la hay. Nula si la monta el router. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  @Input() id?: string;
  /** A new order for this supplier — from the supplier's row menu (QA R3-B08). */
  @Input() supplierId?: string;

  protected readonly AddIcon = Plus;
  protected readonly RemoveIcon = Trash2;

  form!: FormGroup;
  readonly saving = signal(false);
  /** Busca proveedores en el servidor. Campo de función: `vx-select` lo recibe como entrada. */
  protected readonly searchSuppliers = (query: string, limit: number): Observable<Supplier[]> =>
    this.suppliersApi.searchSuppliers(query, limit);

  /** Nombra el proveedor que un id designa: un pedido guardado se reabre con el suyo puesto. */
  protected readonly resolveSupplier = (id: string): Observable<Supplier> =>
    this.suppliersApi.getSupplierById(id);

  protected readonly supplierName = (supplier: Supplier): string => supplier.name;
  protected readonly supplierIdOf = (supplier: Supplier): string => supplier.id;
  protected readonly supplierTaxId = (supplier: Supplier): string | null => supplier.taxId ?? null;

  /** Busca productos en el servidor: el catálogo ya no se descarga entero por cada línea. */
  protected readonly searchProducts = (query: string, limit: number): Observable<Product[]> =>
    this.inventory
      .searchProducts(query, limit)
      .pipe(tap((products) => products.forEach((product) => this.rememberProduct(product))));

  /** Nombra el producto que un id designa: un pedido guardado se reabre con sus líneas puestas. */
  protected readonly resolveProduct = (id: string): Observable<Product> =>
    this.inventory.getProductById(id).pipe(tap((product) => this.rememberProduct(product)));

  protected readonly productName = (product: Product): string => product.name;
  protected readonly productId = (product: Product): string => product.id;
  protected readonly productSku = (product: Product): string | null =>
    (product as { sku?: string }).sku ?? null;

  /** Los productos que este formulario ha visto, por id, para no volver a pedirlos. */
  private readonly productsById = new Map<string, Product>();

  private rememberProduct(product: Product): void {
    this.productsById.set(product.id, product);
  }

  readonly current = signal<PurchaseOrder | null>(null);
  readonly problems = signal<DraftProblem[]>([]);

  readonly isNew = computed(() => !this.current());
  readonly status = computed<PurchaseOrderStatus | null>(() => this.current()?.status ?? null);

  /**
   * El tono del estado en la cabecera del documento.
   *
   * La insignia de esta pantalla no tenía ninguno: era `.status-badge` a secas, gris, con el
   * mismo aspecto para un pedido recibido que para uno cancelado. En la LISTA sí se distinguían,
   * porque la lista tenía su propia tabla — el mismo concepto mantenido dos veces y solo una de
   * ellas terminada.
   */
  readonly statusTone = computed<VxTone>(() => {
    switch (this.status()) {
      case 'RECEIVED':
        return 'ok';
      case 'APPROVED':
      case 'SENT':
        return 'info';
      case 'PENDING_APPROVAL':
      case 'PARTIALLY_RECEIVED':
        return 'warning';
      case 'CANCELLED':
        return 'danger';
      default:
        return 'draft';
    }
  });

  /**
   * Whether the order may be edited — by the lifecycle the server declares and enforces, not a copy
   * of it (QA-003): only a draft. An order awaiting approval used to stay editable, and the approver
   * then approved whatever it said at the click. The author withdraws it to draft to change it.
   */
  readonly editable = lifecycleEditable('purchase-order', () => this.status());

  /** The form follows `editable`, including when the declared lifecycle arrives after the order. */
  private readonly followEditable = effect(() => this.applyEditable(this.editable()));

  /**
   * Enable or disable the whole form. Called by `followEditable` and again by `load`, whose freshly
   * pushed line controls start enabled even when `editable` itself did not change.
   */
  private applyEditable(editable = this.editable()): void {
    if (!this.form) return;
    if (editable) this.form.enable({ emitEvent: false });
    else this.form.disable({ emitEvent: false });
  }
  /** The author (or a buyer) takes an order back from approval to correct it. */
  // Each action is offered exactly when the declared lifecycle allows its step — the table the
  // server enforces — rather than a copy of it here.
  readonly canWithdraw = lifecycleCan('purchase-order', () => this.status(), 'DRAFT');
  readonly canSubmit = lifecycleCan('purchase-order', () => this.status(), 'PENDING_APPROVAL');
  readonly canApprove = lifecycleCan('purchase-order', () => this.status(), 'APPROVED');
  readonly canSend = lifecycleCan('purchase-order', () => this.status(), 'SENT');
  /** Every receipt may complete the order, so «can reach RECEIVED» is «can receive». */
  readonly canReceive = lifecycleCan('purchase-order', () => this.status(), 'RECEIVED');
  /**
   * Whether a supplier invoice can still be raised from this order: it has been sent and some line
   * is not fully billed. Opens the vendor-bill form pre-filled and tied to the order lines, which is
   * what makes the bill clear "goods received not invoiced" instead of receiving the goods again.
   */
  readonly canBill = computed(() => {
    const order = this.current();
    if (!order || !['SENT', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(order.status)) return false;
    return (order.lines ?? []).some(
      (line) => Number(line.quantity) - Number(line.billedQuantity ?? 0) > 0.000001,
    );
  });

  /** Deliveries recorded against the order, with the entry each one posted. */
  readonly receipts = signal<PurchaseOrderReceipt[]>([]);

  /** Not a closed order: the copy here offered it, the lifecycle (and the server) did not. */
  readonly canCancel = lifecycleCan('purchase-order', () => this.status(), 'CANCELLED');

  /**
   * The figures are the server's (ARQ-05): its tax engine rounds each line to the order's currency
   * and checks every rate against those in force on the order's date. The form used to multiply
   * and round to two decimals on its own, and could show a total the order would not be saved at.
   */
  private readonly preview = new LivePreview<PurchaseTaxPreviewRequest, PurchaseTaxResult>(
    (input) => this.purchasing.previewOrder(input),
    inject(DestroyRef),
  );
  /** A saved order's own totals, shown until its form is changed: they are what was approved. */
  private readonly stored = signal<Pick<PurchaseTaxResult, 'subtotal' | 'taxTotal' | 'total'> | null>(null);
  readonly totals = computed(() => this.stored() ?? this.preview.value());
  readonly totalsPending = this.preview.pending;
  /** Why there are no figures, when there are none: a field out of range, or a refusal. */
  readonly totalsUnavailable = computed<'invalid' | 'failed' | null>(() => {
    if (this.stored()) return null;
    const status = this.preview.state().status;
    return status === 'invalid' || status === 'failed' ? status : null;
  });
  /** The server's reason when it refused to price the order — a rate not in force, say — in its words. */
  readonly totalsFailure = computed(() => {
    const state = this.preview.state();
    return state.status === 'failed' && !this.stored()
      ? this.notifications.httpErrorMessage(state.error, 'purchasing.orders.form.totals_failed')
      : null;
  });
  readonly subtotal = computed(() => this.totals()?.subtotal ?? 0);
  readonly taxTotal = computed(() => this.totals()?.taxTotal ?? 0);
  readonly total = computed(() => this.totals()?.total ?? 0);

  readonly cancelling = signal(false);
  readonly cancellationReason = signal('');

  /**
   * The order's currency (QA A-12): it starts on the books currency — the API already defaulted to
   * it, but the screen offered no choice and showed amounts in the USD fallback. A foreign
   * supplier's order can be raised in its own currency.
   */
  readonly currencyCodes = signal<string[]>([]);
  readonly currencyOptions = computed(() => {
    const codes = new Set([this.locale.currency(), ...this.currencyCodes()].filter((code): code is string => !!code));
    const own = this.current()?.currencyCode;
    if (own) codes.add(own);
    return [...codes];
  });
  readonly currencyCode = signal<string | null>(null);

  readonly rejecting = signal(false);
  readonly rejectionReason = signal('');

  ngOnInit(): void {
    this.form = this.fb.group({
      supplierId: ['', [Validators.required]],
      currencyCode: [this.locale.currency() ?? '', [Validators.required]],
      branchId: [null as string | null],
      orderDate: [todayIso(), [Validators.required]],
      expectedDate: [''],
      notes: [''],
      lines: this.fb.array([]),
    },
      {
        //  El orden de las dos fechas, que no comprobaba nadie: un rango invertido se
        //  guardaba tal cual. El error cae en el grupo Y en el control tardío, para que
        //  el resumen del armazón de borrador pueda nombrar un campo.
        validators: dateOrder('orderDate', 'expectedDate'),
      },
    );

    this.currencies.getCurrencies().subscribe({
      next: (all) => this.currencyCodes.set(all.map((currency) => currency.code)),
      error: () => this.currencyCodes.set([]),
    });
    this.currencyCode.set(this.locale.currency() ?? '');
    this.form.get('currencyCode')?.valueChanges.subscribe((code: string) => this.currencyCode.set(code || null));

    if (!this.id && this.supplierId) this.form.patchValue({ supplierId: this.supplierId });
    if (this.id) {
      this.purchasing.getOrder(this.id).subscribe({
        next: (order) => {
          this.load(order);
          this.loadReceipts(order.id);
        },
        error: () => this.notifications.showError('procurement.order_not_found'),
      });
    } else {
      this.addLine();
    }

    this.form.valueChanges.subscribe(() => {
      this.stored.set(null);
      this.requestTotals();
    });
  }

  get lines(): FormArray {
    return this.form.get('lines') as FormArray;
  }

  addLine(): void {
    this.lines.push(
      this.fb.group({
        id: [''],
        productId: [''],
        description: ['', [Validators.required]],
        quantity: [1, [Validators.required, Validators.min(0.000001)]],
        receivedQuantity: [0],
        unitPrice: [0, [Validators.required, Validators.min(0)]],
        taxRate: [0, [rateRange(RATE_LIMITS.tax.min, RATE_LIMITS.tax.max)]],
        unitOfMeasure: ['UND'],
      }),
    );
  }

  removeLine(index: number): void {
    this.lines.removeAt(index);
  }

  /**
   * Picking a product fills the line from the catalogue.
   *
   * The unit price defaults to the product's **cost**, not its selling price: this is what we pay
   * the supplier, and defaulting to the price we charge our own customers would quietly inflate
   * every purchase order in the system.
   */
  onProductChange(index: number, product: Product | null): void {
    //  El producto llega del campo, no de una lista cargada de antemano. Limpiarlo devuelve la
    //  línea a texto libre y deja intacto lo que el comprador ya había escrito.
    if (!product) return;
    this.rememberProduct(product);
    const line = this.lines.at(index);
    line.patchValue({
      description: line.value.description || product.name,
      unitPrice: Number(product.cost) || 0,
      taxRate: Number(product.taxRate) || 0,
      unitOfMeasure: product.unitOfMeasure ?? 'UND',
    });
  }

  /** A line's amount with its tax, as the server priced it; null until it has. */
  lineTotal(index: number): number | null {
    const line = this.preview.value()?.lines[index];
    return line ? line.amount + line.taxAmount : null;
  }

  /** What is still to arrive on a line: the figure a buyer chases. */
  outstanding(line: { quantity: number; receivedQuantity: number }): number {
    return roundQuantity(Number(line.quantity || 0) - Number(line.receivedQuantity || 0));
  }

  save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.problems.set(
        draftProblems(this.form, {
          supplierId: 'purchasing.orders.supplier',
          orderDate: 'purchasing.orders.order_date',
          description: 'purchasing.orders.form.description',
          quantity: 'purchasing.orders.form.quantity',
          unitPrice: 'purchasing.orders.form.unit_price',
          taxRate: 'purchasing.orders.form.tax_rate',
        }),
      );
      return;
    }
    this.problems.set([]);

    const raw = this.form.getRawValue();
    const body = {
      supplierId: raw.supplierId,
      currencyCode: raw.currencyCode || undefined,
      branchId: raw.branchId || undefined,
      orderDate: raw.orderDate,
      expectedDate: raw.expectedDate || undefined,
      notes: raw.notes || undefined,
      lines: (raw.lines as Record<string, string | number>[]).map((line) => ({
        productId: (line['productId'] as string) || undefined,
        description: String(line['description']),
        quantity: Number(line['quantity']),
        unitPrice: Number(line['unitPrice']),
        taxRate: Number(line['taxRate']) || 0,
        unitOfMeasure: String(line['unitOfMeasure'] || 'UND'),
      })),
    };

    this.saving.set(true);
    const request = this.current()
      ? this.purchasing.updateOrder(this.current()!.id, body)
      : this.purchasing.createOrder(body);

    const creating = !this.current();

    request.subscribe({
      next: (order) => {
        this.saving.set(false);
        this.notifications.showSuccess('purchasing.orders.form.saved');

        //  Ya no es «Nueva orden de compra»: la ventana y la URL pasan a la orden, que se vuelve a
        //  montar sobre su propia ruta. Ver `TabContext.replaceRoute`.
        if (creating && this.tab) {
          this.tab.replaceRoute(`/purchasing/orders/${order.id}/edit`, { title: order.number });
          return;
        }

        this.load(order);
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  submit(): void { this.act(this.purchasing.submitOrder(this.current()!.id), 'purchasing.orders.form.done.submitted'); }
  /**
   * Approving commits the money: it is confirmed, naming the order and its amount (QA-019). It sat
   * one click from «Reject», with nothing between the click and the decision.
   */
  async approve(): Promise<void> {
    const order = this.current();
    if (!order) return;
    const confirmed = await this.dialog.confirm({
      title: 'purchasing.orders.form.approve_confirm_title',
      message: 'purchasing.orders.form.approve_confirm_message',
      messageParams: { number: order.number, amount: this.format.money(this.total(), this.currencyCode()) },
      confirmText: 'purchasing.orders.form.approve',
      variant: 'primary',
    });
    if (!confirmed) return;
    // On the version that was on screen: refused if the order changed since (QA-003).
    this.act(this.purchasing.approveOrder(order.id, order.version), 'purchasing.orders.form.done.approved');
  }

  /** Back to draft so it can be edited; the approval request is withdrawn with it. */
  async withdraw(): Promise<void> {
    const order = this.current();
    if (!order) return;
    const confirmed = await this.dialog.confirm({
      title: 'purchasing.orders.form.withdraw_confirm_title',
      message: 'purchasing.orders.form.withdraw_confirm_message',
      messageParams: { number: order.number },
      confirmText: 'purchasing.orders.form.withdraw',
      variant: 'warning',
    });
    if (!confirmed) return;
    this.act(this.purchasing.reopenOrder(order.id), 'purchasing.orders.form.done.withdrawn');
  }
  send(): void { this.act(this.purchasing.sendOrder(this.current()!.id), 'purchasing.orders.form.done.sent'); }

  /** Open a supplier invoice for what this order still has to bill. */
  createBill(): void {
    const order = this.current();
    if (!order) return;
    void this.router.navigate(['/accounts-payable/new'], { queryParams: { purchaseOrderId: order.id } });
  }

  private loadReceipts(orderId: string): void {
    this.purchasing.orderReceipts(orderId).subscribe({
      next: (receipts) => this.receipts.set(receipts),
      error: () => this.receipts.set([]),
    });
  }

  /** The order will not be delivered in full: close what is outstanding, keep what arrived (CMP-15). */
  readonly canClose = lifecycleCan('purchase-order', () => this.status(), 'CLOSED');

  async closeOrder(): Promise<void> {
    const reason = await this.dialog.prompt({
      title: 'purchasing.orders.form.close_title',
      message: 'purchasing.orders.form.close_message',
      placeholder: 'purchasing.orders.form.close_reason',
      minLength: 3,
      tooShort: 'purchasing.orders.form.close_reason_too_short',
    });
    if (!reason) return;
    this.act(this.purchasing.closeOrder(this.current()!.id, reason.trim()), 'purchasing.orders.form.done.closed');
  }

  startCancel(): void { this.cancelling.set(true); }
  abortCancel(): void { this.cancelling.set(false); this.cancellationReason.set(''); }

  startReject(): void { this.rejecting.set(true); }
  abortReject(): void { this.rejecting.set(false); this.rejectionReason.set(''); }

  /** Back to draft with the reason, so the requester knows what to fix before resubmitting. */
  confirmReject(): void {
    const reason = this.rejectionReason().trim();
    if (reason.length < 3) return;
    const order = this.current()!;
    this.act(this.purchasing.rejectOrder(order.id, reason, order.version), 'purchasing.orders.form.done.rejected');
    this.abortReject();
  }

  confirmCancel(): void {
    const reason = this.cancellationReason().trim();
    if (reason.length < 3) return;
    this.act(this.purchasing.cancelOrder(this.current()!.id, reason), 'purchasing.orders.form.done.cancelled');
    this.abortCancel();
  }

  cancel(): void {
    void this.router.navigate(['/purchasing/orders']);
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  /** A step on the order, confirmed in words: they used to change the badge and nothing else (QA R3-B01). */
  private act(request: Observable<PurchaseOrder>, doneKey: string): void {
    this.saving.set(true);
    request.subscribe({
      next: (order) => {
        this.saving.set(false);
        this.notifications.showSuccess(doneKey, { number: order.number ?? '' });
        this.load(order);
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  private fail(error: unknown): void {
    this.saving.set(false);
    // The order changed while it was on screen (QA-003): show what it says now, and let the person
    // decide again on that — never retry the decision on their behalf.
    if (isDocumentChanged(error) && this.current()) {
      this.refresh(this.current()!.id);
      return;
    }
    //  El motivo del servidor —cantidad mayor que la pedida, orden que no se puede aprobar por
    //  quien la creó, cuentas sin configurar— y no un «No se pudo guardar» genérico.
    this.notifications.showHttpError(error, 'purchasing.orders.form.save_failed');
  }

  private refresh(id: string): void {
    this.purchasing.getOrder(id).subscribe({
      next: (order) => {
        this.load(order);
        this.notifications.showWarning('purchasing.orders.form.done.reloaded_changed', { number: order.number });
      },
      error: () => this.notifications.showError('procurement.order_not_found'),
    });
  }

  private load(order: PurchaseOrder): void {
    this.current.set(order);
    this.lines.clear();
    for (const line of order.lines ?? []) {
      this.lines.push(
        this.fb.group({
          id: [line.id ?? ''],
          productId: [line.productId ?? ''],
          description: [line.description, [Validators.required]],
          quantity: [Number(line.quantity), [Validators.required, Validators.min(0.000001)]],
          receivedQuantity: [Number(line.receivedQuantity ?? 0)],
          unitPrice: [Number(line.unitPrice), [Validators.required, Validators.min(0)]],
          taxRate: [Number(line.taxRate ?? 0), [rateRange(RATE_LIMITS.tax.min, RATE_LIMITS.tax.max)]],
          unitOfMeasure: [line.unitOfMeasure ?? 'UND'],
        }),
      );
    }
    this.form.patchValue(
      {
        supplierId: order.supplierId,
        currencyCode: order.currencyCode,
        branchId: order.branchId ?? null,
        orderDate: order.orderDate,
        expectedDate: order.expectedDate ?? '',
        notes: order.notes ?? '',
      },
      { emitEvent: false },
    );
    this.currencyCode.set(order.currencyCode);
    this.applyEditable();

    //  Lo que hay en pantalla es lo que hay en el servidor. Sin esto el encabezado seguía
    //  anunciando «Sin guardar» encima del aviso de «Guardado». Ver la nota en el formulario de
    //  empleado, donde se documenta por qué un indicador que miente es peor que ninguno.
    this.form.markAsPristine();
    this.tab?.markClean();

    // The order's own totals; its lines are priced by the same engine, on the same date.
    this.stored.set({ subtotal: Number(order.subtotal), taxTotal: Number(order.taxTotal), total: Number(order.total) });
    this.requestTotals();
  }

  private totalsInput(): PurchaseTaxPreviewRequest {
    const raw = this.form.getRawValue();
    return {
      date: raw.orderDate || undefined,
      currencyCode: raw.currencyCode || undefined,
      lines: (raw.lines as Record<string, unknown>[]).map((line) => ({
        quantity: Number(line['quantity']),
        unitPrice: Number(line['unitPrice']),
        taxRate: Number(line['taxRate']) || 0,
      })),
    };
  }

  private requestTotals(): void {
    const input = this.totalsInput();
    if (input.lines.length === 0 || !input.lines.every((line) => line.quantity > 0 && line.unitPrice >= 0)) {
      this.preview.hold('idle');
      return;
    }
    // A rate or a price out of range would be refused: the field says why; the panel waits for it.
    if (this.lines.invalid || this.form.get('orderDate')?.invalid) {
      this.preview.hold('invalid');
      return;
    }
    this.preview.request(input);
  }
}

/** Quantities carry six decimals, as the order's lines are stored; rounded on their decimal value. */
function roundQuantity(value: number): number {
  return roundTyped(value, 6);
}

function todayIso(): string {
  // The company's today, not the browser's or UTC (QA R3-M02).
  return tenantToday();
}
