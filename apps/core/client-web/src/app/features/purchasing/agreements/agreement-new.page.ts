import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormArray, FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { LucideAngularModule, Plus, Trash2 } from 'lucide-angular';
import { Observable } from 'rxjs';
import { TranslateModule, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { DraftProblem, DraftShellComponent, draftProblems } from '../../../shared/components/gestures';
import { VX_SELECT } from '../../../shared/components/select';
import { VALIDITY_PRESETS, VxDateRangeComponent, completeRange } from '../../../shared/components/date';
import { NotificationService } from '../../../core/services/notification';
import { SuppliersService } from '../../../core/api/suppliers.service';
import { Supplier } from '../../../core/models/supplier.model';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { PurchasingService } from '../data/purchasing.service';

/**
 * The prices agreed with a supplier for a period, with a ceiling per line and optionally overall.
 * Saving leaves a draft on its own page: somebody else puts it into force there.
 */
@Component({
  selector: 'app-purchase-agreement-new-page',
  imports: [ReactiveFormsModule, LucideAngularModule, TranslateModule, VxNumberInputDirective, ...VX_FORM_A11Y, ...VX_SELECT, VxDateRangeComponent, DraftShellComponent],
  templateUrl: './agreement-new.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchaseAgreementNewPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly purchasing = inject(PurchasingService);
  private readonly suppliersApi = inject(SuppliersService);
  private readonly notifications = inject(NotificationService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly tab = inject(TAB_CONTEXT, { optional: true });

  protected readonly AddIcon = Plus;
  protected readonly RemoveIcon = Trash2;
  /** An agreement runs for a coming month, quarter or year. */
  protected readonly validityPresets = VALIDITY_PRESETS;

  readonly form: FormGroup = this.fb.group({
    title: ['', [Validators.required, Validators.maxLength(200)]],
    supplierId: [null as string | null, [Validators.required]],
    validFrom: [null as string | null, [Validators.required]],
    validTo: [null as string | null, [Validators.required]],
    maxAmount: [null as number | null, [Validators.min(0.01)]],
    lines: this.fb.array([]),
  });

  readonly saving = signal(false);
  readonly problems = signal<DraftProblem[]>([]);

  protected readonly searchSuppliers = (query: string, limit: number): Observable<Supplier[]> => this.suppliersApi.searchSuppliers(query, limit);
  protected readonly resolveSupplier = (id: string): Observable<Supplier> => this.suppliersApi.getSupplierById(id);
  protected readonly supplierLabel = (supplier: Supplier): string => supplier.name;
  protected readonly supplierIdOf = (supplier: Supplier): string => supplier.id;

  get lines(): FormArray {
    return this.form.get('lines') as FormArray;
  }

  ngOnInit(): void {
    this.addLine();
    this.form.markAsPristine();
  }

  setValidity(range: { from: string | null; to: string | null }): void {
    this.form.patchValue({ validFrom: range.from, validTo: range.to });
    this.form.markAsDirty();
  }

  addLine(): void {
    this.lines.push(
      this.fb.group({
        description: ['', [Validators.required, Validators.maxLength(500)]],
        unitPrice: [null as number | null, [Validators.required, Validators.min(0)]],
        taxPercent: [null as number | null, [Validators.min(0), Validators.max(100)]],
        maxQuantity: [null as number | null, [Validators.min(0.000001)]],
      }),
    );
    this.form.markAsDirty();
  }

  removeLine(index: number): void {
    this.lines.removeAt(index);
    this.form.markAsDirty();
  }

  save(): void {
    if (!this.validate()) return;
    const { title, supplierId, validFrom, validTo, maxAmount, lines } = this.form.getRawValue() as {
      title: string;
      supplierId: string;
      validFrom: string;
      validTo: string;
      maxAmount: number | null;
      lines: { description: string; unitPrice: number; taxPercent: number | null; maxQuantity: number | null }[];
    };
    this.saving.set(true);
    this.purchasing
      .createAgreement({
        title: title.trim(),
        supplierId,
        validFrom,
        validTo,
        ...(maxAmount ? { maxAmount: Number(maxAmount) } : {}),
        lines: lines.map((line) => ({
          description: line.description.trim(),
          unitPrice: Number(line.unitPrice),
          taxRate: Number(line.taxPercent ?? 0) / 100,
          ...(line.maxQuantity ? { maxQuantity: Number(line.maxQuantity) } : {}),
        })),
      })
      .subscribe({
        next: (agreement) => {
          this.saving.set(false);
          this.form.markAsPristine();
          this.tab?.markClean();
          this.notifications.showSuccess('purchasing.agreements.created');
          const route = `/purchasing/agreements/${agreement.id}`;
          if (this.tab) this.tab.replaceRoute(route, { title: agreement.number });
          else void this.router.navigateByUrl(this.organization.urlFor(route));
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'purchasing.agreements.not_saved');
        },
      });
  }

  cancel(): void {
    void this.router.navigateByUrl(this.organization.urlFor('/purchasing/agreements'));
  }

  private validate(): boolean {
    const { validFrom, validTo } = this.form.value;
    const own: DraftProblem[] = [];
    if (this.lines.length === 0) own.push({ message: 'purchasing.rfqs.needs_line' });
    //  Both dates, in order: the field says when they are not, and an agreement is not sent backwards.
    if (validFrom && validTo && !completeRange({ from: validFrom, to: validTo }))
      own.push({ message: 'shell.problem_date_order', params: { field: 'purchasing.agreements.valid_to' } });
    if (this.form.valid && !own.length) {
      this.problems.set([]);
      return true;
    }
    this.form.markAllAsTouched();
    this.problems.set([
      ...draftProblems(this.form, {
        title: 'purchasing.rfqs.title_label',
        supplierId: 'purchasing.rfqs.supplier',
        validFrom: 'purchasing.agreements.valid_from',
        validTo: 'purchasing.agreements.valid_to',
        maxAmount: 'purchasing.agreements.max_amount',
        description: 'purchasing.rfqs.description',
        unitPrice: 'purchasing.rfqs.unit_price',
        taxPercent: 'purchasing.rfqs.tax_percent',
        maxQuantity: 'purchasing.agreements.max_quantity',
      }),
      ...own,
    ]);
    return false;
  }
}
