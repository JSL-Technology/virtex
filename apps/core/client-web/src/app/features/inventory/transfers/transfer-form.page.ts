import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { LotLinesEditorComponent } from '../lots/lot-lines-editor.component';
import type { DocumentLot } from '../data/stock.service';
import { stockOfLines } from '../data/stock-of-lines';
import { handleDocumentIntents } from '../../../core/navigation/document-intent.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, ValidationErrors, Validators, AbstractControl } from '@angular/forms';
import { Router } from '@angular/router';
import { LucideAngularModule, Plus, Trash2 } from 'lucide-angular';

import { TranslateModule, FORMAT_PIPES, VxNumberInputDirective, tenantToday } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { DraftShellComponent, DraftProblem, draftProblems } from '../../../shared/components/gestures';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { VX_SELECT } from '../../../shared/components/select';
import { DialogService } from '../../../core/services/dialog.service';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { SaveStockTransfer, StockService, StockTransfer } from '../data/stock.service';
import { Warehouse, WarehousesService } from '../../masters/data/warehouses.service';
import { STOCK_DOCUMENT_TONE } from '../adjustments/adjustment-form.page';
import { ActionBarComponent, injectDocumentActions } from '../../../shared/components/action-bar';
import { MenuItem } from '../../../shared/components/context-menu';
import { injectScreenAccess } from '../../../core/modules/screen-access';
import { stockTransferActions } from '../data/stock-transfer.actions';
import { Choices } from '../../../shared/choices';
import { refreshable } from '../../../core/http/reads/refreshable';
import { quantityField } from '@virtex/shared/money';

const todayIso = (): string => tenantToday();

/** Origin and destination must differ: a transfer to the same place moves nothing. */
function distinctWarehouses(group: AbstractControl): ValidationErrors | null {
  const from = group.get('fromWarehouseId')?.value;
  const to = group.get('toWarehouseId')?.value;
  return from && to && from === to ? { sameWarehouse: true } : null;
}

/**
 * A transfer between warehouses: drafted with what goes where, then posted.
 *
 * Shows what the origin holds of each product while drafting, so a transfer the origin cannot
 * cover is visible before posting — where the server refuses it anyway, line by line.
 */
@Component({
  selector: 'app-stock-transfer-form',
  standalone: true,
  imports: [ActionBarComponent, LotLinesEditorComponent, VxNumberInputDirective, 
    ReactiveFormsModule,
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    ...VX_FORM_A11Y,
    ...VX_SELECT,
    DraftShellComponent,
    VxBadgeComponent,
    VxDateFieldComponent,
  ],
  templateUrl: './transfer-form.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StockTransferFormPage implements OnInit {

  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly stock = inject(StockService);
  private readonly warehousesApi = inject(WarehousesService);
  private readonly notifications = inject(NotificationService);
  private readonly consequences = inject(ConsequencesService);
  private readonly dialog = inject(DialogService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  readonly id = input<string>();

  protected readonly AddIcon = Plus;
  protected readonly RemoveIcon = Trash2;

  readonly form: FormGroup = this.fb.group(
    {
      date: [todayIso(), [Validators.required]],
      fromWarehouseId: ['', [Validators.required]],
      toWarehouseId: ['', [Validators.required]],
      notes: [''],
      lines: this.fb.array([]),
    },
    { validators: distinctWarehouses },
  );

  private readonly recordRead = refreshable(() => this.stock.transfer(this.id()!), { answered: (transfer) => this.fill(transfer) });
  readonly current = computed<StockTransfer | null>(() => this.recordRead.value() ?? null);
  protected readonly warehousesRead = refreshable(() => this.warehousesApi.list());
  readonly warehouses = computed<Warehouse[]>(() => (this.warehousesRead.value() ?? []).filter((warehouse) => warehouse.isActive));
  readonly saving = signal(false);
  readonly problems = signal<DraftProblem[]>([]);
  /** What the warehouse the goods leave holds of each line's product. */
  protected readonly stockHeld = stockOfLines(() =>
    this.lines.controls.map(({ value }) => ({
      productId: value.productId as string,
      warehouseId: this.form.getRawValue().fromWarehouseId as string,
    })),
  );
  readonly available = this.stockHeld.held;

  readonly status = computed(() => this.current()?.status ?? null);
  readonly editableByStatus = computed(() => !this.current() || this.status() === 'DRAFT');
  private readonly access = injectScreenAccess();
  readonly editable = computed(() => this.editableByStatus() && this.access.canEdit());

  /** What can be done with the transfer: declared once, for its bar and for its row in the list. */
  protected readonly actions = computed<MenuItem[]>(() => {
    const transfer = this.current();
    if (!transfer) return [];
    return stockTransferActions(transfer, (action) => void (action === 'post' ? this.post() : this.cancelDocument()));
  });
  readonly tone = computed<VxTone>(() => STOCK_DOCUMENT_TONE[this.status() ?? 'DRAFT']);

  protected readonly productChoices = inject(Choices).products('stock');

  constructor() {
    // What a list row's menu asked of this document (QA R3-B08): the same methods its own buttons
    // run, once it has loaded, and only while its own rules still allow them.
    handleDocumentIntents({
      route: () => (this.current()?.id ? `/inventory/transfers/${this.current()!.id}` : null),
      ready: () => !!this.current(),
      actions: injectDocumentActions(() => this.actions(), () => this.form.dirty),
    });
  }

  get lines(): FormArray {
    return this.form.get('lines') as FormArray;
  }

  ngOnInit(): void {
    this.warehousesRead.load();
    this.form
      .get('fromWarehouseId')
      ?.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.stockHeld.refresh());

    const id = this.id();
    if (id) {
      this.recordRead.load();
    } else {
      this.addLine();
    }
  }

  addLine(): void {
    this.lines.push(this.lineGroup());
    this.stockHeld.follow();
  }

  removeLine(index: number): void {
    this.lines.removeAt(index);
    this.stockHeld.follow();
  }

  onProductChange(index: number): void {
    this.stockHeld.refresh(index);
  }

  protected short(index: number): boolean {
    const held = this.available()[index];
    const quantity = Number(this.lines.at(index)?.value.quantity ?? 0);
    return typeof held === 'number' && quantity > held;
  }

  async save(): Promise<void> {
    if (!this.validateForm()) return;
    // A draft may be saved before the goods arrive, so more than is on hand is not refused here —
    // the posting refuses it. But it used to pass without a word: 500 units out of a warehouse
    // holding 38 (QA R3-M15). Now the person confirms they mean it.
    const shortLines = this.lines.controls.map((_, index) => index).filter((index) => this.short(index));
    if (shortLines.length) {
      const confirmed = await this.dialog.confirm({
        title: 'inventory.transfers.short_title',
        message: 'inventory.transfers.short_message',
        messageParams: { lines: shortLines.map((index) => index + 1).join(', ') },
        confirmText: 'inventory.transfers.short_confirm',
      });
      if (!confirmed) return;
    }
    const body = this.body();
    const existing = this.current();
    const creating = !existing;
    this.saving.set(true);
    const request = existing ? this.stock.updateTransfer(existing.id, body) : this.stock.createTransfer(body);
    request.subscribe({
      next: (transfer) => {
        this.saving.set(false);
        this.notifications.showSuccess('inventory.transfers.saved', { number: transfer.number });
        if (creating && this.tab) {
          this.tab.replaceRoute(`/inventory/transfers/${transfer.id}`, { title: transfer.number });
          return;
        }
        this.load(transfer);
      },
      error: (error: unknown) => this.fail(error, 'inventory.transfers.save_failed'),
    });
  }

  async post(): Promise<void> {
    const transfer = this.current();
    if (!transfer) return;
    const consent = await this.consequences.ask('post_transfer', { number: transfer.number, from: transfer.fromWarehouseName, to: transfer.toWarehouseName });
    if (!consent) return;
    this.saving.set(true);
    this.stock.postTransfer(transfer.id, consent).subscribe({
      next: (posted) => {
        this.saving.set(false);
        this.notifications.showSuccess('inventory.transfers.posted', { number: posted.number });
        this.load(posted);
      },
      error: (error: unknown) => this.fail(error, 'inventory.transfers.post_failed'),
    });
  }

  async cancelDocument(): Promise<void> {
    const transfer = this.current();
    if (!transfer) return;
    const consent = await this.consequences.ask('cancel_transfer', { number: transfer.number });
    if (!consent) return;
    this.saving.set(true);
    this.stock.cancelTransfer(transfer.id, consent).subscribe({
      next: (cancelled) => {
        this.saving.set(false);
        this.load(cancelled);
      },
      error: (error: unknown) => this.fail(error, 'inventory.transfers.save_failed'),
    });
  }

  cancel(): void {
    void this.router.navigateByUrl(this.organization.urlFor('/inventory/transfers'));
  }

  private validateForm(): boolean {
    const lineProblems: DraftProblem[] = [];
    this.lines.controls.forEach((control, index) => {
      const line = control.value as { productId: string; quantity: unknown };
      if (!line.productId) lineProblems.push({ message: 'inventory.adjustments.line_needs_product', params: { line: index + 1 } });
      if (!(Number(line.quantity) > 0)) lineProblems.push({ message: 'inventory.transfers.line_needs_quantity', params: { line: index + 1 } });
    });
    const ids = this.lines.controls.map((control) => control.value.productId).filter(Boolean);
    if (new Set(ids).size !== ids.length) lineProblems.push({ message: 'inventory.common.repeated_product' });
    if (this.lines.length === 0) lineProblems.push({ message: 'inventory.common.lines_required' });
    if (this.form.hasError('sameWarehouse')) lineProblems.push({ message: 'inventory.transfers.same_warehouse' });

    if (this.form.invalid || lineProblems.length) {
      this.form.markAllAsTouched();
      this.problems.set([
        ...draftProblems(this.form, {
          date: 'inventory.common.date',
          fromWarehouseId: 'inventory.transfers.from',
          toWarehouseId: 'inventory.transfers.to',
        }).filter((p) => !/\.(productId|quantity)$/.test(p.fieldId ?? '')),  // the line checks below name the line (QA R3-M05)
        ...lineProblems,
      ]);
      return false;
    }
    this.problems.set([]);
    return true;
  }

  private body(): SaveStockTransfer {
    const raw = this.form.getRawValue();
    return {
      date: raw.date,
      fromWarehouseId: raw.fromWarehouseId,
      toWarehouseId: raw.toWarehouseId,
      notes: String(raw.notes ?? '').trim() || undefined,
      lines: (raw.lines as Record<string, unknown>[]).map((line) => ({
        productId: String(line['productId']),
        quantity: Number(line['quantity']),
        ...((line['lots'] as DocumentLot[] | undefined)?.length ? { lots: line['lots'] as DocumentLot[] } : {}),
      })),
    };
  }

  private lineGroup(values: { productId?: string; quantity?: number; lots?: DocumentLot[] | null } = {}): FormGroup {
    return this.fb.group({
      productId: [values.productId ?? '', [Validators.required]],
      quantity: [values.quantity ?? null, [Validators.required, quantityField()]],
      //  Los lotes que salen (V4): un traslado puede apartar lotes vencidos o retenidos.
      lots: [values.lots ?? []],
    });
  }

  private fail(error: unknown, fallbackKey: string): void {
    this.saving.set(false);
    this.notifications.showHttpError(error, fallbackKey);
  }

  private load(transfer: StockTransfer): void {
    this.recordRead.set(transfer);
    this.fill(transfer);
  }

  private fill(transfer: StockTransfer): void {
    this.tab?.setTitle(transfer.number);
    this.lines.clear({ emitEvent: false });
    (transfer.lines ?? []).forEach((line) => {
      this.lines.push(
        this.lineGroup({
          productId: line.productId,
          quantity: Number(line.quantity),
          // Posted, the lots it moved; a draft, the ones it names.
          lots: line.movedLots?.length
            ? line.movedLots.map((lot) => ({ lotId: lot.lotId, code: lot.code, quantity: Math.abs(lot.quantity) }))
            : (line.lots ?? []),
        }),
        { emitEvent: false },
      );
    });
    this.form.patchValue(
      {
        date: String(transfer.date).slice(0, 10),
        fromWarehouseId: transfer.fromWarehouseId,
        toWarehouseId: transfer.toWarehouseId,
        notes: transfer.notes ?? '',
      },
      { emitEvent: false },
    );
    this.stockHeld.state((transfer.lines ?? []).map((line) => line.available));
    if (this.editable()) this.form.enable({ emitEvent: false });
    else this.form.disable({ emitEvent: false });
    this.form.markAsPristine();
    this.tab?.markClean();
  }
}
