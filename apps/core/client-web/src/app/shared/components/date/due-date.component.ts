import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { isPastDue } from '@virtex/shared/types';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { AlarmClock, LucideAngularModule } from 'lucide-angular';
import { VX_CALENDAR_TODAY } from './calendar-today';

/**
 * When a document falls due, marked when it is late.
 *
 *     <vx-due-date [date]="invoice.dueDate" [owed]="isOwedInvoice(invoice)" />
 *
 * Four screens show it and only one marked it, by colour alone and never on an invoice paid in part
 * (audit 2026-12-27, FU-07). `owed` comes from the shared rule, never from the status by hand.
 */
@Component({
  selector: 'vx-due-date',
  standalone: true,
  imports: [TranslateModule, LucideAngularModule, ...FORMAT_PIPES],
  template: `
    <span>{{ date() | vxDate: 'date' }}</span>
    @if (late()) {
      <span class="vx-due-date__late" [title]="'shared.due_date.overdue' | translate">
        <lucide-icon [img]="LateIcon" size="14" aria-hidden="true" />
        <span class="sr-only">{{ 'shared.due_date.overdue' | translate }}</span>
      </span>
    }
  `,
  styleUrls: ['./due-date.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.vx-due-date--late]': 'late()' },
})
export class VxDueDateComponent {
  readonly date = input.required<string>();
  /** Whether anything is still owed on it: what is settled is never late. */
  readonly owed = input.required<boolean>();

  protected readonly LateIcon = AlarmClock;
  private readonly today = inject(VX_CALENDAR_TODAY);
  protected readonly late = computed(() => this.owed() && isPastDue(this.date(), this.today()));
}
