import { ConsentDirective } from '@virtex/shared/ui-consent';
import { Consent } from '@virtex/shared/types';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FORMAT_PIPES, LocaleStore, TranslateModule } from '@virtex/shared/ui-i18n';
import { NotificationService } from '../../../../core/services/notification';
import { VxMomentFieldComponent } from '../../../../shared/components/date';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { Contingency, ContingencyOverview, FiscalContingencyService } from '../../data/fiscal-contingency.service';

/**
 * Records the end of a contingency, as it was declared to the authority: from that moment nothing
 * else is issued on paper, and the term to replace what was starts to run.
 */
@Component({
  selector: 'vx-contingency-end-dialog',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxDialogComponent, VxMomentFieldComponent, ConsentDirective],
  templateUrl: './contingency-end-dialog.component.html',
  styleUrls: ['./contingency-dialogs.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContingencyEndDialogComponent {
  private readonly api = inject(FiscalContingencyService);
  private readonly notifications = inject(NotificationService);
  private readonly locale = inject(LocaleStore);
  private readonly destroyRef = inject(DestroyRef);

  readonly regime = input.required<NonNullable<ContingencyOverview['regime']>>();
  readonly contingency = input.required<Contingency>();
  readonly contingencyEnded = output<Contingency>();
  readonly dismissed = output<void>();

  protected readonly endedAt = signal<Date | null>(new Date());
  protected readonly note = signal('');
  protected readonly checked = signal(false);
  protected readonly busy = signal(false);

  protected readonly today = computed(() => this.locale.today());
  protected readonly startDay = computed(() => this.locale.today(new Date(this.contingency().startedAt)));
  protected readonly endProblem = computed(() => {
    const at = this.endedAt();
    if (!at || at.getTime() > Date.now()) return 'settings.fiscal.contingency.moment_invalid';
    return at.getTime() < new Date(this.contingency().startedAt).getTime() ? 'settings.fiscal.contingency.ended_too_early' : null;
  });

  protected confirm(asked: Consent<'end_contingency'>): void {
    if (this.busy()) return;
    this.checked.set(true);
    const endedAt = this.endedAt();
    if (!endedAt || this.endProblem()) return;
    this.busy.set(true);
    this.api
      .end(this.contingency().id, { endedAt: endedAt.toISOString(), ...(this.note().trim() ? { note: this.note().trim() } : {}) }, asked)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (contingency) => {
          this.busy.set(false);
          this.contingencyEnded.emit(contingency);
        },
        error: (error) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'settings.fiscal.contingency.end_failed');
        },
      });
  }
}
