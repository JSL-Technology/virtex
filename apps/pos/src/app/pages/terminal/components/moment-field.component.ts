import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { addDays, instantAt, zonedTime } from '@virtex/shared/formats';
import {
  FORMAT_PIPES,
  LocaleStore,
  TranslateModule,
} from '@virtex/shared/ui-i18n';

/**
 * A moment of the last days, on the shop's clock whatever zone the device is set to. Null while a
 * part of it is missing.
 *
 * The days are a list, not a native date field: that one is written in the browser's format, and
 * «12/01/2026» beside dates written «01/12/2026» is read as another day.
 */
@Component({
  selector: 'pos-moment-field',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <select
      required
      [id]="inputId()"
      [attr.aria-invalid]="invalid() ? 'true' : null"
      [attr.aria-describedby]="describedBy()"
      (change)="writeDate($any($event.target).value)"
    >
      @for (day of days(); track day) {
        <option [value]="day" [selected]="day === date()">{{ day | vxDate: 'date' }}</option>
      }
    </select>
    <input
      type="time"
      step="60"
      required
      [value]="time()"
      [attr.aria-label]="'pos.contingency.time' | translate"
      [attr.aria-invalid]="invalid() ? 'true' : null"
      [attr.aria-describedby]="describedBy()"
      (input)="writeTime($any($event.target).value)"
    />
  `,
  styles: [
    `
      :host {
        display: flex;
        gap: 10px;
        flex-wrap: wrap;
      }
      select,
      input {
        flex: 1 1 8rem;
        min-width: 0;
      }
    `,
  ],
})
export class MomentFieldComponent {
  private readonly locale = inject(LocaleStore);

  readonly value = input<Date | null>(null);
  readonly valueChange = output<Date | null>();
  readonly inputId = input.required<string>();
  /** How many days back it may be. */
  readonly within = input.required<number>();
  readonly invalid = input(false);
  readonly describedBy = input<string | null>(null);

  /** From today back, as the shop's calendar counts them. */
  protected readonly days = computed(() => {
    const now = Date.now();
    return Array.from({ length: this.within() + 1 }, (_, back) =>
      addDays(this.locale.today(new Date(now)), -back),
    );
  });
  protected readonly date = signal('');
  protected readonly time = signal('');
  private readonly typed = computed(() =>
    instantAt(this.locale.timezone(), this.date(), this.time()),
  );

  constructor() {
    effect(() => {
      const incoming = this.value();
      const zone = this.locale.timezone();
      untracked(() => {
        // What comes back is what was just typed: rewriting it would fight the person.
        if (!incoming || incoming.getTime() === this.typed()?.getTime()) return;
        this.date.set(this.locale.today(incoming));
        this.time.set(zonedTime(zone, incoming));
      });
    });
  }

  protected writeDate(date: string): void {
    this.date.set(date);
    this.valueChange.emit(this.typed());
  }

  protected writeTime(time: string): void {
    this.time.set(time);
    this.valueChange.emit(this.typed());
  }
}
