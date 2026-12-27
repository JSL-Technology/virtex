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
  MarketCoverage,
  WithholdingRegime,
} from '../../../../core/api/fiscal-settings.service';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { NotificationService } from '../../../../core/services/notification';
import { TranslateModule, FORMAT_PIPES, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { composeKey } from '@virtex/shared/types';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { HasPermissionDirective } from '../../../../shared/directives/has-permission.directive';
import { CountryNamePipe } from '../../../../shared/pipes/country-name.pipe';

/**
 * The withholding regimes the tenant maintains, and what the product covers in their market.
 *
 * ## Why the two are on one screen
 *
 * They answer the same question from opposite sides. The coverage says what this product does for
 * you here; the regimes are what you supply when the answer is "the rate depends on something only
 * you know". Most of this product's markets are ones where the built-in catalogue deliberately
 * holds nothing — Colombia's ReteICA is municipal, Peru's detracciones depend on the good — so for
 * those tenants this table is the whole of their withholding configuration.
 *
 * `legalBasis` is a required field on the form for the same reason it is required on the entity:
 * the point of moving withholding off the request was to stop the rate being a number somebody
 * typed.
 */
@Component({
  selector: 'app-withholding-regimes-page',
  standalone: true,
  imports: [CountryNamePipe, HasPermissionDirective, VxNumberInputDirective, VxEmptyStateComponent, SettingsActionsDirective, VxSpinnerComponent, CommonModule, ReactiveFormsModule, TranslateModule, ...FORMAT_PIPES, ...VX_FORM_A11Y],
  templateUrl: './withholding-regimes.page.html',
  styleUrls: ['./withholding-regimes.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WithholdingRegimesPage implements OnInit {
  /** Whether this person may change the section; read-only otherwise (from the settings shell). */
  private readonly auth = inject(AuthService);
  protected readonly canAdd = computed(() => this.auth.hasPermissions(['taxes:create']));

  private readonly api = inject(FiscalSettingsService);
  private readonly fb = inject(FormBuilder);
  private readonly consequences = inject(ConsequencesService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  readonly regimes = signal<WithholdingRegime[]>([]);
  readonly coverage = signal<MarketCoverage | null>(null);
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly showForm = signal(false);

  protected readonly kindKeys: Record<WithholdingRegime['kind'], string> = {
    VAT: 'settings.pages.withholding.kind_vat',
    INCOME: 'settings.pages.withholding.kind_income',
  };
  protected readonly kinds = Object.keys(this.kindKeys) as WithholdingRegime['kind'][];

  protected readonly scopes = [
    { value: 'ANY', labelKey: 'settings.pages.withholding.scope_any' },
    { value: 'SERVICES', labelKey: 'settings.pages.withholding.scope_services' },
    { value: 'GOODS', labelKey: 'settings.pages.withholding.scope_goods' },
  ] as const;

  protected readonly payerTypes = [
    { value: 'COMPANY', labelKey: 'settings.pages.withholding.company' },
    { value: 'WITHHOLDING_AGENT', labelKey: 'settings.pages.withholding.designated_withholding_agent' },
    { value: 'GOVERNMENT', labelKey: 'settings.pages.withholding.government' },
    { value: 'INDIVIDUAL', labelKey: 'settings.pages.withholding.individual' },
  ] as const;

  readonly form = this.fb.group({
    code: ['', Validators.required],
    label: ['', Validators.required],
    kind: ['VAT', Validators.required],
    ratePercent: [0, [Validators.required, Validators.min(0), Validators.max(100)]],
    payers: [[] as string[], Validators.required],
    scope: ['ANY'],
    legalBasis: ['', [Validators.required, Validators.minLength(3)]],
  });

  ngOnInit(): void {
    this.load();
    this.api
      .coverage()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (coverage) => this.coverage.set(coverage),
        // The coverage statement is context, not the point of the page: failing to load it must
        // not stop a tenant configuring the regimes they came here for.
        error: () => this.coverage.set(null),
      });
  }

  private load(): void {
    this.loading.set(true);
    this.api
      .withholdingRegimes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rows) => {
          this.regimes.set(rows);
          this.loading.set(false);
        },
        error: () => {
          this.loading.set(false);
          this.notifications.showError('settings.pages.withholding.load_failed');
        },
      });
  }

  toggleForm(): void {
    this.showForm.update((open) => !open);
  }

  togglePayer(value: string): void {
    const current = this.form.controls.payers.value ?? [];
    this.form.controls.payers.setValue(
      current.includes(value) ? current.filter((item) => item !== value) : [...current, value],
    );
  }

  isPayerSelected(value: string): boolean {
    return (this.form.controls.payers.value ?? []).includes(value);
  }

  save(): void {
    if (this.form.invalid || (this.form.controls.payers.value ?? []).length === 0) {
      this.form.markAllAsTouched();
      this.notifications.showError('settings.pages.withholding.name_least_one_kind_buyer_applies');
      return;
    }
    const value = this.form.getRawValue();
    this.saving.set(true);

    this.api
      .createWithholdingRegime({
        code: value.code ?? '',
        label: value.label ?? '',
        kind: value.kind as WithholdingRegime['kind'],
        // Entered as a percentage, stored as a fraction, like every other rate in the product.
        rate: Number(value.ratePercent ?? 0) / 100,
        payers: value.payers ?? [],
        payees: [],
        scope: value.scope as WithholdingRegime['scope'],
        legalBasis: value.legalBasis ?? '',
        isActive: true,
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.showForm.set(false);
          this.form.reset({ kind: 'VAT', scope: 'ANY', ratePercent: 0, payers: [] });
          this.load();
        },
        error: (error) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'settings.pages.withholding.save_failed');
        },
      });
  }

  async remove(row: WithholdingRegime): Promise<void> {
    const consent = await this.consequences.ask('delete_withholding_regime', { name: row.label });
    if (!consent) return;
    this.api
      .deleteWithholdingRegime(row.id, consent)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.load(),
        error: (error: unknown) => this.notifications.showHttpError(error, 'settings.pages.withholding.delete_failed'),
      });
  }

  percent(rate: number): number {
    return rate * 100;
  }

  /** The catalogue key for a coverage level, so the reader's language decides how it is worded. */
  levelKey(level: string): string {
    return composeKey('settings.fiscal.level', level);
  }

  capabilityKey(capability: string): string {
    return composeKey('settings.fiscal.capability', capability);
  }
}
