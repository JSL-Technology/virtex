import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { instantAt, zonedTime } from '@virtex/shared/formats';
import { LocaleStore, TranslateModule } from '@virtex/shared/ui-i18n';
import { VxDateFieldComponent } from './date-field.component';

let nextId = 0;

/**
 * A moment — a date and a time — on the company's clock.
 *
 *     <label for="started">…</label>
 *     <vx-moment-field inputId="started" [value]="startedAt()" (valueChange)="startedAt.set($event)" />
 *
 * The native `datetime-local` reads what is typed in the BROWSER's zone and writes it in the
 * browser's format, while every moment on screen is written in the company's zone (`vxDate`). A
 * person working from another country would record a time other than the one they then read. Here
 * the date is the field every form uses, and both parts are read on the company's clock.
 *
 * The value is null while either part is missing or is not a real one.
 */
@Component({
  selector: 'vx-moment-field',
  standalone: true,
  imports: [TranslateModule, VxDateFieldComponent],
  template: `
    <vx-date-field
      [inputId]="inputId() || fallbackId"
      [min]="min()"
      [max]="max()"
      [required]="required()"
      [ariaDescribedBy]="ariaDescribedBy()"
      [value]="date()"
      (valueChange)="writeDate($event)"
    />
    <input
      class="vx-moment-field__time"
      type="time"
      step="60"
      [value]="time()"
      [attr.aria-label]="'shared.moment_field.time' | translate"
      [attr.aria-describedby]="ariaDescribedBy()"
      [attr.aria-invalid]="invalid() ? 'true' : null"
      [attr.required]="required() ? 'true' : null"
      (input)="writeTime($any($event.target).value)"
    />
  `,
  styleUrls: ['./moment-field.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'vx-control' },
})
export class VxMomentFieldComponent {
  private readonly locale = inject(LocaleStore);

  readonly value = input<Date | null>(null);
  readonly valueChange = output<Date | null>();
  /** The id of the date, for the label that names the pair. */
  readonly inputId = input('');
  /** Calendar dates, `YYYY-MM-DD`. */
  readonly min = input<string | null>(null);
  readonly max = input<string | null>(null);
  readonly required = input(false);
  /** The caller found the moment wrong and says why (`ariaDescribedBy`). */
  readonly invalid = input(false);
  readonly ariaDescribedBy = input<string | null>(null);

  protected readonly fallbackId = `vx-moment-${nextId++}`;
  protected readonly date = signal<string | null>(null);
  protected readonly time = signal('');
  private readonly typed = computed(() => instantAt(this.locale.timezone(), this.date(), this.time()));

  constructor() {
    effect(() => {
      const incoming = this.value();
      const zone = this.locale.timezone();
      untracked(() => {
        // What the caller hands back is what was just typed: rewriting it would fight the person.
        if (!incoming || incoming.getTime() === this.typed()?.getTime()) return;
        this.date.set(this.locale.today(incoming));
        this.time.set(zonedTime(zone, incoming));
      });
    });
  }

  protected writeDate(date: string | null): void {
    this.date.set(date);
    this.valueChange.emit(this.typed());
  }

  protected writeTime(time: string): void {
    this.time.set(time);
    this.valueChange.emit(this.typed());
  }
}
