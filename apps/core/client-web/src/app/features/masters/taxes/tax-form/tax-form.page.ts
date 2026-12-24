import { Component, ChangeDetectionStrategy, inject, OnInit, signal, Input } from '@angular/core';
import { Router } from '@angular/router';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { TaxesService, CreateTaxDto, UpdateTaxDto } from '../../../../core/api/taxes.service';
import { NotificationService } from '../../../../core/services/notification';
import { TaxType, taxTypeLabel } from '../../../../core/models/tax.model';

import { DraftShellComponent, DraftProblem, draftProblems } from '../../../../shared/components/gestures';
import { TAB_CONTEXT } from '../../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { TranslateModule, LocaleStore, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { VALIDITY_PRESETS, VxDateRangeComponent, dateOrder } from '../../../../shared/components/date';
import { VxNameTranslationsComponent } from '../../../../shared/components/name-translations';
@Component({
  selector: 'app-tax-form-page',
  standalone: true,
  imports: [VxNumberInputDirective, ReactiveFormsModule, TranslateModule, DraftShellComponent, VxDateRangeComponent, ...VX_FORM_A11Y, VxNameTranslationsComponent],
  templateUrl: './tax-form.page.html',
  styleUrls: ['./tax-form.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxFormPage implements OnInit {
  /** La ventana que hospeda esta página, cuando la hay. Nula si la monta el router. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  @Input() id?: string;
  private fb = inject(FormBuilder);
  private router = inject(Router);
  private taxesService = inject(TaxesService);
  private notificationService = inject(NotificationService);
  private readonly locale = inject(LocaleStore);
  taxForm!: FormGroup;
  isEditMode = signal(false);
  isLoading = signal(true);
  taxTypes = Object.values(TaxType);
  readonly taxTypeLabel = taxTypeLabel;
  /**
   * Qué falta antes de guardar, leído del propio formulario.
   *
   * `signal` puesta al intentar guardar y no un `computed` sobre el formulario: el resumen debe
   * aparecer cuando el usuario pulsa, no mientras teclea el primer campo — un formulario recién
   * abierto es inválido por definición y regañar por ello enseña a no leer los avisos.
   */
  readonly problems = signal<DraftProblem[]>([]);
  /** The law's rate: what it fixes is read, not edited. */
  readonly statutory = signal(false);
  /** A rate starts on a date the law sets, usually with no end; the periods only help when it has one. */
  protected readonly validityPresets = VALIDITY_PRESETS;
  cancel(): void {
    void this.router.navigate(['/masters/taxes']);
  }
  ngOnInit(): void {
    this.taxForm = this.fb.group({
      name: ['', Validators.required],
      nameTranslations: [{}],
      rate: [0, [Validators.required, Validators.min(0)]],
      type: [TaxType.PERCENTAGE, Validators.required],
      // The tenant's own country, not a hard-coded 'DO'.
      countryCode: [this.locale.tenantContext()?.countryCode || ''],
      // The period the rate may be applied in (audit 2026-11-07, LOC-06): a document dated outside
      // it cannot use it. A rate that changes by law is ended here and recorded again from the new date.
      effectiveFrom: [null as string | null],
      effectiveTo: [null as string | null],
    }, { validators: dateOrder('effectiveFrom', 'effectiveTo') });
    // A percentage is at most 100 (QA M-04: a 150 % tax was accepted); a fixed amount has no cap.
    const applyRateCap = (type: TaxType) =>
      this.taxForm.get('rate')?.setValidators(
        type === TaxType.PERCENTAGE
          ? [Validators.required, Validators.min(0), Validators.max(100)]
          : [Validators.required, Validators.min(0)],
      );
    applyRateCap(TaxType.PERCENTAGE);
    this.taxForm.get('type')?.valueChanges.subscribe((type: TaxType) => {
      applyRateCap(type);
      this.taxForm.get('rate')?.updateValueAndValidity();
    });
    if (this.id) {
      this.isEditMode.set(true);
      this.loadTaxData(this.id);
    } else {
      this.isLoading.set(false);
    }
  }
  loadTaxData(id: string): void {
    this.taxesService.getTaxById(id).subscribe({
      next: (tax) => {
        this.taxForm.patchValue(tax);
        this.statutory.set(!!tax.statutoryCode);
        if (tax.statutoryCode) for (const fixed of ['rate', 'type', 'countryCode', 'effectiveFrom', 'effectiveTo']) this.taxForm.get(fixed)?.disable();
        this.isLoading.set(false);
      },
      error: () => {
        this.notificationService.showError('masters.tax_form.tax_could_not_loaded');
        this.router.navigate(['/masters/taxes']);
      },
    });
  }
  saveTax(): void {
    if (this.taxForm.invalid) {
      this.taxForm.markAllAsTouched();
      //  El aviso decía «completa los campos requeridos» sin decir cuáles. El resumen los nombra,
      //  y cada línea lleva al campo — que es lo que convierte un formulario que no guarda en un
      //  formulario que dice qué le falta.
      this.problems.set(
        draftProblems(this.taxForm, {
          name: 'masters.tax_form.tax_name',
          rate: 'masters.tax_form.rate',
          type: 'masters.tax_form.type',
          countryCode: 'masters.tax_form.country_code_optional',
          effectiveFrom: 'masters.tax_form.effective_from',
          effectiveTo: 'masters.tax_form.effective_to',
        }),
      );
      return;
    }
    this.problems.set([]);
    this.isLoading.set(true);
    const formValue = this.taxForm.getRawValue();
    const operation = this.isEditMode()
      ? this.taxesService.updateTax(this.id!, formValue as UpdateTaxDto)
      : this.taxesService.createTax(formValue as CreateTaxDto);
    operation.subscribe({
      next: () => {
        this.notificationService.showSuccess(this.isEditMode() ? 'masters.tax_form.tax_updated' : 'masters.tax_form.tax_created');
        //  Esta ventana ya cumplió: el registro existe y la página se va a la lista. Si se dejara
        //  abierta seguiría anunciándose como «el formulario nuevo», y el siguiente clic en «Nuevo»
        //  la enfocaría con el documento ya guardado dentro. Ver `TabContext.close`.
        void this.router.navigate(['/masters/taxes']).then(() => this.tab?.close());
      },
      error: (error: unknown) => {
        this.notificationService.showHttpError(error, this.isEditMode() ? 'masters.tax_form.error_updating_tax' : 'masters.tax_form.error_creating_tax');
        this.isLoading.set(false);
      },
    });
  }
}