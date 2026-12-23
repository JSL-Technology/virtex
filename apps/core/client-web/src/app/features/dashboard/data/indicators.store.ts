import { Injectable, inject } from '@angular/core';
import { refreshable, type Refreshable } from '../../../core/http/reads/refreshable';
import type { ChartId } from '../board/indicator-catalogue';
import { ChartData } from '../widgets/indicator-charts';
import { IndicatorsApiService } from './indicators-api.service';

/**
 * What the board reads, once each, however many cards use it. Provided by the page.
 *
 * Every card asked on its own: the nine financial indicators were nine requests that recomputed the
 * same ledger, and the strip below repeated five of them. A card says it needs a figure when it
 * appears, so the board reads what it shows and nothing else.
 */
@Injectable()
export class IndicatorsStore {
  private readonly api = inject(IndicatorsApiService);

  readonly summary = refreshable(this.api.summary);
  readonly kpis = refreshable(this.api.financialKpis);
  readonly alerts = refreshable(this.api.alerts);
  readonly lowStock = refreshable(this.api.lowStock);
  readonly charts: { readonly [K in ChartId]: Refreshable<ChartData[K]> } = {
    'budget-vs-actual': refreshable(this.api.budgetVsActual),
    'cash-flow': refreshable(this.api.cashFlow),
    'sales-trend': refreshable(this.api.salesTrend),
    expenses: refreshable(this.api.expenses),
    'receivables-ageing': refreshable(this.api.receivablesAgeing),
    'invoice-status': refreshable(this.api.invoiceStatus),
    'top-products': refreshable(this.api.topProducts),
  };

  /** Asks again for what the board is showing. */
  reload(): void {
    for (const read of [this.summary, this.kpis, this.alerts, this.lowStock, ...Object.values(this.charts)]) read.reload();
  }
}
