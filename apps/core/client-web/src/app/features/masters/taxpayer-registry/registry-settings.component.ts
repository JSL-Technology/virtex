import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { DialogService } from '../../../core/services/dialog.service';
import { NotificationService } from '../../../core/services/notification';
import { RegistryOverview, RegistrySettings, TaxpayerRegistriesService } from '../data/taxpayer-registries.service';

type NumberSetting = { [K in keyof RegistrySettings]: RegistrySettings[K] extends number ? K : never }[keyof RegistrySettings];

interface NumberField {
  key: NumberSetting;
  labelKey: string;
  min: number;
  max: number;
  /** The server keeps the limits in hundredths of a percent; a person reads percents. */
  percent: boolean;
}

const LIMITS: NumberField[] = [
  { key: 'maxRemovedBp', labelKey: 'taxpayer_registry.settings.max_removed', min: 0, max: 100, percent: true },
  { key: 'maxStatusChangedBp', labelKey: 'taxpayer_registry.settings.max_status_changed', min: 0, max: 100, percent: true },
  { key: 'maxNameChangedBp', labelKey: 'taxpayer_registry.settings.max_name_changed', min: 0, max: 100, percent: true },
  { key: 'maxAddedBp', labelKey: 'taxpayer_registry.settings.max_added', min: 0, max: 100, percent: true },
];
const DAYS: NumberField[] = [
  { key: 'warnAfterDays', labelKey: 'taxpayer_registry.settings.warn_after', min: 1, max: 365, percent: false },
  { key: 'alertAfterDays', labelKey: 'taxpayer_registry.settings.alert_after', min: 2, max: 365, percent: false },
  { key: 'individualHistoryDays', labelKey: 'taxpayer_registry.settings.individual_history', min: 30, max: 3650, percent: false },
  { key: 'sourceFileDays', labelKey: 'taxpayer_registry.settings.source_file', min: 30, max: 3650, percent: false },
];

/** How a market's registry behaves for every company of the deployment. */
@Component({
  selector: 'app-registry-settings',
  standalone: true,
  imports: [TranslateModule],
  templateUrl: './registry-settings.component.html',
  styleUrls: ['./registry-panels.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegistrySettingsComponent {
  readonly registry = input.required<RegistryOverview>();
  readonly canApprove = input(false);
  readonly changed = output<void>();

  private readonly api = inject(TaxpayerRegistriesService);
  private readonly dialogs = inject(DialogService);
  private readonly notifications = inject(NotificationService);

  protected readonly limits = LIMITS;
  protected readonly days = DAYS;
  protected readonly draft = signal<RegistrySettings | null>(null);
  protected readonly busy = signal(false);

  protected readonly problem = computed(() => {
    const draft = this.draft();
    if (!draft) return null;
    const outside = [...LIMITS, ...DAYS].some((field) => {
      const value = shown(field, draft[field.key]);
      return !Number.isFinite(value) || value < field.min || value > field.max;
    });
    if (outside) return 'taxpayer_registry.settings.out_of_range';
    return draft.alertAfterDays <= draft.warnAfterDays ? 'taxpayer_registry.settings.alert_before_warn' : null;
  });

  /** Only what is kept: the page is read again now and then, and that must not undo what is being typed. */
  private readonly saved = computed(() => this.registry().settings, { equal: (one, other) => JSON.stringify(one) === JSON.stringify(other) });

  constructor() {
    effect(() => {
      const { mode, stopSuspendedIssuer, showIndividualNames, maxRemovedBp, maxStatusChangedBp, maxNameChangedBp, maxAddedBp, warnAfterDays, alertAfterDays, individualHistoryDays, sourceFileDays } =
        this.saved();
      untracked(() =>
        this.draft.set({ mode, stopSuspendedIssuer, showIndividualNames, maxRemovedBp, maxStatusChangedBp, maxNameChangedBp, maxAddedBp, warnAfterDays, alertAfterDays, individualHistoryDays, sourceFileDays }),
      );
    });
  }

  protected valueOf(field: NumberField): number {
    return shown(field, this.draft()?.[field.key] ?? 0);
  }

  protected set(change: Partial<RegistrySettings>): void {
    this.draft.update((draft) => draft && { ...draft, ...change });
  }

  protected setNumber(field: NumberField, typed: string): void {
    const value = typed.trim() === '' ? NaN : Number(typed);
    this.set({ [field.key]: Math.round(field.percent ? value * 100 : value) });
  }

  protected async save(): Promise<void> {
    const draft = this.draft();
    if (!draft || this.problem() || this.busy()) return;
    // The one choice that turns on something the law protects is asked about on its own.
    if (draft.showIndividualNames && !this.registry().settings.showIndividualNames) {
      const agreed = await this.dialogs.confirm({
        title: 'taxpayer_registry.settings.names_title',
        message: 'taxpayer_registry.settings.names_message',
        confirmText: 'taxpayer_registry.settings.names_confirm',
        variant: 'warning',
      });
      if (!agreed) return;
    }
    this.busy.set(true);
    this.api.configure(this.registry().countryCode, draft).subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess('taxpayer_registry.settings.saved');
        this.changed.emit();
      },
      error: (error) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_done');
      },
    });
  }
}

function shown(field: NumberField, value: number): number {
  return field.percent ? value / 100 : value;
}
