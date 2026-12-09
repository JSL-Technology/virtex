import { CdkTrapFocus } from '@angular/cdk/a11y';
import { hasModifierKey } from '@angular/cdk/keycodes';
import { BreakpointObserver } from '@angular/cdk/layout';
import { ConnectedPosition, Overlay, OverlayConfig, OverlayRef } from '@angular/cdk/overlay';
import { TemplatePortal } from '@angular/cdk/portal';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  DoCheck,
  ElementRef,
  Injector,
  OnDestroy,
  TemplateRef,
  ViewContainerRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { AbstractControl, ControlContainer, ControlValueAccessor, NgControl, Validators } from '@angular/forms';
import { TranslateService } from '@ngx-translate/core';
import { FormatService, LocaleStore, TranslateModule, VxPluralKeyPipe } from '@virtex/shared/ui-i18n';
import { CalendarRange, LucideAngularModule, X } from 'lucide-angular';
import { filter, map, merge } from 'rxjs';
import {
  CalendarDay,
  CalendarMonth,
  TypedOrder,
  addMonthsToMonth,
  clampTo,
  daysBetween,
  expandCompactDate,
  firstDayOfMonth,
  isCalendarMonth,
  monthOf,
  monthPartsOf,
  monthFrom,
  monthsBetween,
  ordered,
  readTypedMonth,
  splitTypedRange,
  writeTypedMonth,
} from './calendar';
import { VX_CALENDAR_TODAY } from './calendar-today';
import { toCalendarDate } from './date-field.component';
import {
  DateRangePreset,
  FILTER_PRESETS,
  ACCOUNTING_PRESETS,
  isWholeMonths,
  matchingPreset,
  presetSelection,
} from './date-range-presets';
import { DateRangeValue } from './date-range-value';
import { CalendarGranularity, VxRangeCalendarComponent } from './range-calendar.component';

type End = 'from' | 'to';
interface Message {
  key: string;
  params?: Record<string, unknown>;
}

let nextId = 0;

/**
 * A period: two dates — or two months — typed in the format the reader reads, or picked on a
 * calendar with the quick periods an ERP is asked for every day.
 *
 * ## What it replaces
 *
 * Two loose `<input type="date">` per page — fifteen pages, none of which bounded one end with the
 * other — then a pair of `vx-date-field`, and a stand-alone picker brought from outside the product.
 * That picker was the model for this one and also the list of what to fix: Spanish words and a
 * Dominican short format hard-coded rather than the reader's language and the format chosen in
 * Settings; the BROWSER's today rather than the company's; weekday headers fixed at «Lu … Do»
 * whatever day the week started on; one instance per page (global ids, `window.DateRangePicker`,
 * events on `document`); a panel positioned by hand and cut by any container that scrolls; a dark
 * palette that ignored the theme; «» buttons enabled where they did nothing; a modal focus trap
 * announced as non-modal; days announced as toggle buttons; and no way to type a date at all.
 *
 * ## The field
 *
 * The calendar button first, the two dates on either side of a dash that stays in the middle of the
 * field — each date drawn up to it, each half of the field its date's to click — and, last, a button
 * that clears both, in a space kept for it so the dash does not move when it comes and goes. The
 * two dates read as one field: → at the end of the first goes on to the second, ← at the beginning
 * of the second (⌫, when it is empty) back to the first; and a whole period pasted into either —
 * «01/09/2026 – 30/09/2026», copied from a report or another of these fields — fills both at once.
 *
 * ## How it reads and writes dates
 *
 * The two inputs show and read dates through `FormatService` — the order and separator in force,
 * the person's over the company's — and repaint the moment either is changed in Settings without
 * touching the value. A date is always `YYYY-MM-DD` (a month `YYYY-MM`) in and out, never a `Date`:
 * see `calendar.ts` for why. A typed date is committed on blur or Enter, not on each keystroke, so a
 * report does not reload for «01/09/20» on its way to «01/09/2026». Digits alone are read in the
 * order in force («01092026»), because a phone's numeric keypad has no «/».
 *
 * ## Binding it
 *
 * - `[(from)]` / `[(to)]` — two signals or properties. `(rangeChange)` fires ONCE per change with
 *   both ends; listen to it rather than to `fromChange` and `toChange` when the change triggers
 *   work, or a range applied from the calendar triggers it twice, the first time with half of it.
 * - `fromControlName` / `toControlName` — two controls of the enclosing `[formGroup]`, which keep
 *   their own validators; `Validators.required` on either makes that end required here too.
 * - `formControlName` / `[(ngModel)]` — one control holding `{ from, to }`.
 *
 * ## The panel
 *
 * A dialog in the CDK overlay, so no container clips it: quick periods (`presets`, cut to `min` and
 * `max`), two months side by side where they fit (one below `lg`), a preview of the range while
 * the second end is chosen, and Cancel / Today / Apply. Focus moves in on opening, stays in, and
 * returns to the calendar button on closing; Escape cancels. Nothing reaches the value until Apply.
 *
 * Beside the field it opens under it and follows it when the page scrolls; a click outside
 * cancels. On a phone it is a sheet at the foot of the screen, over a scrim that cancels when
 * touched, with the page behind held still. Turning the phone or resizing the window while it is
 * open moves it from one to the other without losing what was picked.
 */
@Component({
  selector: 'vx-date-range',
  standalone: true,
  imports: [CdkTrapFocus, LucideAngularModule, TranslateModule, VxPluralKeyPipe, VxRangeCalendarComponent],
  templateUrl: './date-range.component.html',
  styleUrls: ['./date-range.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'vx-date-range',
    '[class.vx-date-range--disabled]': 'isDisabled()',
    '[class.vx-date-range--open]': 'panelOpen()',
  },
})
export class VxDateRangeComponent implements ControlValueAccessor, DoCheck, OnDestroy {
  private readonly format = inject(FormatService);
  private readonly localeStore = inject(LocaleStore);
  private readonly translate = inject(TranslateService);
  private readonly overlay = inject(Overlay);
  private readonly viewContainerRef = inject(ViewContainerRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly todayOf = inject(VX_CALENDAR_TODAY);
  private readonly container = inject(ControlContainer, { optional: true });
  /**
   * Self-injected and wired by hand, as in `vx-date-field` and `vx-select`: declaring
   * `NG_VALUE_ACCESSOR` makes the control and its accessor mutually dependent and Angular refuses
   * the cycle. It also lets the field read its own validity.
   */
  private readonly ngControl = inject(NgControl, { optional: true, self: true });

  protected readonly CalendarIcon = CalendarRange;
  protected readonly ClearIcon = X;

  // ── Contract ───────────────────────────────────────────────────────────────

  /** The start: `YYYY-MM-DD`, or `YYYY-MM` in the month granularity. An empty string reads as none. */
  readonly from = model<string | null>(null);
  readonly to = model<string | null>(null);
  /** Both ends, once per change the reader makes. */
  readonly rangeChange = output<DateRangeValue>();

  /** Whole days, or whole months (`YYYY-MM`) — a variance analysis, a depreciation schedule. */
  readonly granularity = input<CalendarGranularity>('day');
  /**
   * The field's visible label: it names the pair (`role="group"`), and each input is named by its
   * own `fromLabelKey` / `toLabelKey`. `null` when the page labels the field itself.
   */
  readonly labelKey = input<string | null>('shared.date_range.label');
  /** What each of the two inputs is called for a screen reader. */
  readonly fromLabelKey = input('common.from');
  readonly toLabelKey = input('common.to');
  readonly min = input<string | null>(null);
  readonly max = input<string | null>(null);
  /** The quick periods offered, in order. Default: the usual filter periods (whole months in the month granularity); `[]` offers none. */
  readonly presets = input<readonly DateRangePreset[] | null>(null);
  /** Both ends are required. A bound control's `Validators.required` makes its own end required. */
  readonly required = input(false);
  readonly clearable = input(true);
  readonly disabled = input(false);
  readonly readonly = input(false);
  /** Override for the day calendars start on; by default the person's, then the company's. */
  readonly firstDayOfWeek = input<number | null>(null);
  /**
   * The ids of the two inputs. By default, in a form, the names of the two controls — what a form's
   * list of problems looks for to name and focus the field — and otherwise ids of their own.
   */
  readonly inputId = input<string | null>(null);
  readonly toInputId = input<string | null>(null);
  readonly ariaDescribedBy = input<string | null>(null);
  /** Two controls of the enclosing `[formGroup]`, by name. */
  readonly fromControlName = input<string | null>(null);
  readonly toControlName = input<string | null>(null);

  // ── Identity ───────────────────────────────────────────────────────────────

  private readonly uid = `vx-date-range-${nextId++}`;
  protected readonly labelId = `${this.uid}-label`;
  protected readonly messageId = `${this.uid}-message`;
  protected readonly panelId = `${this.uid}-panel`;
  protected readonly panelTitleId = `${this.uid}-panel-title`;
  protected readonly summaryId = `${this.uid}-summary`;
  protected readonly fromId = computed(() => this.inputId() || this.controlId(this.fromControlName()) || `${this.uid}-from`);
  protected readonly toId = computed(() => this.toInputId() || this.controlId(this.toControlName()) || `${this.uid}-to`);

  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  private readonly trigger = viewChild<ElementRef<HTMLButtonElement>>('trigger');
  private readonly fromInput = viewChild<ElementRef<HTMLInputElement>>('fromInput');
  private readonly toInput = viewChild<ElementRef<HTMLInputElement>>('toInput');
  private readonly dash = viewChild<ElementRef<HTMLElement>>('dash');
  private readonly panelTemplate = viewChild.required<TemplateRef<unknown>>('panel');
  private readonly calendar = viewChild(VxRangeCalendarComponent);

  // ── State ──────────────────────────────────────────────────────────────────

  protected readonly isMonth = computed(() => this.granularity() === 'month');
  /** The committed value, normalised: `''` and anything unreadable are `null`. */
  protected readonly fromValue = computed(() => this.normalise(this.from()));
  protected readonly toValue = computed(() => this.normalise(this.to()));

  protected readonly fromText = signal('');
  protected readonly toText = signal('');
  private readonly fromUnreadable = signal(false);
  private readonly toUnreadable = signal(false);
  /** The end being typed: its text is the reader's until they leave it. */
  private readonly editing = signal<End | null>(null);
  /** The value this field last showed, to tell a change from outside from its own. */
  private readonly shown: { from: string | null | undefined; to: string | null | undefined } = { from: undefined, to: undefined };

  protected readonly panelOpen = signal(false);
  protected readonly draftFrom = signal<string | null>(null);
  protected readonly draftTo = signal<string | null>(null);
  protected readonly anchor = signal<CalendarMonth>(monthOf(this.todayOf()));
  protected readonly activeCell = signal<string>(this.todayOf());
  protected readonly today = signal<CalendarDay>(this.todayOf());
  protected readonly hint = signal<Message | null>(null);
  private overlayRef: OverlayRef | null = null;
  /** Whether `overlayRef` was built as a sheet: the presentation follows the screen while open. */
  private overlayIsSheet = false;

  private readonly cvaDisabled = signal(false);
  private readonly controlRevision = signal(0);
  /** The bound controls' state as last read — see `ngDoCheck`. */
  private controlState = '';
  /** The reader has been through the field: left an input, or closed the panel. */
  private readonly touched = signal(false);
  private onChange: (value: DateRangeValue) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  private readonly roomForTwoMonths = matchesMedia(TWO_MONTHS_MEDIA);
  /** A phone: the panel is a sheet at the foot of the screen rather than a popover beside the field. */
  protected readonly sheet = matchesMedia(SHEET_MEDIA);
  /** Two months side by side where there is room for them; one on a tablet or a phone. */
  protected readonly calendarMonths = computed(() => (this.isMonth() || !this.roomForTwoMonths() ? 1 : 2));
  protected readonly weekStart = computed(() => this.firstDayOfWeek() ?? this.localeStore.firstDayOfWeek());

  private readonly order = computed(() => this.format.datePattern().order as TypedOrder);
  /** Bumps when a catalogue arrives or the language changes, for what is read with `instant`. */
  private readonly translations = toSignal(
    merge(this.translate.onLangChange, this.translate.onTranslationChange, this.translate.onFallbackLangChange),
    { initialValue: null },
  );
  protected readonly placeholder = computed(() => {
    const { separator } = this.format.datePattern();
    this.localeStore.language();
    this.translations();
    const letters = {
      day: this.translate.instant('shared.date_field.day_letter'),
      month: this.translate.instant('shared.date_field.month_letter'),
      year: this.translate.instant('shared.date_field.year_letter'),
    };
    if (!this.isMonth()) return this.format.datePlaceholder(letters);
    const month = letters.month.repeat(2);
    const year = letters.year.repeat(4);
    return this.order() === 'YMD' ? `${year}${separator}${month}` : `${month}${separator}${year}`;
  });

  // ── Bound controls ─────────────────────────────────────────────────────────

  /** Bumped when the enclosing form now holds other controls under those names — see `ngDoCheck`. */
  private readonly pairRevision = signal(0);

  private readonly pair = computed(() => {
    this.pairRevision();
    const fromName = this.fromControlName();
    const toName = this.toControlName();
    if (!fromName && !toName) return null;
    const group = this.container?.control;
    if (!group) throw new Error('vx-date-range: fromControlName/toControlName need an enclosing [formGroup].');
    const fromControl = fromName ? group.get(fromName) : null;
    const toControl = toName ? group.get(toName) : null;
    if ((fromName && !fromControl) || (toName && !toControl)) {
      throw new Error(`vx-date-range: no control named «${!fromControl ? fromName : toName}» in the enclosing form group.`);
    }
    return { from: fromControl, to: toControl };
  });

  /**
   * A control's path from the root of its form — `advanced.effectiveTo` inside `formGroupName="advanced"` —
   * which is how `draftProblems` names it, and so what the draft shell looks for to focus it.
   */
  private controlId(name: string | null): string | null {
    if (!name) return null;
    this.pairRevision();
    return [...(this.container?.path ?? []), name].join('.');
  }

  private control(end: End): AbstractControl | null {
    this.controlRevision();
    const pair = this.pair();
    return (end === 'from' ? pair?.from : pair?.to) ?? null;
  }

  private readonly pairDisabled = computed(() => {
    const controls = [this.control('from'), this.control('to')].filter((control): control is AbstractControl => !!control);
    return controls.length > 0 && controls.every((control) => control.disabled);
  });

  protected readonly isDisabled = computed(() => this.disabled() || this.cvaDisabled() || this.pairDisabled());
  protected readonly fromRequired = computed(() => this.required() || !!this.control('from')?.hasValidator(Validators.required));
  protected readonly toRequired = computed(() => this.required() || !!this.control('to')?.hasValidator(Validators.required));

  /**
   * A required end left empty once the reader has been through the field — or once the form was
   * submitted, which touches its controls. Said in words and not only in red: a report that needs
   * both ends keeps the last period it had, and without a word that reads as an input ignored.
   */
  private readonly missing = computed(() => {
    const empty = (end: End) => !(end === 'from' ? this.fromValue() : this.toValue()) && !this.textOf(end)().trim();
    const touched = (end: End) => this.touched() || !!this.control(end)?.touched;
    return {
      from: this.fromRequired() && empty('from') && touched('from'),
      to: this.toRequired() && empty('to') && touched('to'),
    };
  });

  private readonly cvaInvalid = computed(() => {
    this.controlRevision();
    const control = this.ngControl?.control;
    return !!control && control.invalid && control.touched;
  });

  // ── Validity, as the reader is told it ────────────────────────────────────

  /** A complete range whose start comes after its end: no period lies between the two. */
  readonly inverted = computed(() => {
    const from = this.fromValue();
    const to = this.toValue();
    return !!from && !!to && from > to;
  });

  private readonly outOfBounds = computed(() => {
    const min = this.min();
    const max = this.max();
    const below = (value: string | null) => !!value && !!min && value < this.boundOf(min);
    const above = (value: string | null) => !!value && !!max && value > this.boundOf(max);
    return {
      from: below(this.fromValue()) || above(this.fromValue()),
      to: below(this.toValue()) || above(this.toValue()),
      below: below(this.fromValue()) || below(this.toValue()),
      above: above(this.fromValue()) || above(this.toValue()),
    };
  });

  /** What is wrong with the range, in words — one thing at a time, the most specific first. */
  protected readonly message = computed<Message | null>(() => {
    const month = this.isMonth();
    const pattern = this.placeholder();
    if (this.fromUnreadable()) {
      return { key: month ? 'shared.date_range.unreadable_from_month' : 'shared.date_range.unreadable_from_day', params: { pattern } };
    }
    if (this.toUnreadable()) {
      return { key: month ? 'shared.date_range.unreadable_to_month' : 'shared.date_range.unreadable_to_day', params: { pattern } };
    }
    const missing = this.missing();
    if (missing.from) return { key: month ? 'shared.date_range.missing_from_month' : 'shared.date_range.missing_from_day' };
    if (missing.to) return { key: month ? 'shared.date_range.missing_to_month' : 'shared.date_range.missing_to_day' };
    const bounds = this.outOfBounds();
    const min = this.min();
    const max = this.max();
    if (bounds.below && min) {
      return { key: month ? 'shared.date_range.before_min_month' : 'shared.date_range.before_min_day', params: { date: this.spoken(this.boundOf(min)) } };
    }
    if (bounds.above && max) {
      return { key: month ? 'shared.date_range.after_max_month' : 'shared.date_range.after_max_day', params: { date: this.spoken(this.boundOf(max)) } };
    }
    if (this.inverted()) return { key: month ? 'shared.date_range.inverted_month' : 'common.date_range_inverted' };
    return null;
  });

  protected readonly fromInvalid = computed(
    () =>
      this.fromUnreadable() ||
      this.missing().from ||
      this.outOfBounds().from ||
      this.inverted() ||
      this.cvaInvalid() ||
      this.controlInvalid('from'),
  );
  protected readonly toInvalid = computed(
    () =>
      this.toUnreadable() || this.missing().to || this.outOfBounds().to || this.inverted() || this.cvaInvalid() || this.controlInvalid('to'),
  );

  protected readonly describedBy = computed(
    () => [this.ariaDescribedBy(), this.message() ? this.messageId : null].filter(Boolean).join(' ') || null,
  );

  protected readonly hasValue = computed(() => !!(this.fromValue() || this.toValue() || this.fromText() || this.toText()));
  /** The «x» at the end of the field: there is something to clear, and the reader may. */
  protected readonly canClear = computed(() => this.clearable() && this.hasValue() && !this.isDisabled() && !this.readonly());

  // ── Panel ──────────────────────────────────────────────────────────────────

  /** The bounds as the calendar compares them: days, or months in the month granularity. */
  protected readonly calendarMin = computed(() => {
    const min = this.min();
    return min ? this.boundOf(min) : null;
  });
  protected readonly calendarMax = computed(() => {
    const max = this.max();
    return max ? this.boundOf(max) : null;
  });

  private readonly presetIds = computed<readonly DateRangePreset[]>(() => {
    const chosen = this.presets() ?? (this.isMonth() ? ACCOUNTING_PRESETS : FILTER_PRESETS);
    return this.isMonth() ? chosen.filter(isWholeMonths) : chosen;
  });

  private presetOptions() {
    return {
      today: this.today(),
      firstDayOfWeek: this.weekStart(),
      granularity: this.granularity(),
      min: this.calendarMin(),
      max: this.calendarMax(),
    };
  }

  protected readonly presetList = computed(() =>
    this.presetIds().map((id) => ({ id, available: presetSelection(id, this.presetOptions()) !== null })),
  );

  /** The quick period the draft is, if it is one: marked as pressed. */
  protected readonly activePreset = computed(() =>
    matchingPreset({ start: this.draftFrom(), end: this.draftTo() }, this.presetIds(), this.presetOptions()),
  );

  /**
   * Whether Apply has something it can apply: a range with what is required, in order, in bounds.
   * An empty draft has nothing — the panel only ever adds to one — and clearing is the field's ×.
   */
  protected readonly canApply = computed(() => {
    const from = this.draftFrom();
    const to = this.draftTo();
    if (!from && !to) return false;
    if (!from && this.fromRequired()) return false;
    if (!to && this.toRequired()) return false;
    if (from && to && from > to) return false;
    const min = this.calendarMin();
    const max = this.calendarMax();
    return [from, to].every((value) => !value || ((!min || value >= min) && (!max || value <= max)));
  });

  /** The draft as the footer shows it: «01/09/2026 – 30/09/2026», and how long it is. */
  protected readonly summary = computed(() => {
    const from = this.draftFrom();
    const to = this.draftTo();
    const count = from && to ? (this.isMonth() ? monthsBetween(from, to) : daysBetween(from, to)) + 1 : null;
    return {
      from: from ? this.written(from) : null,
      to: to ? this.written(to) : null,
      count,
      countKey: this.isMonth() ? 'shared.date_range.month_count' : 'shared.date_range.day_count',
    };
  });

  constructor() {
    if (this.ngControl) this.ngControl.valueAccessor = this;

    //  Lo que se muestra sigue al valor y al formato en vigor. Un cambio que viene de fuera (la
    //  página reinicia el filtro, el control se rellena) borra lo que estuviera a medio teclear;
    //  uno propio no, para no mover el cursor de quien escribe.
    effect(() => {
      const from = this.fromValue();
      const to = this.toValue();
      this.format.datePattern();
      this.granularity();
      untracked(() => {
        this.refresh('from', from);
        this.refresh('to', to);
      });
    });

    //  Los dos controles, cuando los hay, mandan: su valor entra aquí y su estado (deshabilitado,
    //  tocado, válido) se vuelve a leer con cada evento.
    effect((onCleanup) => {
      const pair = this.pair();
      if (!pair) return;
      const sync = () =>
        untracked(() => {
          this.receive(this.normalise(pair.from?.value), this.normalise(pair.to?.value), !!pair.from, !!pair.to);
          this.controlRevision.update((value) => value + 1);
        });
      sync();
      const subscriptions = [pair.from, pair.to]
        .filter((control): control is AbstractControl => !!control)
        .map((control) => control.events.subscribe(sync));
      onCleanup(() => subscriptions.forEach((subscription) => subscription.unsubscribe()));
    });

    effect((onCleanup) => {
      this.controlRevision();
      const control = this.ngControl?.control;
      if (!control) return;
      const subscription = control.events.subscribe(() => this.controlRevision.update((value) => value + 1));
      onCleanup(() => subscription.unsubscribe());
    });

    //  Si el campo se deshabilita con el panel abierto, el panel se cierra sin aplicar.
    effect(() => {
      if ((this.isDisabled() || this.readonly()) && untracked(this.panelOpen)) untracked(() => this.close(false));
    });

    //  Girar el teléfono o estrechar la ventana con el panel abierto lo pasa de ventana emergente a
    //  hoja, o al revés, sin perder lo elegido: el borrador vive en el componente, no en el overlay,
    //  así que basta con volver a montarlo con la presentación que toca.
    effect(() => {
      const sheet = this.sheet();
      untracked(() => {
        if (!this.overlayRef || this.overlayIsSheet === sheet) return;
        const previous = this.overlayRef;
        this.overlayRef = null;
        previous.dispose();
        this.attachOverlay();
      });
    });
  }

  /**
   * A control can change without an event: `setValidators` emits none, and a form that turns an
   * end required on and off — a bank statement read from a file states its own period — revalidates
   * with `emitEvent: false`. Without this, the asterisk, `aria-required` and the red stayed as they
   * were. Read on each check of the page; only a change costs a recomputation.
   */
  ngDoCheck(): void {
    //  A page that builds its form again — a record loaded after the first render — puts other
    //  controls under the same names, and the field must follow them, as `formControlName` does.
    const group = this.container?.control;
    const fromName = untracked(this.fromControlName);
    const toName = untracked(this.toControlName);
    let pair = group && (fromName || toName) ? untracked(this.pair) : null;
    if (
      pair &&
      group &&
      ((fromName && group.get(fromName) !== pair.from) || (toName && group.get(toName) !== pair.to))
    ) {
      this.pairRevision.update((value) => value + 1);
      pair = untracked(this.pair);
    }
    const controls = [pair?.from ?? null, pair?.to ?? null, this.ngControl?.control ?? null];
    if (controls.every((control) => !control)) return;
    const state = controls
      .map((control) =>
        control
          ? `${+control.hasValidator(Validators.required)}${+control.invalid}${+control.touched}${+control.disabled}`
          : '-',
      )
      .join('|');
    if (state === this.controlState) return;
    this.controlState = state;
    this.controlRevision.update((value) => value + 1);
  }

  ngOnDestroy(): void {
    this.overlayRef?.dispose();
    this.overlayRef = null;
  }

  // ── ControlValueAccessor ({ from, to }) ───────────────────────────────────

  writeValue(value: DateRangeValue | null): void {
    this.receive(this.normalise(value?.from), this.normalise(value?.to), true, true);
  }

  registerOnChange(fn: (value: DateRangeValue) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.cvaDisabled.set(disabled);
  }

  // ── Typing ─────────────────────────────────────────────────────────────────

  protected onInput(end: End, event: Event): void {
    this.editing.set(end);
    this.textOf(end).set((event.target as HTMLInputElement).value);
  }

  protected onBlur(end: End): void {
    this.commitTyped(end);
    this.editing.set(null);
  }

  /**
   * The field is touched when focus leaves it, not when it goes from one date to the other, to one of
   * its buttons or into its calendar: a required end is reported once the reader has gone without
   * it, not while they are on their way to it. Closing the calendar touches it too (`close`).
   */
  protected onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (next instanceof Node && (this.box().nativeElement.contains(next) || this.overlayRef?.overlayElement.contains(next))) return;
    this.markTouched();
  }

  protected onInputKeydown(end: End, event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      //  Antes del envío del formulario, que es la acción por defecto de esta misma tecla.
      this.commitTyped(end);
    } else if (event.key === 'Escape' && this.editing() === end) {
      event.preventDefault();
      event.stopPropagation();
      this.unreadableOf(end).set(false);
      this.textOf(end).set(this.display(end === 'from' ? this.fromValue() : this.toValue()));
      this.editing.set(null);
    } else if (event.key === 'ArrowDown' && event.altKey) {
      event.preventDefault();
      this.open();
    } else if (!hasModifierKey(event)) {
      this.crossTheDash(end, event);
    }
  }

  /**
   * A whole period pasted into either date fills both, as one change. One date, or a period with a
   * date that cannot be read, is pasted the way the browser pastes it.
   */
  protected onPaste(event: ClipboardEvent): void {
    if (this.isDisabled() || this.readonly()) return;
    const ends = splitTypedRange(event.clipboardData?.getData('text/plain') ?? '');
    if (!ends) return;
    const from = this.parse(ends[0]);
    const to = this.parse(ends[1]);
    if (!from || !to) return;
    event.preventDefault();
    this.fromUnreadable.set(false);
    this.toUnreadable.set(false);
    this.editing.set(null);
    //  Tal como se pegó, también al revés: entonces el campo lo dice, como si se hubiera escrito.
    this.fromText.set(this.display(from));
    this.toText.set(this.display(to));
    this.commit(from, to);
  }

  /**
   * A press in the field off both dates — on the dash, a gap, the space kept for the «x» — puts the
   * caret in the nearer date: the half before the dash is the start's, the half after it the end's.
   * On the press, and instead of what the browser does with it: that would first take focus out of
   * the field (the box itself takes none), and a required end would be reported missing on the way
   * from one date to the other (`onFocusOut`).
   */
  protected onBoxMousedown(event: MouseEvent): void {
    if (event.button !== 0 || this.isDisabled() || (event.target as Element).closest('input, button')) return;
    event.preventDefault();
    const dash = this.dash()?.nativeElement.getBoundingClientRect();
    const middle = dash ? dash.left + dash.width / 2 : 0;
    const rtl = getComputedStyle(this.box().nativeElement).direction === 'rtl';
    const afterDash = rtl ? event.clientX < middle : event.clientX > middle;
    (afterDash ? this.toInput() : this.fromInput())?.nativeElement.focus();
  }

  protected clear(): void {
    this.fromUnreadable.set(false);
    this.toUnreadable.set(false);
    this.editing.set(null);
    this.fromText.set('');
    this.toText.set('');
    this.commit(null, null);
    //  Sin darlo por tocado: quien borra va a escribir otro período, y el campo no le reprocha lo que
    //  falta hasta que salga de él sin ponerlo.
    this.fromInput()?.nativeElement.focus();
  }

  // ── Opening and closing ────────────────────────────────────────────────────

  protected toggle(): void {
    if (this.panelOpen()) this.close(true);
    else this.open();
  }

  /** Open the calendar on what the field holds. */
  open(): void {
    if (this.isDisabled() || this.readonly() || this.panelOpen()) return;
    const typing = this.editing();
    if (typing) {
      this.commitTyped(typing);
      this.editing.set(null);
    }

    const today = this.todayOf();
    this.today.set(today);
    const from = this.fromValue();
    const to = this.toValue();
    //  Un rango invertido se abre ordenado: el calendario no sabe dibujar un período al revés.
    const [start, end] = from && to ? ordered(from, to) : [from, to];
    this.draftFrom.set(start);
    this.draftTo.set(end);

    const todayCell = this.isMonth() ? monthOf(today) : today;
    const focus = clampTo(start ?? end ?? todayCell, this.calendarMin(), this.calendarMax());
    this.activeCell.set(focus);
    this.anchor.set(this.anchorFor(focus, end ?? focus));
    this.hint.set(this.describeDraft());
    this.panelOpen.set(true);
    this.attachOverlay();
  }

  /** Close the panel. Nothing reaches the value unless `apply` put it there first. */
  close(restoreFocus = true): void {
    if (!this.panelOpen()) return;
    this.panelOpen.set(false);
    const overlayRef = this.overlayRef;
    this.overlayRef = null;
    overlayRef?.dispose();
    this.markTouched();
    if (restoreFocus) this.trigger()?.nativeElement.focus();
  }

  protected apply(): void {
    if (!this.canApply()) return;
    this.fromUnreadable.set(false);
    this.toUnreadable.set(false);
    this.commit(this.draftFrom(), this.draftTo());
    this.close(true);
  }

  // ── Inside the panel ───────────────────────────────────────────────────────

  /** A cell picked on the calendar: the first end, or the second — in whichever order they came. */
  protected onPicked(value: string): void {
    const from = this.draftFrom();
    const to = this.draftTo();
    if (!from || to) {
      this.draftFrom.set(value);
      this.draftTo.set(null);
    } else {
      const [start, end] = ordered(from, value);
      this.draftFrom.set(start);
      this.draftTo.set(end);
    }
    this.hint.set(this.describeDraft());
  }

  protected choosePreset(preset: DateRangePreset): void {
    const selection = presetSelection(preset, this.presetOptions());
    if (!selection) {
      this.hint.set({ key: 'shared.date_range.hint.preset_unavailable' });
      return;
    }
    this.draftFrom.set(selection.start);
    this.draftTo.set(selection.end);
    this.activeCell.set(selection.end);
    this.anchor.set(this.anchorFor(selection.end, selection.start));
    this.hint.set(this.describeDraft());
  }

  /** Bring today into view and put the keyboard on it; out of bounds, the nearest day that is not. */
  protected goToToday(): void {
    const today = this.isMonth() ? monthOf(this.today()) : this.today();
    const target = clampTo(today, this.calendarMin(), this.calendarMax());
    if (target !== today) this.hint.set({ key: 'shared.date_range.hint.today_out_of_bounds' });
    const calendar = this.calendar();
    if (calendar) {
      calendar.moveTo(target);
    } else {
      this.activeCell.set(target);
      this.anchor.set(this.anchorFor(target, target));
    }
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private attachOverlay(): void {
    const sheet = this.sheet();
    const overlayRef = this.overlay.create(sheet ? this.sheetConfig() : this.popoverConfig());
    overlayRef.attach(new TemplatePortal(this.panelTemplate(), this.viewContainerRef));

    if (sheet) {
      //  Tocar el velo cancela, y el foco vuelve al botón: no hay otro sitio donde el lector lo
      //  haya puesto. (Con velo, cualquier toque fuera de la hoja cae en él.)
      overlayRef
        .backdropClick()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => this.close(true));
    } else {
      //  Un clic fuera cancela sin robar el foco: el lector ya lo puso donde quería.
      overlayRef
        .outsidePointerEvents()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe((event) => {
          if (!this.host.nativeElement.contains(event.target as Node)) this.close(false);
        });
    }
    overlayRef
      .keydownEvents()
      .pipe(
        filter((event) => event.key === 'Escape' && !hasModifierKey(event)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        event.preventDefault();
        this.close(true);
      });
    //  Una navegación desmonta el panel por su cuenta: el estado tiene que enterarse.
    overlayRef
      .detachments()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.overlayRef === overlayRef) {
          this.overlayRef = null;
          this.panelOpen.set(false);
        }
      });
    this.overlayRef = overlayRef;
    this.overlayIsSheet = sheet;

    afterNextRender(
      () => overlayRef.overlayElement.querySelector<HTMLElement>('[data-cell][tabindex="0"]')?.focus(),
      { injector: this.injector },
    );
  }

  /** Under the field — above it when there is no room below — and following it when the page scrolls. */
  private popoverConfig(): OverlayConfig {
    return {
      positionStrategy: this.overlay
        .position()
        .flexibleConnectedTo(this.box())
        .withFlexibleDimensions(false)
        .withPush(true)
        .withViewportMargin(8)
        .withPositions(PANEL_POSITIONS),
      //  `reposition`: el panel sigue al campo si la página de detrás se desplaza — lo que la
      //  posición absoluta del selector anterior no hacía, y por eso cualquier contenedor con
      //  desplazamiento lo cortaba.
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
      disposeOnNavigation: true,
      panelClass: 'vx-date-range-overlay',
      maxWidth: 'calc(100vw - 16px)',
    };
  }

  /** The width of the screen, at its foot, over a scrim; the page behind stays where it was. */
  private sheetConfig(): OverlayConfig {
    return {
      positionStrategy: this.overlay.position().global().bottom('0'),
      scrollStrategy: this.overlay.scrollStrategies.block(),
      hasBackdrop: true,
      backdropClass: 'cdk-overlay-dark-backdrop',
      disposeOnNavigation: true,
      panelClass: ['vx-date-range-overlay', 'vx-date-range-overlay--sheet'],
      width: '100%',
    };
  }

  /**
   * The first month to show: one that puts `focus` — where the keyboard is — on screen, and `other`
   * too when both fit; when they do not, `focus` sits on the side that faces `other`.
   */
  private anchorFor(focus: string, other: string): CalendarMonth {
    if (this.isMonth()) return monthFrom(monthPartsOf(focus.slice(0, 7)).year, 1);
    const months = this.calendarMonths();
    const focusMonth = monthOf(focus);
    const otherMonth = monthOf(other);
    const distance = monthsBetween(focusMonth, otherMonth);
    let wanted: CalendarMonth;
    if (Math.abs(distance) < months) wanted = distance >= 0 ? focusMonth : otherMonth;
    else wanted = distance > 0 ? focusMonth : addMonthsToMonth(focusMonth, -(months - 1));
    const calendarMin = this.calendarMin();
    const calendarMax = this.calendarMax();
    const lowest = calendarMin ? monthOf(calendarMin) : null;
    let highest = calendarMax ? addMonthsToMonth(monthOf(calendarMax), -(months - 1)) : null;
    if (lowest && highest && highest < lowest) highest = lowest;
    return clampTo(wanted, lowest, highest);
  }

  private describeDraft(): Message {
    const from = this.draftFrom();
    const to = this.draftTo();
    const month = this.isMonth();
    if (!from) return { key: month ? 'shared.date_range.hint.pick_start_month' : 'shared.date_range.hint.pick_start_day' };
    if (!to) {
      const open = !this.toRequired();
      const key = month
        ? open
          ? 'shared.date_range.hint.pick_end_or_apply_month'
          : 'shared.date_range.hint.pick_end_month'
        : open
          ? 'shared.date_range.hint.pick_end_or_apply_day'
          : 'shared.date_range.hint.pick_end_day';
      return { key, params: { start: this.spoken(from) } };
    }
    return {
      key: month ? 'shared.date_range.hint.ready_month' : 'shared.date_range.hint.ready_day',
      params: { start: this.spoken(from), end: this.spoken(to) },
    };
  }

  /**
   * The two dates read as one field, so the caret crosses the dash: → at the end of the start goes
   * on to the end date, ← at the beginning of the end date — or ⌫ in it, when it is empty — back to
   * the start. Mirrored in a right-to-left language. A selection is left to the key.
   */
  private crossTheDash(end: End, event: KeyboardEvent): void {
    const input = event.target as HTMLInputElement;
    const caret = input.selectionStart;
    if (caret === null || caret !== input.selectionEnd) return;
    const rtl = getComputedStyle(input).direction === 'rtl';
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const back = rtl ? 'ArrowRight' : 'ArrowLeft';
    let target: HTMLInputElement | undefined;
    if (end === 'from' && event.key === forward && caret === input.value.length) {
      target = this.toInput()?.nativeElement;
    } else if (end === 'to' && caret === 0 && (event.key === back || (event.key === 'Backspace' && !input.value))) {
      target = this.fromInput()?.nativeElement;
    }
    if (!target) return;
    event.preventDefault();
    target.focus();
    const at = end === 'from' ? 0 : target.value.length;
    target.setSelectionRange(at, at);
  }

  private commitTyped(end: End): void {
    const text = this.textOf(end)().trim();
    if (!text) {
      this.unreadableOf(end).set(false);
      this.commitEnd(end, null);
      return;
    }
    const parsed = this.parse(text);
    if (parsed) {
      //  Reescrita en el formato en vigor: «1/9/26» se lee «01/09/2026» en cuanto se entiende.
      this.unreadableOf(end).set(false);
      this.textOf(end).set(this.display(parsed));
      this.commitEnd(end, parsed);
    } else {
      //  Se queda en pantalla para corregirla, y el valor pasa a no ser ninguna fecha antes que
      //  una vieja que ya no es la que se ve.
      this.unreadableOf(end).set(true);
      this.commitEnd(end, null);
    }
  }

  private commitEnd(end: End, value: string | null): void {
    if (end === 'from') this.commit(value, this.toValue());
    else this.commit(this.fromValue(), value);
  }

  /** The reader changed the range: tell every binding once. */
  private commit(from: string | null, to: string | null): void {
    const changed = from !== this.fromValue() || to !== this.toValue();
    this.shown.from = from;
    this.shown.to = to;
    if (!changed) return;
    this.from.set(from);
    this.to.set(to);
    this.onChange({ from, to });
    this.writeControls(from, to);
    this.rangeChange.emit({ from, to });
  }

  /** A value from outside — the form, the control, `writeValue`. Shown, not echoed back. */
  private receive(from: string | null, to: string | null, takeFrom: boolean, takeTo: boolean): void {
    if (takeFrom && from !== this.fromValue()) this.from.set(from);
    if (takeTo && to !== this.toValue()) this.to.set(to);
  }

  private writeControls(from: string | null, to: string | null): void {
    const pair = this.pair();
    if (!pair) return;
    const write = (control: AbstractControl | null, value: string | null) => {
      if (!control || this.normalise(control.value) === value) return;
      control.setValue(value);
      control.markAsDirty();
    };
    write(pair.from, from);
    write(pair.to, to);
  }

  private refresh(end: End, value: string | null): void {
    const external = value !== this.shown[end];
    if (external) {
      this.shown[end] = value;
      this.unreadableOf(end).set(false);
    }
    if (this.editing() === end && !external) return;
    if (!this.unreadableOf(end)()) this.textOf(end).set(this.display(value));
  }

  private markTouched(): void {
    this.touched.set(true);
    this.onTouched();
    const pair = this.pair();
    pair?.from?.markAsTouched();
    pair?.to?.markAsTouched();
  }

  private controlInvalid(end: End): boolean {
    const control = this.control(end);
    return !!control && control.invalid && control.touched;
  }

  /** A day or a month as the field writes it: in the order and with the separator in force. */
  private display(value: string | null): string {
    if (!value) return '';
    if (this.isMonth()) return writeTypedMonth(value, this.order(), this.format.datePattern().separator);
    return this.format.dateForInput(value);
  }

  /** A day or a month in the numeric form the field uses, for the footer. */
  private written(value: string): string {
    return this.isMonth() ? this.display(value) : this.format.date(value);
  }

  /** A day or a month as a sentence says it, for what a screen reader announces. */
  private spoken(value: string): string {
    return this.isMonth() ? this.format.date(firstDayOfMonth(value), 'monthYear') : this.format.date(value, 'dateLong');
  }

  private parse(text: string): string | null {
    if (this.isMonth()) return readTypedMonth(text, this.order());
    return this.format.parseDate(expandCompactDate(text, this.order()));
  }

  /** Whatever came in, as this field's value: `YYYY-MM-DD` or `YYYY-MM`, or `null`. */
  private normalise(value: unknown): string | null {
    if (this.isMonth()) {
      if (typeof value !== 'string') return null;
      const month = value.slice(0, 7);
      return isCalendarMonth(month) ? month : null;
    }
    return toCalendarDate(value);
  }

  /** A bound as this granularity compares it: a day bound is a month bound by its month. */
  private boundOf(value: string): string {
    return this.isMonth() ? value.slice(0, 7) : value;
  }

  private textOf(end: End) {
    return end === 'from' ? this.fromText : this.toText;
  }

  private unreadableOf(end: End) {
    return end === 'from' ? this.fromUnreadable : this.toUnreadable;
  }
}

/**
 * A phone, where the panel is a sheet. As a popover it was as wide as the screen, and the CDK's push
 * — which keeps the margin on the left but measures the right edge as if the margin were on both
 * sides — put it flush against the left edge. The width of `bp-down('sm')` in the styles, which
 * lays the field out for a phone.
 */
const SHEET_MEDIA = '(max-width: 639.98px)';

/**
 * Room for two months side by side. With the quick periods the panel is some 46rem wide; below
 * `lg` it took the whole screen and could no longer open next to the field.
 */
const TWO_MONTHS_MEDIA = '(min-width: 1024px)';

/** Whether the screen matches `query`, as a signal that follows it. In an injection context. */
function matchesMedia(query: string) {
  return toSignal(
    inject(BreakpointObserver)
      .observe(query)
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
}

/** Under the field, aligned to its start; above when there is no room below; to its end on a narrow page. */
const PANEL_POSITIONS: ConnectedPosition[] = [
  { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
  { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
];
