import { Component, ChangeDetectionStrategy, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, TrendingUp, TrendingDown, Minus, Scale } from 'lucide-angular';
import { Kpi } from '../../../../core/models/finance';
import { DashboardApiService } from '../../../../core/api/dashboard-api.service';
import { Observable, map } from 'rxjs';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { KpiPendingComponent } from '../kpi-pending.component';
import { leaveToWindow } from '../../../../core/http/reads/leave-to-window';

@Component({
  selector: 'app-kpi-leverage',
  standalone: true,
  imports: [CommonModule, KpiPendingComponent, LucideAngularModule, TranslateModule, ...FORMAT_PIPES],
  templateUrl: './kpi-leverage.html',
  styleUrls: ['../kpi-roe/kpi-roe.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KpiLeverageComponent implements OnInit {
  private dashboardApiService = inject(DashboardApiService);

  kpi$!: Observable<Kpi>;

  protected readonly CardIcon = Scale;
  protected readonly TrendingUpIcon = TrendingUp;
  protected readonly TrendingDownIcon = TrendingDown;
  protected readonly NeutralIcon = Minus;

  ngOnInit(): void {
    this.kpi$ = this.dashboardApiService.getLeverage().pipe(
      map((data): Kpi => ({
        title: 'dash.widget.kpi_leverage.title',
        value: data.leverage.toFixed(2),
        comparisonValue: '', // El backend no provee comparación aún
        comparisonPeriod: 'dash.widget.kpi_leverage.vs_prior_quarter',
        isPositive: data.leverage < 1, // Un ratio < 1 se considera saludable
        iconName: 'Scale',
        color: 'blue'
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
