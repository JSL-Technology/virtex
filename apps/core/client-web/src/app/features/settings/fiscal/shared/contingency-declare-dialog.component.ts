import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DAY_MS } from '@virtex/shared/formats';
import { FORMAT_PIPES, LocaleStore, TranslateModule } from '@virtex/shared/ui-i18n';
import type { FiscalContingencyScopeValue } from '@virtex/shared/types';
import { NotificationService } from '../../../../core/services/notification';
import { VxMomentFieldComponent } from '../../../../shared/components/date';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { Contingency, ContingencyOverview, FiscalContingencyService } from '../../data/fiscal-contingency.service';

/** The shortest reason the server takes. */
const MIN_REASON = 3;

/**
 * Records a contingency the company declared at its authority's portal (R-03).
 *
 * It says first that nothing is sent from here: no authority offers a service that receives the
 * declaration, and a person who took this for the declaration itself would issue on paper with
 * nothing behind it.
 */
@Component({
  selector: 'vx-contingency-declare-dialog',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxDialogComponent, VxMomentFieldComponent],
  templateUrl: './contingency-declare-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContingencyDeclareDialogComponent {
  private readonly api = inject(FiscalContingencyService);
  private readonly notifications = inject(NotificationService);
  private readonly locale = inject(LocaleStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly regime = input.required<NonNullable<ContingencyOverview['regime']>>();
  readonly declared = output<Contingency>();
  readonly dismissed = output<void>();

  protected readonly scope = signal<FiscalContingencyScopeValue>('TOTAL');
  protected readonly branchIds = signal<readonly string[]>([]);
  protected readonly startedAt = signal<Date | null>(new Date());
  protected readonly reason = signal('');
  protected readonly reference = signal('');
  /** The person asked to go on: what is missing is said from then on. */
  protected readonly checked = signal(false);
  protected readonly busy = signal(false);

  protected readonly today = computed(() => this.locale.today());
  protected readonly earliest = computed(() => this.locale.today(new Date(Date.now() - this.regime().termDays * DAY_MS)));
  protected readonly branchesMissing = computed(() => this.scope() === 'PARTIAL' && this.branchIds().length === 0);
  protected readonly reasonMissing = computed(() => this.reason().trim().length < MIN_REASON);
  /** What is wrong with the moment, as a key; null when it stands. */
  protected readonly startProblem = computed(() => {
    const at = this.startedAt();
    if (!at || at.getTime() > Date.now()) return 'settings.fiscal.contingency.moment_invalid';
    return at.getTime() < Date.now() - this.regime().termDays * DAY_MS ? 'settings.fiscal.contingency.started_too_early' : null;
  });

  protected toggle(branchId: string): void {
    this.branchIds.update((chosen) => (chosen.includes(branchId) ? chosen.filter((id) => id !== branchId) : [...chosen, branchId]));
  }

  protected confirm(): void {
    if (this.busy()) return;
    this.checked.set(true);
    const startedAt = this.startedAt();
    if (!startedAt || this.startProblem() || this.branchesMissing() || this.reasonMissing()) return;
    this.busy.set(true);
    this.api
      .declare({
        scope: this.scope(),
        ...(this.scope() === 'PARTIAL' ? { branchIds: [...this.branchIds()] } : {}),
        reason: this.reason().trim(),
        ...(this.reference().trim() ? { authorityReference: this.reference().trim() } : {}),
        startedAt: startedAt.toISOString(),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (contingency) => {
          this.busy.set(false);
          this.declared.emit(contingency);
        },
        error: (error) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'settings.fiscal.contingency.declare_failed');
        },
      });
  }
}
