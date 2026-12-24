import { VxBranchPickerComponent } from '../../../../shared/components/branch-picker';
import { handleDocumentIntents } from '../../../../core/navigation/document-intent.service';
import { ChangeDetectionStrategy, Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { LucideAngularModule, Plus, Trash2 } from 'lucide-angular';

import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { DraftShellComponent, DraftProblem, draftProblems } from '../../../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES, FormatService, LocaleStore, VxNumberInputDirective, tenantToday } from '@virtex/shared/ui-i18n';
import { CurrenciesService } from '../../../../core/api/currencies.service';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { NotificationService } from '../../../../core/services/notification';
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
import { ProductUnitsService, pricePerLineUnit } from '../../../inventory/data/product-units.service';
import { TAB_CONTEXT } from '../../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { VxLifecycleStripComponent } from '../../../../shared/components/lifecycle-strip';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { VxDateFieldComponent, dateOrder } from '../../../../shared/components/date';
import { VX_SELECT } from '../../../../shared/components/select';
import { PercentInputDirective } from '../../../../shared/directives/percent-input.directive';
import { AiProvenanceBadgeComponent } from '../../../ai/provenance/ai-provenance-badge.component';
import { ActionBarComponent, injectDocumentActions } from '../../../../shared/components/action-bar';
import { RecordLinkDirective } from '../../../../shared/components/record-link';
import { MenuItem } from '../../../../shared/components/context-menu';
import { injectScreenAccess } from '../../../../core/modules/screen-access';
import { PurchaseOrderAction, purchaseOrderActions } from '../../data/purchase-order.actions';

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
  imports: [RecordLinkDirective, ActionBarComponent, VxNumberInputDirective, AiProvenanceBadgeComponent, PercentInputDirective, VxBranchPickerComponent,
    CommonModule,
    ReactiveFormsModule,
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    DraftShellComponent,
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
    actions: injectDocumentActions(() => this.actions(), () => this.form.dirty),
  });

  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly purchasing = inject(PurchasingService);
  private readonly suppliersApi = inject(SuppliersService);
  private readonly inventory = inject(InventoryService);
  /** The units each product's lines can be in (INV-14); the cost scales by the factor of the one chosen. */
  readonly lineUnits = inject(ProductUnitsService).forForm();
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);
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

  /** Once the supplier has seen it, the terms are not ours alone to change. */
  readonly editableByStatus = computed(
    () => this.isNew() || this.status() === 'DRAFT' || this.status() === 'PENDING_APPROVAL',
  );
  private readonly access = injectScreenAccess();
  readonly editable = computed(() => this.editableByStatus() && this.access.canEdit());

  /** What can be done with the order: declared once, for its bar and for its row in the list. */
  protected readonly actions = computed<MenuItem[]>(() => {
    const order = this.current();
    return order ? purchaseOrderActions(order, (action) => this.runAction(action)) : [];
  });

  private runAction(action: PurchaseOrderAction): void {
    const steps: Record<PurchaseOrderAction, () => unknown> = {
      submit: () => this.submit(),
      approve: () => this.approve(),
      send: () => this.send(),
      receive: () => this.receive(),
      'create-bill': () => this.createBill(),
      close: () => this.closeOrder(),
      reject: () => this.reject(),
      withdraw: () => this.withdraw(),
      cancel: () => this.cancelOrder(),
    };
    void steps[action]();
  }

  /** Deliveries recorded against the order, with the entry each one posted. */
  readonly receipts = signal<PurchaseOrderReceipt[]>([]);

  readonly subtotal = signal(0);
  readonly taxTotal = signal(0);
  readonly total = signal(0);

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
        error: () => undefined, // The form itself says why its record is not here.
      });
    } else {
      this.addLine();
    }

    this.form.valueChanges.subscribe(() => this.recomputeTotals());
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
        taxRate: [0, [Validators.min(0), Validators.max(1)]],
        unitOfMeasure: ['UND'],
        //  Page-only, never sent: the factor of the unit and the cost per stock unit (INV-14).
        unitFactor: [1],
        stockUnitCost: [null as number | null],
      }),
    );
  }

  removeLine(index: number): void {
    this.lines.removeAt(index);
    this.recomputeTotals();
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
      stockUnitCost: Number(product.cost) || 0,
      unitFactor: 1,
      taxRate: Number(product.taxRate) || 0,
      unitOfMeasure: product.unitOfMeasure ?? 'UND',
    });
    //  Then the line in the product's purchase unit, at the cost of one of it (INV-14).
    this.lineUnits.load(product.id, (units) => {
      if (line.get('productId')?.value !== product.id) return;
      this.applyUnit(index, units.purchaseUnit);
    });
  }

  /** The units a line's product can be in; the line's own alone while they load. */
  unitOptionsFor(index: number): string[] {
    const line = this.lines.at(index);
    return this.lineUnits.options(line.get('productId')?.value, line.get('unitOfMeasure')?.value);
  }

  stockUnitOf(index: number): string | null {
    return this.lineUnits.stockUnit(this.lines.at(index).get('productId')?.value);
  }

  /**
   * A line moved to another unit: its factor and, while the order still carries the catalogue's
   * cost, the cost of one of the new unit. A cost the buyer typed is theirs and stays.
   */
  onUnitChange(index: number, unit: string): void {
    this.applyUnit(index, unit);
  }

  private applyUnit(index: number, unit: string): void {
    const line = this.lines.at(index);
    const before = Number(line.get('unitFactor')?.value) || 1;
    const factor = this.lineUnits.factor(line.get('productId')?.value, unit);
    const perStockUnit = line.get('stockUnitCost')?.value as number | null;
    const current = Number(line.get('unitPrice')?.value) || 0;
    const followsCatalogue = perStockUnit !== null && Math.abs(current - pricePerLineUnit(perStockUnit, before)) < 0.000001;
    line.patchValue({
      unitOfMeasure: unit,
      unitFactor: factor,
      ...(followsCatalogue ? { unitPrice: pricePerLineUnit(perStockUnit, factor) } : {}),
    });
  }

  lineNet(line: { quantity: number; unitPrice: number }): number {
    return round(Number(line.quantity || 0) * Number(line.unitPrice || 0));
  }

  lineTotal(line: { quantity: number; unitPrice: number; taxRate: number }): number {
    const net = this.lineNet(line);
    return round(net + net * Number(line.taxRate || 0));
  }

  /** What is still to arrive on a line: the figure a buyer chases. */
  outstanding(line: { quantity: number; receivedQuantity: number }): number {
    return round(Number(line.quantity || 0) - Number(line.receivedQuantity || 0));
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
        unitOfMeasure: String(line['unitOfMeasure'] || '').trim() || (line['productId'] ? undefined : 'UND'),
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

  async submit(): Promise<void> {
    const { id, number } = this.current()!;
    this.saving.set(true);
    await this.consequences.undoable('submit_order', {
      run: (consent) => this.purchasing.submitOrder(id, consent),
      undo: (_, consent) => this.purchasing.reopenOrder(id, consent),
      says: () => ({ number }),
      changed: (order) => this.load(order),
      failed: 'purchasing.orders.form.save_failed',
    });
    this.saving.set(false);
  }

  async approve(): Promise<void> {
    const order = this.current()!;
    const consent = await this.consequences.ask('approve_order', { number: order.number, supplier: this.supplierOf(order), total: this.format.money(order.total, order.currencyCode) });
    if (consent) this.act(this.purchasing.approveOrder(order.id, consent), 'purchasing.orders.form.done.approved');
  }

  async send(): Promise<void> {
    const order = this.current()!;
    const consent = await this.consequences.ask('send_order', { number: order.number, supplier: this.supplierOf(order) });
    if (consent) this.act(this.purchasing.sendOrder(order.id, consent), 'purchasing.orders.form.done.sent');
  }

  /** Its author takes it back before anybody decides: until now only an approver could return it. */
  async withdraw(): Promise<void> {
    const { id, number } = this.current()!;
    const consent = await this.consequences.ask('withdraw_order', { number });
    if (consent) this.act(this.purchasing.reopenOrder(id, consent), 'purchasing.orders.form.done.withdrawn');
  }

  private supplierOf(order: PurchaseOrder): string {
    return order.supplier?.name ?? '—';
  }

  /** Record what arrived: a receipt of its own, opened with what is still outstanding. */
  receive(): void {
    void this.router.navigate(['/purchasing/receipts/new'], { queryParams: { orderId: this.current()!.id } });
  }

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
  async closeOrder(): Promise<void> {
    const { id, number } = this.current()!;
    const consent = await this.consequences.ask('close_order', { number });
    if (consent) this.act(this.purchasing.closeOrder(id, consent), 'purchasing.orders.form.done.closed');
  }

  /** Back to draft with the reason, so the requester knows what to fix before resubmitting. */
  async reject(): Promise<void> {
    const { id, number } = this.current()!;
    const consent = await this.consequences.ask('reject_order', { number });
    if (consent) this.act(this.purchasing.rejectOrder(id, consent), 'purchasing.orders.form.done.rejected');
  }

  async cancelOrder(): Promise<void> {
    const { id, number } = this.current()!;
    const consent = await this.consequences.ask('cancel_order', { number });
    if (consent) this.act(this.purchasing.cancelOrder(id, consent), 'purchasing.orders.form.done.cancelled');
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
    //  El motivo del servidor —cantidad mayor que la pedida, orden que no se puede aprobar por
    //  quien la creó, cuentas sin configurar— y no un «No se pudo guardar» genérico.
    this.notifications.showHttpError(error, 'purchasing.orders.form.save_failed');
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
          taxRate: [Number(line.taxRate ?? 0), [Validators.min(0), Validators.max(1)]],
          unitOfMeasure: [line.unitOfMeasure ?? 'UND'],
          unitFactor: [Number((line as { stockFactor?: number }).stockFactor) || 1],
          stockUnitCost: [null as number | null],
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
    if (this.editable()) this.form.enable({ emitEvent: false });
    else this.form.disable({ emitEvent: false });

    //  Lo que hay en pantalla es lo que hay en el servidor. Sin esto el encabezado seguía
    //  anunciando «Sin guardar» encima del aviso de «Guardado». Ver la nota en el formulario de
    //  empleado, donde se documenta por qué un indicador que miente es peor que ninguno.
    this.form.markAsPristine();
    this.tab?.markClean();

    this.recomputeTotals();
  }

  private recomputeTotals(): void {
    let subtotal = 0;
    let tax = 0;
    for (const line of this.lines.controls) {
      const net = this.lineNet(line.value);
      subtotal = round(subtotal + net);
      tax = round(tax + net * Number(line.value.taxRate || 0));
    }
    this.subtotal.set(subtotal);
    this.taxTotal.set(tax);
    this.total.set(round(subtotal + tax));
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function todayIso(): string {
  // The company's today, not the browser's or UTC (QA R3-M02).
  return tenantToday();
}
