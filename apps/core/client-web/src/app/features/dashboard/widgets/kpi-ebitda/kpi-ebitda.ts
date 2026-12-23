import { Component, ChangeDetectionStrategy, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, TrendingUp, TrendingDown, Minus, DollarSign } from 'lucide-angular';
import { Kpi } from '../../../../core/models/finance';
import { DashboardApiService } from '../../../../core/api/dashboard-api.service';
import { Observable, map } from 'rxjs';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { KpiPendingComponent } from '../kpi-pending.component';
import { leaveToWindow } from '../../../../core/http/reads/leave-to-window';

@Component({
  selector: 'app-kpi-ebitda',
  standalone: true,
  imports: [CommonModule, KpiPendingComponent, LucideAngularModule, TranslateModule, ...FORMAT_PIPES],
  templateUrl: './kpi-ebitda.html',
  styleUrls: ['../kpi-roe/kpi-roe.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KpiEbitdaComponent implements OnInit {
  private dashboardApiService = inject(DashboardApiService);

  kpi$!: Observable<Kpi>;

  protected readonly CardIcon = DollarSign;
  protected readonly TrendingUpIcon = TrendingUp;
  protected readonly TrendingDownIcon = TrendingDown;
  protected readonly NeutralIcon = Minus;

  ngOnInit(): void {
    this.kpi$ = this.dashboardApiService.getEBITDA().pipe(
      map((data): Kpi => ({
        title: 'dash.widget.kpi_ebitda.title',
        value: data.ebitda.toFixed(2),
        comparisonValue: '', // El backend no provee comparación aún
        comparisonPeriod: 'dash.widget.kpi_ebitda.vs_budget',
        isPositive: data.ebitda > 0,
        iconName: 'DollarSign',
        color: 'purple'
      })),
      leaveToWindow(),
    );
  }

  getChangeIcon(isPositive: boolean) {
    return isPositive ? this.TrendingUpIcon : this.TrendingDownIcon;
  }

  getChangeClass(isPositive: boolean) {
    return isPositive ? 'positive' : 'negative';
  }
}
