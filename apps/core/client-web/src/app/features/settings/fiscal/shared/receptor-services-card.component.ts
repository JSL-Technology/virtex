import { AuthService } from '../../../../core/services/auth';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { TranslateModule } from '@virtex/shared/ui-i18n';
import { FiscalSettingsService, ReceptorServices } from '../../data/fiscal-settings.service';
import { NotificationService } from '../../../../core/services/notification';
import { VxBadgeComponent } from '../../../../shared/components/badge';

/**
 * The company as an electronic receptor: the addresses its suppliers and customers send documents
 * to, which the company registers with its authority, and whether it declared that they must
 * authenticate first.
 *
 * Shown only where the server says the market has a receptor (`receptorServices()` is not null).
 * The declaration is the company's to make before its authority; switching it on here without
 * having declared it would refuse every document a counterparty sends, which the hint says.
 */
@Component({
  selector: 'vx-receptor-services-card',
  standalone: true,
  imports: [TranslateModule, VxBadgeComponent],
  templateUrl: './receptor-services-card.component.html',
  styleUrls: ['./receptor-services-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceptorServicesCardComponent implements OnInit {
  private readonly api = inject(FiscalSettingsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly auth = inject(AuthService);
  /** Shown, not changeable: the declaration is `taxes:edit`. */
  protected readonly readonly = computed(() => !this.auth.hasPermissions(['taxes:edit']));
  readonly services = signal<ReceptorServices | null>(null);
  readonly saving = signal(false);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.api
      .receptorServices()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (services) => this.services.set(services),
        error: () => this.services.set(null),
      });
  }

  setAuthentication(required: boolean): void {
    this.saving.set(true);
    this.api
      .saveRegimeSettings({ inboundAuthentication: required })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.notifications.showSuccess('settings.fiscal.receptor.saved');
          this.load();
        },
        error: (error) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'settings.fiscal.receptor.save_failed');
          this.load();
        },
      });
  }

  async copy(value: string | null): Promise<void> {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      this.notifications.showSuccess('settings.fiscal.receptor.copied');
    } catch {
      this.notifications.showError('settings.fiscal.receptor.copy_failed');
    }
  }
}
