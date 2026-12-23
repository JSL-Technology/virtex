import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import type { Page } from '../../../core/api/page';
import { DialogService } from '../../../core/services/dialog.service';
import { NotificationService } from '../../../core/services/notification';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { VxPagerComponent } from '../../../shared/components/pager';
import { RegistryOverview, RegistryVersion, RegistryVersionStatus, TaxpayerRegistriesService } from '../data/taxpayer-registries.service';
import { RegistryVersionComponent } from './registry-version.component';

const VERSION_STATE: Record<RegistryVersionStatus, { labelKey: string; tone: VxTone }> = {
  RECEIVED: { labelKey: 'taxpayer_registry.version.received', tone: 'info' },
  READING: { labelKey: 'taxpayer_registry.version.reading', tone: 'info' },
  QUARANTINED: { labelKey: 'taxpayer_registry.version.quarantined', tone: 'warning' },
  RELEASED: { labelKey: 'taxpayer_registry.version.released', tone: 'info' },
  ACTIVE: { labelKey: 'taxpayer_registry.version.active', tone: 'ok' },
  SUPERSEDED: { labelKey: 'taxpayer_registry.version.superseded', tone: 'neutral' },
  REJECTED: { labelKey: 'taxpayer_registry.version.rejected', tone: 'danger' },
  DISCARDED: { labelKey: 'taxpayer_registry.version.discarded', tone: 'neutral' },
  FAILED: { labelKey: 'taxpayer_registry.version.failed', tone: 'danger' },
};

/** Every file received, the latest first, and the way back to one that was in force. */
@Component({
  selector: 'app-registry-versions',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxBadgeComponent, VxPagerComponent, RegistryVersionComponent],
  templateUrl: './registry-versions.component.html',
  styleUrls: ['./registry-panels.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegistryVersionsComponent {
  readonly registry = input.required<RegistryOverview>();
  readonly canApprove = input(false);
  readonly changed = output<void>();

  private readonly api = inject(TaxpayerRegistriesService);
  private readonly dialogs = inject(DialogService);
  private readonly notifications = inject(NotificationService);

  protected readonly states = VERSION_STATE;
  protected readonly page = signal(1);
  protected readonly pageSize = signal(25);
  protected readonly result = signal<Page<RegistryVersion> | null>(null);
  protected readonly opened = signal<number | null>(null);
  protected readonly busy = signal(false);
  protected readonly versions = computed(() => this.result()?.rows ?? []);

  constructor() {
    // The registry object is a new one after every change to it, which is when the list is stale.
    effect(() => {
      const country = this.registry().countryCode;
      const [page, pageSize] = [this.page(), this.pageSize()];
      untracked(() => this.load(country, page, pageSize));
    });
  }

  protected toggle(version: RegistryVersion): void {
    this.opened.update((id) => (id === version.id ? null : version.id));
  }

  protected canRestore(version: RegistryVersion): boolean {
    return this.canApprove() && version.status === 'SUPERSEDED' && version.fileKept && !this.registry().moving;
  }

  protected async restore(version: RegistryVersion): Promise<void> {
    const reason = await this.dialogs.prompt({
      title: 'taxpayer_registry.operator.restore_title',
      message: 'taxpayer_registry.operator.restore_message',
      confirmText: 'taxpayer_registry.operator.restore',
      minLength: 10,
      tooShort: 'taxpayer_registry.operator.reason_too_short',
      variant: 'warning',
    });
    if (reason === null) return;
    this.busy.set(true);
    this.api.decide(this.registry().countryCode, version.id, 'restore', reason).subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess('taxpayer_registry.operator.restoring');
        this.changed.emit();
      },
      error: (error) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_done');
      },
    });
  }

  private load(country: string, page: number, pageSize: number): void {
    this.api.versions(country, page, pageSize).subscribe({
      next: (result) => this.result.set(result),
      error: (error) => this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_read'),
    });
  }
}
