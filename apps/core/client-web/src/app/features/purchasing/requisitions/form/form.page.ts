import { ChangeDetectionStrategy, Component, Input, OnInit, computed, effect, inject, signal } from '@angular/core';
import { handleDocumentIntents } from '../../../../core/navigation/document-intent.service';
import { CommonModule } from '@angular/common';
import { FormArray, FormBuilder, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { LucideAngularModule, Plus, Trash2 } from 'lucide-angular';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';

import { DraftShellComponent, DraftProblem, draftProblems } from '../../../../shared/components/gestures';
import { TranslateModule, FORMAT_PIPES, VxNumberInputDirective, FormatService } from '@virtex/shared/ui-i18n';
import { NotificationService } from '../../../../core/services/notification';
import {
  PurchaseRequisition,
  PurchaseRequisitionStatus,
  PurchasingService,
} from '../../../../core/api/purchasing.service';
import { InventoryService } from '../../../../core/api/inventory.service';
import { Product } from '../../../../core/models/product.model';
import { TAB_CONTEXT } from '../../../../core/tabs/tab-context';
import { DialogService } from '../../../../core/services/dialog.service';
import { lifecycleCan, lifecycleEditable } from '../../../../core/lifecycle/lifecycle-editable';
import { isDocumentChanged } from '../../../../core/http/document-changed';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { VxLifecycleStripComponent } from '../../../../shared/components/lifecycle-strip';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { VxDateFieldComponent } from '../../../../shared/components/date';
import { VX_SELECT } from '../../../../shared/components/select';
import { SuppliersService } from '../../../../core/api/suppliers.service';
import { Supplier } from '../../../../core/models/supplier.model';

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
  imports: [VxNumberInputDirective, 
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
    actions: {
      'submit': () => this.canSubmit() && this.submit(),
      'approve': () => this.canDecide() && this.approve(),
      'reject': () => this.canDecide() && this.startReject(),
      'reopen': () => this.canReopen() && this.reopen(),
      'convert': () => this.canConvert() && document.getElementById('convertSupplier')?.focus(),
    },
  });

  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly purchasing = inject(PurchasingService);
  private readonly inventory = inject(InventoryService);
  private readonly notifications = inject(NotificationService);
  private readonly dialog = inject(DialogService);
  private readonly format = inject(FormatService);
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
  /** By the lifecycle the server declares and enforces, not a copy of it (QA-003). */
  readonly editable = lifecycleEditable('purchase-requisition', () => this.status());

  /** The form follows `editable`, including when the declared lifecycle arrives after the document. */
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
  // Each action is offered exactly when the declared lifecycle allows its step (see the order form).
  readonly canSubmit = lifecycleCan('purchase-requisition', () => this.status(), 'PENDING_APPROVAL');
  readonly canDecide = lifecycleCan('purchase-requisition', () => this.status(), 'APPROVED');
  /** An approved requisition becomes an order: the step the lifecycle shows next (QA R3-M07). */
  readonly canConvert = lifecycleCan('purchase-requisition', () => this.status(), 'CONVERTED_TO_PO');
  readonly convertSupplier = new FormControl<string | null>(null, Validators.required);
  private readonly suppliersApi = inject(SuppliersService);
  protected readonly searchSuppliers = (query: string, limit: number): Observable<Supplier[]> =>
    this.suppliersApi.searchSuppliers(query, limit);
  protected readonly resolveSupplier = (id: string): Observable<Supplier> => this.suppliersApi.getSupplierById(id);
  protected readonly supplierName = (supplier: Supplier): string => supplier.name;
  protected readonly supplierIdOf = (supplier: Supplier): string => supplier.id;
  protected readonly supplierTaxId = (supplier: Supplier): string | null => supplier.taxId ?? null;
  readonly canReopen = lifecycleCan('purchase-requisition', () => this.status(), 'DRAFT');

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
      unitOfMeasure: product.unitOfMeasure ?? 'UND',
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
        unitOfMeasure: String(line['unitOfMeasure'] || 'UND'),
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

  submit(): void {
    this.act(this.purchasing.submitRequisition(this.current()!.id));
  }

  convertToOrder(): void {
    const supplierId = this.convertSupplier.value;
    if (!supplierId) {
      this.convertSupplier.markAsTouched();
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

  /**
   * Approving authorises the spend: it is confirmed, naming the requisition and its amount, as an
   * order's approval is (QA-019) — and taken on the version on screen (QA-003).
   */
  async approve(): Promise<void> {
    const requisition = this.current();
    if (!requisition) return;
    const confirmed = await this.dialog.confirm({
      title: 'purchasing.requisitions.form.approve_confirm_title',
      message: 'purchasing.requisitions.form.approve_confirm_message',
      messageParams: { number: requisition.number, amount: this.format.money(this.total()) },
      confirmText: 'purchasing.requisitions.form.approve',
      variant: 'primary',
    });
    if (!confirmed) return;
    this.act(this.purchasing.approveRequisition(requisition.id, requisition.version));
  }

  /**
   * Rejecting asks for a reason first.
   *
   * Inline rather than through a browser prompt: a rejection with no reason leaves the requester
   * guessing what to change, and `window.prompt` cannot be styled, translated or tested.
   */
  readonly rejecting = signal(false);
  readonly rejectionReason = signal('');

  startReject(): void {
    this.rejecting.set(true);
  }

  cancelReject(): void {
    this.rejecting.set(false);
    this.rejectionReason.set('');
  }

  confirmReject(): void {
    const reason = this.rejectionReason().trim();
    if (reason.length < 3) return;
    const requisition = this.current()!;
    this.act(this.purchasing.rejectRequisition(requisition.id, reason, requisition.version));
    this.cancelReject();
  }

  reopen(): void {
    this.act(this.purchasing.reopenRequisition(this.current()!.id));
  }

  cancel(): void {
    void this.router.navigate(['/purchasing/requisitions']);
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private act(request: ReturnType<PurchasingService['submitRequisition']>): void {
    this.saving.set(true);
    request.subscribe({
      next: (requisition) => {
        this.saving.set(false);
        this.load(requisition);
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  private fail(error: unknown): void {
    this.saving.set(false);
    // It changed while it was on screen (QA-003): show what it says now; the person decides again.
    if (isDocumentChanged(error) && this.current()) {
      this.refresh(this.current()!.id);
      return;
    }
    this.notifications.showHttpError(error, 'purchasing.requisitions.form.save_failed');
  }

  private refresh(id: string): void {
    this.purchasing.getRequisition(id).subscribe({
      next: (requisition) => {
        this.load(requisition);
        this.notifications.showWarning('purchasing.requisitions.form.reloaded_changed', { number: requisition.number });
      },
      error: () => this.notifications.showError('procurement.requisition_not_found'),
    });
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
        }),
      );
    }
    this.form.patchValue(
      { requiredDate: requisition.requiredDate ?? '', notes: requisition.notes ?? '' },
      { emitEvent: false },
    );
    this.applyEditable();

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
