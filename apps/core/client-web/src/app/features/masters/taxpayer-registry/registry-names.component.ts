import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import type { Page } from '../../../core/api/page';
import { AuthService } from '../../../core/services/auth';
import { NotificationService } from '../../../core/services/notification';
import { VxPagerComponent } from '../../../shared/components/pager';
import { NameCorrection, RegistryEntryView, RegistryOverview, TaxpayerRegistriesService } from '../data/taxpayer-registries.service';

const PAGE_SIZE = 25;

/** The names somebody proposed to put right, for another person to answer, and the ones nobody has yet. */
@Component({
  selector: 'app-registry-names',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxPagerComponent],
  templateUrl: './registry-names.component.html',
  styleUrls: ['./registry-panels.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegistryNamesComponent {
  readonly registry = input.required<RegistryOverview>();
  readonly changed = output<void>();
  /** A number whose name somebody wants to put right. */
  readonly chosen = output<string>();

  private readonly api = inject(TaxpayerRegistriesService);
  private readonly notifications = inject(NotificationService);
  private readonly me = inject(AuthService).currentUser;

  protected readonly pageSize = PAGE_SIZE;
  protected readonly correctionsPage = signal(1);
  protected readonly doubtfulPage = signal(1);
  protected readonly corrections = signal<Page<NameCorrection> | null>(null);
  protected readonly doubtful = signal<Page<RegistryEntryView> | null>(null);
  protected readonly busy = signal(false);
  protected readonly myId = computed(() => this.me()?.id ?? null);

  constructor() {
    effect(() => {
      const country = this.registry().countryCode;
      const page = this.correctionsPage();
      untracked(() => this.api.openCorrections(country, page, PAGE_SIZE).subscribe({ next: (rows) => this.corrections.set(rows), error: this.notRead }));
    });
    effect(() => {
      const country = this.registry().countryCode;
      const page = this.doubtfulPage();
      untracked(() => this.api.doubtfulNames(country, page, PAGE_SIZE).subscribe({ next: (rows) => this.doubtful.set(rows), error: this.notRead }));
    });
  }

  protected decide(correction: NameCorrection, decision: 'APPROVED' | 'DECLINED' | 'WITHDRAWN'): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.decideName(this.registry().countryCode, correction.id, decision).subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess('taxpayer_registry.operator.decided');
        this.changed.emit();
      },
      error: (error) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_done');
      },
    });
  }

  private readonly notRead = (error: unknown): void => this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_read');
}
