import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, inject, input, model, output, signal } from '@angular/core';
import { FormatService, LocaleStore, TranslateModule } from '@virtex/shared/ui-i18n';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, LucideAngularModule } from 'lucide-angular';
import {
  CalendarDay,
  CalendarMonth,
  addDays,
  addMonths,
  addMonthsToMonth,
  clampTo,
  endOfWeek,
  isWithin,
  monthFrom,
  monthOf,
  monthPartsOf,
  monthWeeks,
  ordered,
  startOfWeek,
  weekdayOrder,
  yearMonths,
} from './calendar';

/** Whether the calendar picks days or whole months. */
export type CalendarGranularity = 'day' | 'month';

let nextId = 0;

/** A Sunday, from which the seven weekday names are read in the reader's language. */
const A_SUNDAY = Date.UTC(2026, 8, 13);

/**
 * The grid of a range picker: one or two months of days, or a year of months, with the selection
 * and its preview drawn over it.
 *
 * ## Accessibility
 *
 * Built on the WAI-ARIA date picker dialog pattern: each month is a `role="grid"` labelled by its
 * title, the column headers carry the weekday's full name for a screen reader, and the cells use a
 * roving `tabindex` — one tab stop for the whole grid, the arrow keys inside it. A selected day is
 * `aria-selected`, today is `aria-current="date"`, a day outside the bounds is `aria-disabled` and
 * the start and the end of the range say which they are. The picker this replaces marked days with
 * `aria-pressed`, the semantics of a toggle button, which announced every day as a button «not
 * pressed».
 *
 * Keys: arrows move by a day (a week up and down), Home and End to the ends of the week, PageUp and
 * PageDown by a month (with Shift, a year), Enter or Space pick. In the month view the arrows move
 * by a month (a row of three up and down) and PageUp/PageDown by a year. A move past `min` or `max`
 * stops AT the bound rather than nowhere: a key that does nothing reads as a broken key.
 *
 * ## What it does not do
 *
 * It owns no value. It draws `start`/`end` and says which cell was picked; the field around it
 * decides what a pick means — first or second end, apply or wait — so the same grid can serve any
 * selection the product needs.
 */
@Component({
  selector: 'vx-range-calendar',
  standalone: true,
  imports: [TranslateModule, LucideAngularModule],
  templateUrl: './range-calendar.component.html',
  styleUrls: ['./range-calendar.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'vx-range-calendar',
    '[class.vx-range-calendar--months]': "granularity() === 'month'",
    '[class.vx-range-calendar--two]': 'visibleMonths().length > 1',
  },
})
export class VxRangeCalendarComponent {
  private readonly format = inject(FormatService);
  private readonly localeStore = inject(LocaleStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly PreviousYearIcon = ChevronsLeft;
  protected readonly PreviousMonthIcon = ChevronLeft;
  protected readonly NextMonthIcon = ChevronRight;
  protected readonly NextYearIcon = ChevronsRight;

  /** Days or whole months. In the month view every value is `YYYY-MM`. */
  readonly granularity = input<CalendarGranularity>('day');
  /** The selection to draw. Either end may be missing. */
  readonly start = input<string | null>(null);
  readonly end = input<string | null>(null);
  readonly min = input<string | null>(null);
  readonly max = input<string | null>(null);
  /** The company's today — see `VX_CALENDAR_TODAY`. */
  readonly today = input.required<CalendarDay>();
  /** 0 is Sunday. The weekday columns and Home/End follow it. */
  readonly firstDayOfWeek = input<number>(0);
  /** Months of days side by side. The month view always shows one year. */
  readonly months = input<number>(1);
  /** The first month shown; in the month view, any month of the year shown. */
  readonly anchor = model.required<CalendarMonth>();
  /** The cell that holds the keyboard: a day, or a month in the month view. */
  readonly active = model.required<string>();

  /** A cell was chosen, by click, Enter or Space. Never a cell outside the bounds. */
  readonly picked = output<string>();

  protected readonly uid = `vx-range-calendar-${nextId++}`;
  protected readonly startDescriptionId = `${this.uid}-start`;
  protected readonly endDescriptionId = `${this.uid}-end`;
  /** Where the pointer is, for the preview of the range a second click would make. */
  protected readonly hovered = signal<string | null>(null);

  private readonly isMonthView = computed(() => this.granularity() === 'month');
  private readonly lowestMonth = computed(() => this.asMonth(this.min()));
  private readonly highestMonth = computed(() => this.asMonth(this.max()));
  private readonly paneCount = computed(() => (this.isMonthView() ? 1 : Math.max(1, Math.min(3, Math.trunc(this.months()) || 1))));

  /** The months on screen, first to last. In the month view, the January of the year shown. */
  protected readonly visibleMonths = computed<CalendarMonth[]>(() => {
    const anchor = this.anchor();
    if (this.isMonthView()) return [monthFrom(monthPartsOf(anchor).year, 1)];
    return Array.from({ length: this.paneCount() }, (_, index) => addMonthsToMonth(anchor, index));
  });

  protected readonly weekdays = computed(() => {
    const locale = this.format.locale();
    const short = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' });
    const long = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
    return weekdayOrder(this.firstDayOfWeek()).map((weekday) => {
      const date = new Date(A_SUNDAY + weekday * 86_400_000);
      return { weekday, short: short.format(date).replace(/\.$/, ''), long: long.format(date) };
    });
  });

  private readonly monthTitleFormatter = computed(() => new Intl.DateTimeFormat(this.format.locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }));
  private readonly monthNameFormatter = computed(() => new Intl.DateTimeFormat(this.format.locale(), { month: 'short', timeZone: 'UTC' }));
  private readonly dayLabelFormatter = computed(
    () => new Intl.DateTimeFormat(this.format.locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
  );

  /** The day panes: a title and six weeks each. */
  protected readonly dayPanes = computed(() =>
    this.isMonthView()
      ? []
      : this.visibleMonths().map((month, index) => ({
          month,
          titleId: `${this.uid}-title-${index}`,
          title: this.monthTitle(month),
          weeks: monthWeeks(month, this.firstDayOfWeek()),
        })),
  );

  /** The month pane: the year and its twelve months in rows of three. */
  protected readonly monthPane = computed(() => {
    if (!this.isMonthView()) return null;
    const { year } = monthPartsOf(this.anchor());
    return {
      year,
      titleId: `${this.uid}-title-0`,
      rows: yearMonths(year).map((row) => row.map((month) => ({ month, name: this.monthName(month), label: this.monthTitle(month) }))),
    };
  });

  /** What a screen reader hears when the months on screen change. */
  protected readonly visibleSpan = computed(() => {
    if (this.isMonthView()) return String(monthPartsOf(this.anchor()).year);
    const months = this.visibleMonths();
    return months.length === 1 ? this.monthTitle(months[0]) : `${this.monthTitle(months[0])} – ${this.monthTitle(months[months.length - 1])}`;
  });

  /** The range a second pick would make, drawn while the pointer (or the keyboard) moves. */
  private readonly preview = computed<[string, string] | null>(() => {
    const start = this.start();
    if (!start || this.end()) return null;
    const target = this.hovered() ?? this.active();
    return target && this.allowed(target) ? ordered(start, target) : null;
  });

  protected readonly canGoBackYear = computed(() => this.anchorAfter(-12) !== this.anchor());
  protected readonly canGoBackMonth = computed(() => !this.isMonthView() && this.anchorAfter(-1) !== this.anchor());
  protected readonly canGoForwardMonth = computed(() => !this.isMonthView() && this.anchorAfter(1) !== this.anchor());
  protected readonly canGoForwardYear = computed(() => this.anchorAfter(12) !== this.anchor());

  protected readonly todayMonth = computed(() => monthOf(this.today()));

  // ── Cells ──────────────────────────────────────────────────────────────────

  protected allowed(value: string): boolean {
    return isWithin(value, this.min(), this.max());
  }

  protected cell(value: string): CellState {
    const start = this.start();
    const end = this.end();
    let span: [string, string] | null = null;
    if (start && end) span = ordered(start, end);
    else if (start) span = this.preview() ?? [start, start];
    else if (end) span = [end, end];
    const complete = !!start && !!end;
    const within = !!span && value >= span[0] && value <= span[1];
    return {
      start: !!span && value === span[0],
      end: !!span && value === span[1],
      inRange: within && complete,
      inPreview: within && !complete,
      selected: complete ? within : value === start || value === end,
      today: this.isMonthView() ? value === this.todayMonth() : value === this.today(),
      disabled: !this.allowed(value),
    };
  }

  protected dayNumber(day: CalendarDay): number {
    return Number(day.slice(8, 10));
  }

  protected dayLabel(day: CalendarDay): string {
    const [year, month, date] = day.split('-').map(Number);
    return this.dayLabelFormatter().format(new Date(Date.UTC(year, month - 1, date)));
  }

  protected describedBy(value: string): string | null {
    const ids = [value === this.start() ? this.startDescriptionId : null, value === this.end() ? this.endDescriptionId : null].filter(Boolean);
    return ids.length ? ids.join(' ') : null;
  }

  // ── Interaction ────────────────────────────────────────────────────────────

  protected choose(value: string): void {
    if (!this.allowed(value)) return;
    this.active.set(value);
    this.picked.emit(value);
  }

  /** The arrow keys and their kin. Delegated from the grid: the target is the focused cell. */
  protected onKeydown(event: KeyboardEvent): void {
    const current = this.active();
    const months = this.isMonthView();
    const rtl = this.localeStore.direction() === 'rtl';
    let next: string;
    switch (event.key) {
      case 'ArrowLeft':
        next = this.step(current, rtl ? 1 : -1);
        break;
      case 'ArrowRight':
        next = this.step(current, rtl ? -1 : 1);
        break;
      case 'ArrowUp':
        next = this.step(current, months ? -3 : -7);
        break;
      case 'ArrowDown':
        next = this.step(current, months ? 3 : 7);
        break;
      case 'Home':
        next = months ? this.rowEdge(current, 0) : startOfWeek(current, this.firstDayOfWeek());
        break;
      case 'End':
        next = months ? this.rowEdge(current, 2) : endOfWeek(current, this.firstDayOfWeek());
        break;
      case 'PageUp':
        next = months ? addMonthsToMonth(current, -12) : addMonths(current, event.shiftKey ? -12 : -1);
        break;
      case 'PageDown':
        next = months ? addMonthsToMonth(current, 12) : addMonths(current, event.shiftKey ? 12 : 1);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        this.choose(current);
        return;
      default:
        return;
    }
    event.preventDefault();
    this.moveTo(next);
  }

  /** The previous or next month — or year — of cells, never past the bounds. */
  protected navigate(months: number): void {
    const target = this.anchorAfter(months);
    if (target === this.anchor()) return;
    this.anchor.set(target);
    // The keyboard's cell travels with the view, so the grid always has its one tab stop on screen.
    const moved = this.isMonthView() ? addMonthsToMonth(this.active(), months) : addMonths(this.active(), months);
    this.active.set(this.inView(clampTo(moved, this.min(), this.max())));
  }

  /** Put the keyboard on a cell and bring it into view. */
  moveTo(value: string): void {
    const target = clampTo(value, this.min(), this.max());
    this.active.set(target);
    this.reveal(target);
    this.focusActive();
  }

  /** Focus the cell that holds the keyboard, once the grid has drawn it. */
  focusActive(): void {
    afterNextRender(
      () => {
        const cell = this.host.nativeElement.querySelector<HTMLElement>('[data-cell][tabindex="0"]');
        cell?.focus();
      },
      { injector: this.injector },
    );
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private step(value: string, amount: number): string {
    return this.isMonthView() ? addMonthsToMonth(value, amount) : addDays(value, amount);
  }

  /** The first (0) or last (2) month of the row of three a month sits in. */
  private rowEdge(month: CalendarMonth, column: 0 | 2): CalendarMonth {
    const { year, month: number } = monthPartsOf(month);
    return monthFrom(year, Math.floor((number - 1) / 3) * 3 + 1 + column);
  }

  /** Scroll the view so a cell is on screen. */
  private reveal(value: string): void {
    const month = this.isMonthView() ? value : monthOf(value);
    const months = this.visibleMonths();
    if (this.isMonthView()) {
      if (monthPartsOf(month).year !== monthPartsOf(this.anchor()).year) this.anchor.set(monthFrom(monthPartsOf(month).year, 1));
      return;
    }
    if (month < months[0]) this.anchor.set(month);
    else if (month > months[months.length - 1]) this.anchor.set(addMonthsToMonth(month, -(months.length - 1)));
  }

  /** A cell moved into the months on screen. */
  private inView(value: string): string {
    if (this.isMonthView()) {
      const { year } = monthPartsOf(this.anchor());
      return clampTo(value, monthFrom(year, 1), monthFrom(year, 12));
    }
    const months = this.visibleMonths();
    const first = `${months[0]}-01`;
    const last = addDays(`${addMonthsToMonth(months[months.length - 1], 1)}-01`, -1);
    return clampTo(clampTo(value, first, last), this.min(), this.max());
  }

  /**
   * Where the view lands `months` away, held inside the bounds: a jump of a year that would leave
   * every visible day out of reach lands on the nearest month that has one. The picker this
   * replaces left «» enabled there and did nothing.
   */
  private anchorAfter(months: number): CalendarMonth {
    const anchor = this.isMonthView() ? monthFrom(monthPartsOf(this.anchor()).year, 1) : this.anchor();
    const target = addMonthsToMonth(anchor, months);
    if (this.isMonthView()) {
      const lowest = this.lowestMonth();
      const highest = this.highestMonth();
      return clampTo(target, lowest ? monthFrom(monthPartsOf(lowest).year, 1) : null, highest ? monthFrom(monthPartsOf(highest).year, 1) : null);
    }
    const lowest = this.lowestMonth();
    const lastMonth = this.highestMonth();
    let highest = lastMonth ? addMonthsToMonth(lastMonth, -(this.paneCount() - 1)) : null;
    if (lowest && highest && highest < lowest) highest = lowest;
    return clampTo(target, lowest, highest);
  }

  private asMonth(value: string | null): CalendarMonth | null {
    if (!value) return null;
    return this.isMonthView() ? value.slice(0, 7) : monthOf(value);
  }

  private monthTitle(month: CalendarMonth): string {
    const { year, month: number } = monthPartsOf(month);
    return capitalise(this.monthTitleFormatter().format(new Date(Date.UTC(year, number - 1, 1))), this.format.locale());
  }

  private monthName(month: CalendarMonth): string {
    const { year, month: number } = monthPartsOf(month);
    return capitalise(this.monthNameFormatter().format(new Date(Date.UTC(year, number - 1, 1))).replace(/\.$/, ''), this.format.locale());
  }
}

export interface CellState {
  /** The first day of the range, or of its preview. */
  start: boolean;
  end: boolean;
  /** Inside a complete range. */
  inRange: boolean;
  /** Inside the range a second pick would make. */
  inPreview: boolean;
  /** What `aria-selected` says. */
  selected: boolean;
  today: boolean;
  disabled: boolean;
}

/** «septiembre de 2026» as a title: «Septiembre de 2026». */
function capitalise(text: string, locale: string): string {
  return text ? text.charAt(0).toLocaleUpperCase(locale) + text.slice(1) : text;
}
