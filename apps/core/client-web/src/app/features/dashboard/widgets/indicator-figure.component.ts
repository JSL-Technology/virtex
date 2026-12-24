import { ChangeDetectionStrategy, Component, booleanAttribute, computed, effect, inject, input } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { FormatService } from '@virtex/shared/ui-i18n';
import { OpenableScreens } from '../../../core/modules/openable-screens.service';
import { FigureComponent } from '../../../shared/components/figure';
import { INDICATORS, type FigureId } from '../board/indicator-catalogue';
import { IndicatorsStore } from '../data/indicators.store';
import { SUMMARY_FIGURES, financialFigure, isFinancial, type FigureReader, type FigureView } from './indicator-figures';

/** One figure of the board, alone or inside the strip of ratios. */
@Component({
  selector: 'app-indicator-figure',
  standalone: true,
  imports: [FigureComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <vx-figure
      [labelKey]="labelKey()"
      [state]="read().state()"
      [value]="view()?.value"
      [note]="view()?.note"
      [change]="view()?.change ?? null"
      [changeKey]="view()?.changeKey ?? null"
      [warningKey]="view()?.warningKey ?? null"
      [descriptionKey]="view()?.descriptionKey ?? null"
      [link]="link()"
      [bare]="bare()"
      [valueOnly]="valueOnly()"
    />
  `,
  styles: [':host { display: block; height: 100%; }'],
})
export class IndicatorFigureComponent {
  private readonly store = inject(IndicatorsStore);
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);
  private readonly screens = inject(OpenableScreens);

  readonly figure = input.required<FigureId>();
  readonly bare = input(false, { transform: booleanAttribute });
  readonly valueOnly = input(false, { transform: booleanAttribute });

  protected readonly labelKey = computed(() => INDICATORS[this.figure()].nameKey);
  protected readonly read = computed(() => (isFinancial(this.figure()) ? this.store.kpis : this.store.summary));

  private readonly reader: FigureReader = {
    t: (key, params) => this.translate.instant(key, params) as string,
    money: (amount) => this.format.money(amount),
    percent: (fraction) => this.format.percent(fraction),
    number: (value, digits) => this.format.number(value, digits),
    day: (date) => this.format.date(date, 'date', { dateOnly: true }),
  };

  protected readonly view = computed<FigureView | null>(() => {
    const id = this.figure();
    if (isFinancial(id)) {
      const kpis = this.store.kpis.value();
      return kpis ? financialFigure(id, kpis, this.reader) : null;
    }
    const summary = this.store.summary.value();
    return summary ? SUMMARY_FIGURES[id](summary, this.reader) : null;
  });

  protected readonly link = computed(() => this.screens.first(this.view()?.sources ?? []));

  constructor() {
    effect(() => this.read().ensure());
  }
}
