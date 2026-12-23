import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { INDICATORS, type ChartId, type FigureId, type PlacedIndicator } from '../board/indicator-catalogue';
import { AlertsPanelComponent } from './alerts-panel.component';
import { IndicatorChartComponent } from './indicator-chart.component';
import { IndicatorFigureComponent } from './indicator-figure.component';
import { RATIOS } from './indicator-figures';
import { LowStockPanelComponent } from './low-stock-panel.component';

/** What a card of the board holds, by the kind its indicator declares. */
@Component({
  selector: 'app-indicator-card',
  standalone: true,
  imports: [TranslateModule, AlertsPanelComponent, IndicatorChartComponent, IndicatorFigureComponent, LowStockPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (indicator().kind) {
      @case ('figure') { <app-indicator-figure [figure]="figure()" bare [valueOnly]="arranging()" /> }
      @case ('chart') { <app-indicator-chart [chart]="chart()" [type]="card().chartType" /> }
      @case ('ratios') {
        <h2 class="ic__title">{{ indicator().nameKey | translate }}</h2>
        <div class="ic__ratios">
          @for (ratio of ratios; track ratio) {
            <app-indicator-figure [figure]="ratio" bare />
          }
        </div>
      }
      @case ('alerts') { <app-alerts-panel /> }
      @case ('low-stock') { <app-low-stock-panel /> }
    }
  `,
  styles: [
    `
      :host { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow: auto; }
      :host > * { min-height: 0; }
      app-indicator-figure { padding: var(--space-4); }
      app-indicator-chart, app-alerts-panel, app-low-stock-panel { flex: 1; }
      .ic__title { margin: 0; padding: var(--space-3) var(--space-4) 0; font-size: var(--text-base); font-weight: var(--font-semibold); color: var(--content-primary); }
      .ic__ratios { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); }
    `,
  ],
})
export class IndicatorCardComponent {
  readonly card = input.required<PlacedIndicator>();
  /** While the board is being arranged, the bar over the card already says which indicator it is. */
  readonly arranging = input(false);
  protected readonly indicator = computed(() => INDICATORS[this.card().id]);
  protected readonly figure = computed(() => this.card().id as FigureId);
  protected readonly chart = computed(() => this.card().id as ChartId);
  protected readonly ratios = RATIOS;
}
