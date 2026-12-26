import { ChangeDetectionStrategy, Component, OnInit, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormArray, FormBuilder, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { LucideAngularModule, Plus, Trash2 } from 'lucide-angular';
import { Observable, filter, tap } from 'rxjs';
import { TranslateModule, FORMAT_PIPES, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { DraftProblem, DraftShellComponent, draftProblems } from '../../../shared/components/gestures';
import { VX_SELECT } from '../../../shared/components/select';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { NotificationService } from '../../../core/services/notification';
import { SuppliersService } from '../../../core/api/suppliers.service';
import { Supplier } from '../../../core/models/supplier.model';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { PurchaseRequisition, PurchasingService } from '../data/purchasing.service';

/**
 * Asking several suppliers for a price: what is needed —typed here, or taken from an approved
 * requisition— and who is asked. Saving leaves it as a draft on its own page, where it is sent.
 */
@Component({
  selector: 'app-rfq-new-page',
  imports: [ReactiveFormsModule, LucideAngularModule, TranslateModule, VxNumberInputDirective, ...FORMAT_PIPES, ...VX_FORM_A11Y, ...VX_SELECT, VxDateFieldComponent, DraftShellComponent],
  templateUrl: './rfq-new.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RfqNewPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly purchasing = inject(PurchasingService);
  private readonly suppliersApi = inject(SuppliersService);
  private readonly notifications = inject(NotificationService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  /** `?requisitionId=` — from an approved requisition. */
  readonly requisitionId = input<string>();

  protected readonly AddIcon = Plus;
  protected readonly RemoveIcon = Trash2;

  readonly form: FormGroup = this.fb.group({
    title: ['', [Validators.required, Validators.maxLength(200)]],
    requisitionId: [''],
    responseDueDate: [null as string | null],
    suppliers: this.fb.array([], Validators.required),
    lines: this.fb.array([]),
  });
  /** The field a supplier is looked for in; choosing one invites it and empties the field. */
  readonly invited = new FormControl<string | null>(null);

  readonly requisitions = signal<PurchaseRequisition[]>([]);
  readonly saving = signal(false);
  readonly problems = signal<DraftProblem[]>([]);

  protected readonly searchSuppliers = (query: string, limit: number): Observable<Supplier[]> =>
    this.suppliersApi.searchSuppliers(query, limit).pipe(tap((found) => found.forEach((supplier) => this.names.set(supplier.id, supplier.name))));
  protected readonly resolveSupplier = (id: string): Observable<Supplier> => this.suppliersApi.getSupplierById(id);
  protected readonly supplierLabel = (supplier: Supplier): string => supplier.name;
  protected readonly supplierIdOf = (supplier: Supplier): string => supplier.id;
  private readonly names = new Map<string, string>();

  constructor() {
    this.invited.valueChanges.pipe(filter((id): id is string => !!id), takeUntilDestroyed()).subscribe((id) => this.invite(id));
  }

  get lines(): FormArray {
    return this.form.get('lines') as FormArray;
  }

  get suppliers(): FormArray {
    return this.form.get('suppliers') as FormArray;
  }

  /** Without a requisition the lines are written here; with one, they are its own. */
  get writesLines(): boolean {
    return !this.form.value.requisitionId;
  }

  ngOnInit(): void {
    this.addLine();
    this.form.markAsPristine();
    this.purchasing.listRequisitions(1, 100).subscribe({
      next: ({ rows }) => this.requisitions.set(rows.filter((one) => one.status === 'APPROVED')),
      error: (error: unknown) => this.notifications.showHttpError(error, 'purchasing.rfqs.requisitions_failed'),
    });
    const preset = this.requisitionId();
    if (preset) this.form.patchValue({ requisitionId: preset });
  }

  addLine(): void {
    this.lines.push(
      this.fb.group({
        description: ['', [Validators.required, Validators.maxLength(500)]],
        quantity: [null as number | null, [Validators.required, Validators.min(0.000001)]],
      }),
    );
    this.form.markAsDirty();
  }

  removeLine(index: number): void {
    this.lines.removeAt(index);
    this.form.markAsDirty();
  }

  private invite(id: string): void {
    this.invited.setValue(null, { emitEvent: false });
    if (this.suppliers.value.some((one: { id: string }) => one.id === id)) return;
    this.suppliers.push(this.fb.group({ id: [id], name: [this.names.get(id) ?? ''] }));
    this.form.markAsDirty();
  }

  uninvite(index: number): void {
    this.suppliers.removeAt(index);
    this.form.markAsDirty();
  }

  save(): void {
    //  A requisition brings its own lines, so the ones on this page are neither asked for nor sent.
    if (this.writesLines) this.lines.enable({ emitEvent: false });
    else this.lines.disable({ emitEvent: false });
    if (!this.validate()) return;
    const { title, requisitionId, responseDueDate, suppliers, lines } = this.form.value as {
      title: string;
      requisitionId: string;
      responseDueDate: string | null;
      suppliers: { id: string }[];
      lines?: { description: string; quantity: number }[];
    };
    this.saving.set(true);
    this.purchasing
      .createRfq({
        title: title.trim(),
        supplierIds: suppliers.map((one) => one.id),
        ...(requisitionId ? { requisitionId } : { lines: (lines ?? []).map((line) => ({ description: line.description.trim(), quantity: Number(line.quantity) })) }),
        ...(responseDueDate ? { responseDueDate } : {}),
      })
      .subscribe({
        next: (rfq) => {
          this.saving.set(false);
          this.form.markAsPristine();
          this.tab?.markClean();
          this.notifications.showSuccess('purchasing.rfqs.created');
          const route = `/purchasing/rfqs/${rfq.id}`;
          if (this.tab) this.tab.replaceRoute(route, { title: rfq.number });
          else void this.router.navigateByUrl(this.organization.urlFor(route));
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'purchasing.rfqs.not_saved');
        },
      });
  }

  cancel(): void {
    void this.router.navigateByUrl(this.organization.urlFor('/purchasing/rfqs'));
  }

  private validate(): boolean {
    const missing: DraftProblem[] = [];
    if (this.suppliers.length === 0) missing.push({ message: 'purchasing.rfqs.needs_supplier', fieldId: 'rfq-supplier' });
    if (this.writesLines && this.lines.length === 0) missing.push({ message: 'purchasing.rfqs.needs_line' });
    if (this.form.valid && !missing.length) {
      this.problems.set([]);
      return true;
    }
    this.form.markAllAsTouched();
    this.problems.set([
      ...draftProblems(this.form, {
        title: 'purchasing.rfqs.title_label',
        description: 'purchasing.rfqs.description',
        quantity: 'purchasing.rfqs.quantity',
      }),
      ...missing,
    ]);
    return false;
  }
}
