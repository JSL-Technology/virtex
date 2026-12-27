import { AuthService } from '../../../../core/services/auth';
import { VxEmptyStateComponent, VxSpinnerComponent } from '../../../../shared/components/feedback';
import { SettingsActionsDirective } from '../../shell';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  FiscalSettingsService,
  TaxJurisdiction,
} from '../../../../core/api/fiscal-settings.service';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { NotificationService } from '../../../../core/services/notification';
import { TranslateModule, FORMAT_PIPES, VxNumberInputDirective, tenantToday } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VALIDITY_PRESETS, VxDateRangeComponent, dateOrder } from '../../../../shared/components/date';
import { HasPermissionDirective } from '../../../../shared/directives/has-permission.directive';
import { CountryNamePipe } from '../../../../shared/pipes/country-name.pipe';

/**
 * Where the tenant is registered to collect sales tax, and at what rate.
 *
 * ## Why this screen is load-bearing
 *
 * In the markets with no national rate — the United States, Brazil — the rate is a property of
 * the delivery address, and the server determines it from these rows. With none of them a sale is
 * correctly untaxed for want of nexus, and the invoice says so; with the wrong ones it is taxed
 * wrongly every month. Until this screen existed the table was reachable only through the API,
 * which meant a tenant could not become able to invoice in the United States without a developer.
 *
 * The list is grouped by state because that is how a taxpayer thinks about their obligations: they
 * are registered in a state, and the county, city and district rates hang off it.
 */
@Component({
  selector: 'app-tax-jurisdictions-page',
  standalone: true,
  imports: [CountryNamePipe, HasPermissionDirective, VxNumberInputDirective, VxEmptyStateComponent, SettingsActionsDirective, VxSpinnerComponent, CommonModule, ReactiveFormsModule, TranslateModule, ...FORMAT_PIPES, ...VX_FORM_A11Y, VxDateRangeComponent],
  templateUrl: './tax-jurisdictions.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxJurisdictionsPage implements OnInit {
  /** Whether this person may change the section; read-only otherwise (from the settings shell). */
  private readonly auth = inject(AuthService);
  protected readonly canAdd = computed(() => this.auth.hasPermissions(['taxes:create']));

  private readonly api = inject(FiscalSettingsService);
  private readonly fb = inject(FormBuilder);
  private readonly consequences = inject(ConsequencesService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  readonly jurisdictions = signal<TaxJurisdiction[]>([]);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly showForm = signal(false);

  protected readonly levelKeys: Record<TaxJurisdiction['level'], string> = {
    STATE: 'settings.pages.tax_jurisdictions.level_state',
    COUNTY: 'settings.pages.tax_jurisdictions.level_county',
    CITY: 'settings.pages.tax_jurisdictions.level_city',
    SPECIAL: 'settings.pages.tax_jurisdictions.level_special',
  };
  protected readonly levels = Object.keys(this.levelKeys) as TaxJurisdiction['level'][];

  protected readonly sourcings = [
    { value: 'DESTINATION', labelKey: 'settings.pages.tax_jurisdictions.sourcing_destination' },
    { value: 'ORIGIN', labelKey: 'settings.pages.tax_jurisdictions.sourcing_origin' },
  ] as const;

  /**
   * The rate is entered as a percentage and stored as a fraction.
   *
   * A tenant reads their state's rate as `6.25`, and asking them to type `0.0625` is how a rate
   * ends up a hundred times too small in a filing.
   */
  /** A rate takes effect on a date and stays until another supersedes it. */
  protected readonly validityPresets = VALIDITY_PRESETS;

  readonly form = this.fb.group({
    countryCode: ['US', [Validators.required, Validators.minLength(2), Validators.maxLength(2)]],
    stateCode: ['', Validators.required],
    county: [''],
    city: [''],
    postalCode: [''],
    level: ['STATE', Validators.required],
    name: ['', Validators.required],
    ratePercent: [0, [Validators.required, Validators.min(0), Validators.max(100)]],
    isRegistered: [true],
    sourcing: ['DESTINATION'],
    effectiveFrom: [tenantToday(), Validators.required],
    effectiveTo: [''],
  },
      {
        //  El orden de las dos fechas, que no comprobaba nadie: un rango invertido se
        //  guardaba tal cual. El error cae en el grupo Y en el control tardío, para que
        //  el resumen del armazón de borrador pueda nombrar un campo.
        validators: dateOrder('effectiveFrom', 'effectiveTo'),
      },
    );

  /** Grouped by state, which is how a taxpayer thinks about where they are registered. */
  readonly byState = computed(() => {
    const groups = new Map<string, TaxJurisdiction[]>();
    for (const row of this.jurisdictions()) {
      const key = `${row.countryCode}:${row.stateCode}`;
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    return [...groups.values()].map((rows) => ({ countryCode: rows[0].countryCode, stateCode: rows[0].stateCode, rows }));
  });

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    this.loading.set(true);
    this.api
      .jurisdictions()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rows) => {
          this.jurisdictions.set(rows);
          this.loading.set(false);
        },
        error: () => {
          this.loading.set(false);
          this.notifications.showError('settings.pages.tax_jurisdictions.load_failed');
        },
      });
  }

  toggleForm(): void {
    this.showForm.update((open) => !open);
  }

  save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const value = this.form.getRawValue();
    this.saving.set(true);

    this.api
      .createJurisdiction({
        countryCode: (value.countryCode ?? 'US').toUpperCase(),
        stateCode: (value.stateCode ?? '').toUpperCase(),
        county: value.county || null,
        city: value.city || null,
        postalCode: value.postalCode || null,
        level: value.level as TaxJurisdiction['level'],
        name: value.name ?? '',
        // Entered as a percentage, stored as a fraction.
        rate: Number(value.ratePercent ?? 0) / 100,
        isRegistered: Boolean(value.isRegistered),
        sourcing: value.sourcing as TaxJurisdiction['sourcing'],
        effectiveFrom: value.effectiveFrom ?? '',
        effectiveTo: value.effectiveTo || null,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.showForm.set(false);
          this.form.reset({
            countryCode: 'US',
            level: 'STATE',
            sourcing: 'DESTINATION',
            isRegistered: true,
            ratePercent: 0,
            effectiveFrom: tenantToday(),
          });
          this.load();
        },
        error: (error) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'settings.pages.tax_jurisdictions.save_failed');
        },
      });
  }

  async remove(row: TaxJurisdiction): Promise<void> {
    const consent = await this.consequences.ask('delete_tax_jurisdiction', { name: row.name });
    if (!consent) return;
    this.api
      .deleteJurisdiction(row.id, consent)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.load(),
        error: (error: unknown) => this.notifications.showHttpError(error, 'settings.pages.tax_jurisdictions.delete_failed'),
      });
  }

  /** Stored as a fraction, read as a percentage. */
  percent(rate: number): number {
    return rate * 100;
  }
}
