import { ChangeDetectionStrategy, Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { handleDocumentIntents } from '../../../../core/navigation/document-intent.service';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { LucideAngularModule, Plus, Trash2 } from 'lucide-angular';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';

import { DraftShellComponent, DraftProblem, draftProblems } from '../../../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES, FormatService, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { NotificationService } from '../../../../core/services/notification';
import {
  PurchaseRequisition,
  PurchaseRequisitionStatus,
  PurchasingService,
} from '../../../../core/api/purchasing.service';
import { InventoryService } from '../../../../core/api/inventory.service';
import { Product } from '../../../../core/models/product.model';
import { ProductUnitsService, pricePerLineUnit } from '../../../inventory/data/product-units.service';
import { TAB_CONTEXT } from '../../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { VxLifecycleStripComponent } from '../../../../shared/components/lifecycle-strip';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { VxDateFieldComponent } from '../../../../shared/components/date';
import { VX_SELECT } from '../../../../shared/components/select';
import { SuppliersService } from '../../../../core/api/suppliers.service';
import { Supplier } from '../../../../core/models/supplier.model';
import { ActionBarComponent, injectDocumentActions } from '../../../../shared/components/action-bar';
import { MenuItem } from '../../../../shared/components/context-menu';
import { injectScreenAccess } from '../../../../core/modules/screen-access';
import { PurchaseRequisitionAction, purchaseRequisitionActions } from '../../data/purchase-requisition.actions';

/**
 * Raising and deciding a purchase requisition.
 *
 * The screen this belongs to listed three requisitions invented in the browser and had no form at
 * all: the "New requisition" button led nowhere. What a requisition needs, and what this carries:
 * lines saying what is actually wanted, an estimate per line so an approver can see the size of
 * the commitment, a date it is needed by, and the reason — which is the thing an approver actually
 * reads before deciding.
 *
 * The lifecycle buttons live here rather than on the list because the decision belongs next to
 * what is being decided.
 */
@Component({
  selector: 'app-requisition-form-page',
  standalone: true,
  imports: [ActionBarComponent, VxNumberInputDirective, 
    CommonModule,
    ReactiveFormsModule,
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    DraftShellComponent,
    ...VX_FORM_A11Y, ...VX_SELECT, VxBadgeComponent, VxLifecycleStripComponent, VxAmountComponent, VxDateFieldComponent],
  templateUrl: './form.page.html',
  styleUrls: ['./form.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RequisitionFormPage implements OnInit {
  /**
   * What a list row's menu asked of this document (QA R3-B08): the same methods its own buttons
   * run, once it has loaded, and only while its own rules still allow them.
   */
  private readonly documentIntents = handleDocumentIntents({
    route: () => (this.current()?.id ? `/purchasing/requisitions/${this.current()!.id}/edit` : null),
    ready: () => !!this.current(),
    actions: injectDocumentActions(() => this.actions(), () => this.form.dirty),
  });

  private readonly fb = inject(FormBuilder);
  private readonly consequences = inject(ConsequencesService);
  private readonly format = inject(FormatService);
  private readonly router = inject(Router);
  private readonly purchasing = inject(PurchasingService);
  private readonly inventory = inject(InventoryService);
  /** The units each product's lines can be in (INV-14); the cost scales by the factor of the one chosen. */
  readonly lineUnits = inject(ProductUnitsService).forForm();
  private readonly notifications = inject(NotificationService);
  /** La ventana que hospeda esta página, cuando la hay. Nula si la monta el router. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  /** Delivered as a component input by the tab shell, which mounts pages outside the outlet. */
  @Input() id?: string;

  protected readonly AddIcon = Plus;
  protected readonly RemoveIcon = Trash2;

  form!: FormGroup;
  readonly saving = signal(false);
  readonly current = signal<PurchaseRequisition | null>(null);
  readonly problems = signal<DraftProblem[]>([]);

  readonly isNew = computed(() => !this.current());
  readonly status = computed<PurchaseRequisitionStatus | null>(() => this.current()?.status ?? null);

  /** El mismo vocabulario que la lista de solicitudes, y ahora la misma tabla. */
  readonly statusTone = computed<VxTone>(() => {
    switch (this.status()) {
      case 'APPROVED':
        return 'ok';
      case 'CONVERTED_TO_PO':
        return 'info';
      case 'PENDING_APPROVAL':
        return 'warning';
      case 'REJECTED':
        return 'danger';
      default:
        return 'draft';
    }
  });

  /** Only a draft may be edited: a document under review cannot change under its reviewer. */
  readonly editableByStatus = computed(() => this.isNew() || this.status() === 'DRAFT');
  private readonly access = injectScreenAccess();
  readonly editable = computed(() => this.editableByStatus() && this.access.canEdit());

  /** What can be done with the requisition: declared once, for its bar and for its row in the list. */
  protected readonly actions = computed<MenuItem[]>(() => {
    const requisition = this.current();
    return requisition ? purchaseRequisitionActions(requisition, (action) => this.runAction(action)) : [];
  });

  private runAction(action: PurchaseRequisitionAction): void {
    const steps: Record<PurchaseRequisitionAction, () => unknown> = {
      submit: () => this.submit(),
      approve: () => this.approve(),
      convert: () => this.convertToOrder(),
      reopen: () => this.reopen(),
      reject: () => this.reject(),
    };
    void steps[action]();
  }

  /** An approved requisition becomes an order (QA R3-M07), once it is known who will supply it. */
  protected readonly choosingSupplier = computed(() => this.status() === 'APPROVED' && this.access.canEdit());
  readonly convertSupplier = new FormControl<string | null>(null, Validators.required);
  private readonly suppliersApi = inject(SuppliersService);
  protected readonly searchSuppliers = (query: string, limit: number): Observable<Supplier[]> =>
    this.suppliersApi.searchSuppliers(query, limit);
  protected readonly resolveSupplier = (id: string): Observable<Supplier> => this.suppliersApi.getSupplierById(id);
  protected readonly supplierName = (supplier: Supplier): string => supplier.name;
  protected readonly supplierIdOf = (supplier: Supplier): string => supplier.id;
  protected readonly supplierTaxId = (supplier: Supplier): string | null => supplier.taxId ?? null;

  readonly total = signal(0);

  ngOnInit(): void {
    this.form = this.fb.group({
      requiredDate: [''],
      notes: [''],
      lines: this.fb.array([]),
    });

    if (this.id) {
      this.purchasing.getRequisition(this.id).subscribe({
        next: (requisition) => this.load(requisition),
        error: () => this.notifications.showError('procurement.requisition_not_found'),
      });
    } else {
      this.addLine();
    }

    this.form.valueChanges.subscribe(() => this.recomputeTotal());
  }

  get lines(): FormArray {
    return this.form.get('lines') as FormArray;
  }

  addLine(): void {
    this.lines.push(
      this.fb.group({
        productId: [''],
        description: ['', [Validators.required]],
        quantity: [1, [Validators.required, Validators.min(0.000001)]],
        estimatedUnitPrice: [0, [Validators.min(0)]],
        unitOfMeasure: ['UND'],
        //  Page-only, never sent: the factor of the unit and the cost per stock unit (INV-14).
        unitFactor: [1],
        stockUnitCost: [null as number | null],
      }),
    );
  }

  removeLine(index: number): void {
    this.lines.removeAt(index);
    this.recomputeTotal();
  }

  /** Busca productos en el servidor. Campo de función: `vx-select` lo recibe como entrada. */
  protected readonly searchProducts = (query: string, limit: number): Observable<Product[]> =>
    this.inventory
      .searchProducts(query, limit)
      .pipe(tap((products) => products.forEach((product) => this.remember(product))));

  /** Nombra el producto que un id designa: una requisición guardada llega con líneas de catálogo. */
  protected readonly resolveProduct = (id: string): Observable<Product> =>
    this.inventory.getProductById(id).pipe(tap((product) => this.remember(product)));

  protected readonly productName = (product: Product): string => product.name;
  protected readonly productId = (product: Product): string => product.id;
  protected readonly productSku = (product: Product): string | null =>
    (product as { sku?: string }).sku ?? null;

  /**
   * Los productos que este formulario ha visto, por id.
   *
   * El catálogo ya no se descarga entero, pero nada aquí necesita el registro después de haber
   * rellenado la línea: se guarda solo para no volver a pedir el mismo producto.
   */
  private readonly productsById = new Map<string, Product>();

  private remember(product: Product): void {
    this.productsById.set(product.id, product);
  }

  /**
   * Picking a catalogue product fills the line in.
   *
   * The description stays editable afterwards: what the requester writes is what the approver and
   * then the supplier read, and "Tóner negro, el de la impresora de recepción" is more useful than
   * the catalogue's name.
   */
  onProductChange(index: number, product: Product | null): void {
    //  El producto llega del campo, no de una lista cargada de antemano. Limpiarlo devuelve la
    //  línea a texto libre y deja intacto lo que el solicitante ya había escrito.
    if (!product) return;
    this.remember(product);
    const line = this.lines.at(index);
    line.patchValue({
      description: line.value.description || product.name,
      estimatedUnitPrice: Number(product.cost) || 0,
      stockUnitCost: Number(product.cost) || 0,
      unitFactor: 1,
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
   * A line moved to another unit: its factor and, while the requisition still carries the catalogue's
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
    const current = Number(line.get('estimatedUnitPrice')?.value) || 0;
    const followsCatalogue = perStockUnit !== null && Math.abs(current - pricePerLineUnit(perStockUnit, before)) < 0.000001;
    line.patchValue({
      unitOfMeasure: unit,
      unitFactor: factor,
      ...(followsCatalogue ? { estimatedUnitPrice: pricePerLineUnit(perStockUnit, factor) } : {}),
    });
  }

  lineTotal(line: { quantity: number; estimatedUnitPrice: number }): number {
    return round(Number(line.quantity || 0) * Number(line.estimatedUnitPrice || 0));
  }

  save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.problems.set(
        draftProblems(this.form, {
          description: 'purchasing.requisitions.form.description',
          quantity: 'purchasing.requisitions.form.quantity',
        }),
      );
      return;
    }
    this.problems.set([]);

    const raw = this.form.getRawValue();
    const body = {
      requiredDate: raw.requiredDate || undefined,
      notes: raw.notes || undefined,
      lines: (raw.lines as Record<string, string | number>[]).map((line) => ({
        productId: (line['productId'] as string) || undefined,
        description: String(line['description']),
        quantity: Number(line['quantity']),
        estimatedUnitPrice: Number(line['estimatedUnitPrice']) || 0,
        unitOfMeasure: String(line['unitOfMeasure'] || '').trim() || (line['productId'] ? undefined : 'UND'),
      })),
    };

    this.saving.set(true);
    const request = this.current()
      ? this.purchasing.updateRequisition(this.current()!.id, body)
      : this.purchasing.createRequisition(body);

    const creating = !this.current();

    request.subscribe({
      next: (requisition) => {
        this.saving.set(false);
        this.notifications.showSuccess('purchasing.requisitions.form.saved');

        //  Ya no es «Nueva requisición»: la ventana y la URL pasan a la requisición, que se vuelve
        //  a montar sobre su propia ruta. Ver `TabContext.replaceRoute`.
        if (creating && this.tab) {
          this.tab.replaceRoute(`/purchasing/requisitions/${requisition.id}/edit`, {
            title: requisition.number,
          });
          return;
        }

        this.load(requisition);
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  async submit(): Promise<void> {
    const { id, number } = this.current()!;
    this.saving.set(true);
    await this.consequences.undoable('submit_requisition', {
      run: (consent) => this.purchasing.submitRequisition(id, consent),
      undo: (_, consent) => this.purchasing.reopenRequisition(id, consent),
      says: () => ({ number }),
      changed: (requisition) => this.load(requisition),
      failed: 'purchasing.requisitions.form.save_failed',
    });
    this.saving.set(false);
  }

  convertToOrder(): void {
    const supplierId = this.convertSupplier.value;
    if (!supplierId) {
      this.convertSupplier.markAsTouched();
      document.getElementById('convertSupplier')?.focus();
      return;
    }
    this.saving.set(true);
    this.purchasing.orderFromRequisition(this.current()!.id, supplierId).subscribe({
      next: (order) => {
        this.saving.set(false);
        void this.router.navigate(['/purchasing/orders', order.id, 'edit']);
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  async approve(): Promise<void> {
    const { id, number, totalAmount } = this.current()!;
    const consent = await this.consequences.ask('approve_requisition', { number, total: this.format.money(totalAmount) });
    if (consent) this.act(this.purchasing.approveRequisition(id, consent), 'purchasing.requisitions.form.done.approved');
  }

  /** Rejecting asks for a reason first: without one the requester is left guessing what to change. */
  async reject(): Promise<void> {
    const { id, number } = this.current()!;
    const consent = await this.consequences.ask('reject_requisition', { number });
    if (consent) this.act(this.purchasing.rejectRequisition(id, consent), 'purchasing.requisitions.form.done.rejected');
  }

  async reopen(): Promise<void> {
    const { id, number } = this.current()!;
    const consent = await this.consequences.ask('reopen_requisition', { number });
    if (consent) this.act(this.purchasing.reopenRequisition(id, consent), 'purchasing.requisitions.form.done.reopened');
  }

  cancel(): void {
    void this.router.navigate(['/purchasing/requisitions']);
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private act(request: Observable<PurchaseRequisition>, doneKey: string): void {
    this.saving.set(true);
    request.subscribe({
      next: (requisition) => {
        this.saving.set(false);
        this.notifications.showSuccess(doneKey, { number: requisition.number });
        this.load(requisition);
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  private fail(error: unknown): void {
    this.saving.set(false);
    this.notifications.showHttpError(error, 'purchasing.requisitions.form.save_failed');
  }

  private load(requisition: PurchaseRequisition): void {
    this.current.set(requisition);
    this.lines.clear();
    for (const line of requisition.lines ?? []) {
      this.lines.push(
        this.fb.group({
          productId: [line.productId ?? ''],
          description: [line.description, [Validators.required]],
          quantity: [Number(line.quantity), [Validators.required, Validators.min(0.000001)]],
          estimatedUnitPrice: [Number(line.estimatedUnitPrice), [Validators.min(0)]],
          unitOfMeasure: [line.unitOfMeasure ?? 'UND'],
          unitFactor: [Number((line as { stockFactor?: number }).stockFactor) || 1],
          stockUnitCost: [null as number | null],
        }),
      );
    }
    this.form.patchValue(
      { requiredDate: requisition.requiredDate ?? '', notes: requisition.notes ?? '' },
      { emitEvent: false },
    );
    if (!this.editable()) this.form.disable({ emitEvent: false });
    else this.form.enable({ emitEvent: false });

    //  Lo que hay en pantalla es lo que hay en el servidor. Ver la nota en el formulario de
    //  empleado sobre por qué el indicador de «Sin guardar» tiene que dejar de mentir.
    this.form.markAsPristine();
    this.tab?.markClean();

    this.recomputeTotal();
  }

  private recomputeTotal(): void {
    this.total.set(
      round(
        this.lines.controls.reduce((sum, line) => sum + this.lineTotal(line.value), 0),
      ),
    );
  }
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
