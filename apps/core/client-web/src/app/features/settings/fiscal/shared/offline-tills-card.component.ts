import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { composeKey } from '@virtex/shared/types';
import { TranslateService } from '@ngx-translate/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { CountryPackService } from '../../../../core/api/country-pack.service';
import { AuthService } from '../../../../core/services/auth';
import { NonePipe } from '../../../../core/http/reads/none.pipe';
import { NotificationService } from '../../../../core/services/notification';
import { VxBadgeComponent } from '../../../../shared/components/badge';
import { FiscalDocumentTypeView, fiscalDocumentTypeLabel } from '../../data/fiscal-settings.service';
import { OfflinePolicy, OfflinePolicyField, OfflinePolicyView, OfflineTillsService, SigningDevice, tillNameOf } from '../../data/offline-tills.service';
import { DeviceAct, OfflineTillDialogComponent } from './offline-till-dialog.component';
import { refreshable } from '../../../../core/http/reads/refreshable';

/** A field of the policy as the form shows it. */
interface PolicyField {
  field: OfflinePolicyField;
  labelKey: string;
  labelParams: Record<string, unknown>;
  /** The document type it is a reserve of. */
  type: string | null;
  limits: { min: number; max: number };
}

/**
 * What the company's tills may do when they lose the server (R-05): whether the ones it authorises
 * sign electronic documents by themselves, for how long, and how many numbers each keeps.
 *
 * Authorising a device lets it sign for the company, so each one is compared with the code on its
 * own screen before it is let in, and whoever does it proves again who they are (the server asks).
 */
@Component({
  selector: 'vx-offline-tills-card',
  standalone: true,
  imports: [NonePipe, TranslateModule, ...FORMAT_PIPES, VxBadgeComponent, OfflineTillDialogComponent],
  templateUrl: './offline-tills-card.component.html',
  styleUrls: ['./offline-tills-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OfflineTillsCardComponent implements OnInit {
  private readonly api = inject(OfflineTillsService);
  private readonly notifications = inject(NotificationService);
  private readonly countryPack = inject(CountryPackService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  /** The market's document types, for the names of what each till keeps. */
  readonly documentTypes = input<FiscalDocumentTypeView[]>([]);

  protected readonly k = composeKey;
  protected readonly authority = computed(() => this.countryPack.pack()?.fiscalAuthority ?? '—');
  /** Every route of this card asks for the same permission: without it, nothing is shown nor asked. */
  protected readonly allowed = inject(AuthService).hasPermissions(['settings:edit_company']);
  protected readonly policyRead = refreshable(() => this.api.policy(), {
    answered: (policy) => {
      this.fill(policy);
      if (policy.supported) this.devicesRead.load();
    },
  });
  /** Null until read. */
  protected readonly policy = computed<OfflinePolicyView | null>(() => this.policyRead.value() ?? null);
  protected readonly devicesRead = refreshable(() => this.api.devices(), {
    failed: 'settings.fiscal.offline_tills.load_failed',
    answered: (devices) => this.act(devices),
  });
  protected readonly devices = computed<SigningDevice[]>(() => this.devicesRead.value() ?? []);
  /** A market with neither electronic documents a till signs nor pre-printed ones has nothing here. */
  protected readonly applies = computed(() => {
    const policy = this.policy();
    return !!policy && (policy.supported || policy.documentTypes.paper !== null);
  });

  /** The form: whether it is on, and each number as typed (null while empty). */
  protected readonly enabled = signal(false);
  protected readonly typed = signal<Record<OfflinePolicyField, number | null>>({ leaseHours: null, consumerReserve: null, taxpayerReserve: null, paperReserve: null });
  protected readonly checked = signal(false);
  protected readonly saving = signal(false);

  protected readonly fields = computed<PolicyField[]>(() => {
    const policy = this.policy();
    if (!policy) return [];
    const reserve = (field: OfflinePolicyField, type: string | null): PolicyField[] =>
      type ? [{ field, type, labelKey: fiscalDocumentTypeLabel(this.documentTypes(), type), labelParams: {}, limits: policy.limits[field] }] : [];
    return [
      ...(policy.supported && this.enabled()
        ? [
            { field: 'leaseHours' as const, type: null, labelKey: 'settings.fiscal.offline_tills.lease_hours', labelParams: {}, limits: policy.limits.leaseHours },
            ...reserve('consumerReserve', policy.documentTypes.consumer),
            ...reserve('taxpayerReserve', policy.documentTypes.taxpayer),
          ]
        : []),
      ...reserve('paperReserve', policy.documentTypes.paper),
    ];
  });
  protected readonly dirty = computed(() => {
    const policy = this.policy();
    return !!policy && (this.enabled() !== policy.signingEnabled || this.fields().some(({ field }) => this.typed()[field] !== policy[field]));
  });

  /** What is being done to which device, while its dialog is open. */
  protected readonly acting = signal<{ act: DeviceAct; device: SigningDevice } | null>(null);
  protected readonly pending = computed(() => this.devices().filter((device) => device.status === 'PENDING').length);
  /** The device the terminal stops using if this one is authorised. */
  protected readonly replaced = computed(() => {
    const acting = this.acting();
    return this.devices().some((device) => device.status === 'AUTHORIZED' && device.terminalId === acting?.device.terminalId && device.id !== acting.device.id);
  });

  ngOnInit(): void {
    if (!this.allowed) return;
    this.policyRead.load();
  }

  /** What was asked of a device, until it is known how that device stands now. */
  private asked: { act: DeviceAct; listed: SigningDevice } | null = null;

  /**
   * Opens an act on the device as it stands now, not as it was when the page was read: a till is
   * handed the key at any moment, and what is confirmed says until when it can still sign.
   */
  protected open(act: DeviceAct, listed: SigningDevice): void {
    this.asked = { act, listed };
    this.devicesRead.load();
  }

  private act(devices: readonly SigningDevice[]): void {
    const asked = this.asked;
    if (!asked) return;
    this.asked = null;
    const device = devices.find((candidate) => candidate.id === asked.listed.id);
    if (device && device.status === asked.listed.status) this.acting.set({ act: asked.act, device });
    else this.notifications.showWarning('settings.fiscal.offline_tills.changed');
  }

  protected write(field: OfflinePolicyField, value: string): void {
    this.typed.update((typed) => ({ ...typed, [field]: value.trim() === '' ? null : Number(value) }));
  }

  protected invalid({ field, limits }: PolicyField): boolean {
    const value = this.typed()[field];
    return value === null || !Number.isInteger(value) || value < limits.min || value > limits.max;
  }

  protected save(): void {
    const policy = this.policy();
    if (this.saving() || !policy) return;
    this.checked.set(true);
    if (this.fields().some((field) => this.invalid(field))) return;
    const typed = this.typed();
    // What is not on screen is not being changed: it is sent as it was.
    const shown = new Set(this.fields().map(({ field }) => field));
    const value = (field: OfflinePolicyField) => (shown.has(field) ? (typed[field] as number) : policy[field]);
    const next: OfflinePolicy = {
      signingEnabled: this.enabled(),
      leaseHours: value('leaseHours'),
      consumerReserve: value('consumerReserve'),
      taxpayerReserve: value('taxpayerReserve'),
      paperReserve: value('paperReserve'),
    };
    this.saving.set(true);
    this.api
      .savePolicy(next)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (saved) => {
          this.saving.set(false);
          this.policyRead.set(saved);
          this.fill(saved);
          this.notifications.showSuccess('settings.fiscal.offline_tills.saved');
        },
        error: (error) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'settings.fiscal.offline_tills.save_failed');
        },
      });
  }

  protected nameOf(device: SigningDevice): string {
    return tillNameOf(device, (key) => this.translate.instant(key));
  }

  /** Withdrawn, and still able to sign with what it had been handed. */
  protected maySign(device: SigningDevice): boolean {
    return !!device.leaseExpiresAt && Date.parse(device.leaseExpiresAt) > Date.now();
  }

  protected toneOf(device: SigningDevice): 'ok' | 'warning' | 'danger' | 'neutral' {
    if (device.status === 'AUTHORIZED') return 'ok';
    if (device.status === 'PENDING') return 'warning';
    return this.maySign(device) ? 'danger' : 'neutral';
  }

  protected onDone(): void {
    this.acting.set(null);
    this.devicesRead.load();
  }

  private fill(policy: OfflinePolicyView): void {
    this.enabled.set(policy.signingEnabled);
    const { leaseHours, consumerReserve, taxpayerReserve, paperReserve } = policy;
    this.typed.set({ leaseHours, consumerReserve, taxpayerReserve, paperReserve });
    this.checked.set(false);
  }
}
