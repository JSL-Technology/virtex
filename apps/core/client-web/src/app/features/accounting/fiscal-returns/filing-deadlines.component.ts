import { ChangeDetectionStrategy, Component, OnInit, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { FORMAT_PIPES, FormatService, TranslateModule } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/services/auth';
import { NotificationService } from '../../../core/services/notification';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { VX_DATE } from '../../../shared/components/date';
import { addDays, daysBetween } from '../../../shared/components/date/calendar';
import { VX_CALENDAR_TODAY } from '../../../shared/components/date/calendar-today';
import { CompanyDeadline, DeadlineStatus, FilingCalendar, FilingCalendarService, FilingObligation } from '../data/filing-calendar.service';

/** What is shown around today: long enough to see the last month's returns and the next quarter's. */
const DAYS_BACK = 45;
const DAYS_AHEAD = 100;

/** The moments a company may be reminded at; one it already chose and is not here is kept too. */
const OFFERED_REMINDERS: readonly number[] = [15, 7, 3, 1, 0];

const STATUS_TONE: Record<DeadlineStatus, VxTone> = { PENDING: 'info', OVERDUE: 'danger', FILED: 'ok', DISPENSED: 'neutral' };

const PERIOD_KEYS: Record<string, string> = {
  B: 'filing_deadlines.period.bimester',
  Q: 'filing_deadlines.period.quarter',
  C: 'filing_deadlines.period.four_months',
  S: 'filing_deadlines.period.semester',
};

/** What a translated sentence needs: its key and its values. */
interface Phrase {
  readonly key: string;
  readonly params: Record<string, unknown>;
}

type Answer = 'auto' | 'yes' | 'no';

/**
 * What the company has to file and when, in every market whose deadlines the platform keeps — also
 * where the product prepares no file for it. The dates are not the company's to type: what it says
 * is which returns it files, which it filed already and when it wants to be reminded.
 */
@Component({
  selector: 'app-filing-deadlines',
  standalone: true,
  imports: [FormsModule, TranslateModule, ...VX_DATE, ...VX_FORM_A11Y, ...FORMAT_PIPES, VxBadgeComponent],
  templateUrl: './filing-deadlines.component.html',
  styleUrls: ['../../../shared/styles/document-list.scss', './filing-deadlines.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FilingDeadlinesComponent implements OnInit {
  private readonly calendars = inject(FilingCalendarService);
  private readonly notifications = inject(NotificationService);
  private readonly auth = inject(AuthService);
  private readonly format = inject(FormatService);
  private readonly companyToday = inject(VX_CALENDAR_TODAY);

  /** A return was marked or a choice changed: whoever shows the same deadlines reads them again. */
  readonly changed = output<void>();

  readonly calendar = signal<FilingCalendar | null>(null);
  readonly failed = signal(false);
  readonly showSettled = signal(false);
  readonly saving = signal(false);
  /** The deadline being marked as filed, with what is being typed about it. */
  readonly marking = signal<{ key: string; filedOn: string; reference: string } | null>(null);

  readonly canDecide = computed(() => this.auth.hasPermissions(['accounting:close_period']));

  readonly deadlines = computed(() => {
    const all = this.calendar()?.deadlines ?? [];
    return this.showSettled() ? all : all.filter(({ status }) => status === 'PENDING' || status === 'OVERDUE');
  });
  readonly settledCount = computed(() => (this.calendar()?.deadlines ?? []).filter(({ status }) => status === 'FILED' || status === 'DISPENSED').length);
  readonly anyProvisional = computed(() => this.deadlines().some(({ provisional }) => provisional));

  /** What only the company can answer, and has not: asked before anything else is shown as complete. */
  readonly unanswered = computed(() => (this.calendar()?.obligations ?? []).filter(({ applies }) => applies === null));

  readonly reminderOptions = computed(() => {
    const chosen = this.calendar()?.reminderDays ?? [];
    return [...new Set([...OFFERED_REMINDERS, ...chosen])].sort((a, b) => b - a).map((days) => ({ days, chosen: chosen.includes(days) }));
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    const today = this.companyToday();
    this.calendars.between(addDays(today, -DAYS_BACK), addDays(today, DAYS_AHEAD)).subscribe({
      next: (calendar) => {
        this.calendar.set(calendar);
        this.failed.set(false);
      },
      error: () => this.failed.set(true),
    });
  }

  keyOf({ obligation, period }: CompanyDeadline): string {
    return `${obligation}|${period}`;
  }

  tone(status: DeadlineStatus): VxTone {
    return STATUS_TONE[status];
  }

  /** «dic 2026», «Trimestre 4 de 2026» or «Año 2026». */
  period(period: string): Phrase {
    const [year, part] = period.split('-');
    if (!part) return { key: 'filing_deadlines.period.year', params: { year } };
    const key = PERIOD_KEYS[part[0]];
    return key ? { key, params: { year, number: part.slice(1) } } : { key: 'filing_deadlines.period.month', params: { month: this.format.date(`${period}-01`, 'monthYear', { dateOnly: true }) } };
  }

  /** How far the deadline is from the company's own today. */
  distance({ dueOn }: CompanyDeadline): Phrase {
    const days = daysBetween(this.calendar()?.today ?? dueOn, dueOn);
    if (days === 0) return { key: 'filing_deadlines.when.today', params: {} };
    if (days === 1) return { key: 'filing_deadlines.when.tomorrow', params: {} };
    if (days === -1) return { key: 'filing_deadlines.when.yesterday', params: {} };
    return { key: days > 0 ? 'filing_deadlines.when.in_days' : 'filing_deadlines.when.days_ago', params: { count: Math.abs(days) } };
  }

  // ── Saying a return was filed ──────────────────────────────────────────────

  startMarking(deadline: CompanyDeadline): void {
    this.marking.set({ key: this.keyOf(deadline), filedOn: this.calendar()?.today ?? '', reference: '' });
  }

  update(change: Partial<{ filedOn: string; reference: string }>): void {
    this.marking.update((marking) => marking && { ...marking, ...change });
  }

  confirmMarking(deadline: CompanyDeadline): void {
    const marking = this.marking();
    if (!marking?.filedOn) return;
    this.run(this.calendars.markFiled(deadline, marking.filedOn, marking.reference.trim() || null), 'filing_deadlines.marked', 'filing_deadlines.mark_failed', () => this.marking.set(null));
  }

  unmark(deadline: CompanyDeadline): void {
    this.run(this.calendars.unmark(deadline), 'filing_deadlines.unmarked', 'filing_deadlines.unmark_failed');
  }

  // ── What the company files, and when it is reminded ────────────────────────

  answerOf({ applies, answered }: FilingObligation): Answer {
    if (!answered) return 'auto';
    return applies ? 'yes' : 'no';
  }

  /** The words of «whatever my country says», with what that is for this company. */
  automaticKey({ audience, applies, answered }: FilingObligation): string {
    if (audience === 'CHOICE') return 'filing_deadlines.answer.unanswered';
    if (answered) return 'filing_deadlines.answer.auto';
    return applies ? 'filing_deadlines.answer.auto_yes' : 'filing_deadlines.answer.auto_no';
  }

  answer(obligation: FilingObligation, answer: Answer): void {
    this.run(this.calendars.decide(obligation.code, answer === 'auto' ? null : answer === 'yes'), 'filing_deadlines.saved', 'filing_deadlines.save_failed');
  }

  toggleReminder(days: number, chosen: boolean): void {
    const current = this.calendar()?.reminderDays ?? [];
    this.run(this.calendars.remindOn(chosen ? [...current, days] : current.filter((day) => day !== days)), 'filing_deadlines.saved', 'filing_deadlines.save_failed');
  }

  reminderPhrase(days: number): Phrase {
    if (days === 0) return { key: 'filing_deadlines.reminder.same_day', params: {} };
    if (days === 1) return { key: 'filing_deadlines.reminder.day_before', params: {} };
    return { key: 'filing_deadlines.reminder.days_before', params: { count: days } };
  }

  private run(call: Observable<void>, successKey: string, failureKey: string, done?: () => void): void {
    this.saving.set(true);
    call.subscribe({
      next: () => {
        this.saving.set(false);
        done?.();
        this.notifications.showSuccess(successKey);
        this.load();
        this.changed.emit();
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.notifications.showHttpError(error, failureKey);
        // What the control shows goes back to what is saved.
        this.load();
      },
    });
  }
}
