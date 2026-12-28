import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { FormatService } from '@virtex/shared/ui-i18n';
import type { Refreshable } from '../../../core/http/reads/refreshable';
import { ThemeService } from '../../../core/services/theme';
import { ChartCardComponent, type ChartContent } from '../../../shared/components/chart';
import { INDICATORS, type ChartId, type ChartType } from '../board/indicator-catalogue';
import { IndicatorsStore } from '../data/indicators.store';
import { CHARTS, type ChartData, type ChartReader } from './indicator-charts';

/** One of the board's charts: which question it is, drawn the way the person chose. */
@Component({
  selector: 'app-indicator-chart',
  standalone: true,
  imports: [ChartCardComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<vx-chart-card [heading]="heading()" [caption]="caption()" [state]="read().state()" [content]="content()" [emptyKey]="definition().emptyKey" />`,
  styles: [':host { display: block; height: 100%; }'],
})
export class IndicatorChartComponent {
  private readonly store = inject(IndicatorsStore);
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);
  private readonly theme = inject(ThemeService);

  readonly chart = input.required<ChartId>();
  readonly type = input<ChartType | undefined>();

  protected readonly definition = computed(() => CHARTS[this.chart()]);
  protected readonly read = computed(() => this.store.charts[this.chart()] as Refreshable<ChartData[ChartId]>);
  protected readonly heading = computed(() => this.translate.instant(INDICATORS[this.chart()].nameKey) as string);
  protected readonly caption = computed(() => this.translate.instant(this.definition().captionKey) as string);

  protected readonly content = computed<ChartContent | null>(() => {
    const data = this.read().value();
    if (data === undefined) return null;
    // The colours are read from the page when the chart is drawn: a change of theme draws it again.
    this.theme.appliedTheme();
    const draw = this.definition().draw as (data: unknown, reader: ChartReader) => ChartContent | null;
    return draw(data, this.reader());
  });

  private readonly reader = computed<ChartReader>(() => {
    const indicator = INDICATORS[this.chart()];
    return {
      type: this.type() ?? (indicator.kind === 'chart' ? indicator.types[0] : 'column'),
      t: (key, params) => this.translate.instant(key, params) as string,
      money: (amount) => this.format.money(amount),
      short: (amount) => this.format.compact(amount),
      month: (date) => this.format.date(date, 'monthYear', { dateOnly: true }),
      monthTick: (date) => this.format.date(date, 'monthYearShort', { dateOnly: true }),
    };
  });

  constructor() {
    effect(() => this.read().ensure());
  }
}
