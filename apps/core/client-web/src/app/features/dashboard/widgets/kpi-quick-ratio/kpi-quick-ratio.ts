import { Component, ChangeDetectionStrategy, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, TrendingUp, TrendingDown, Minus, FlaskConical } from 'lucide-angular';
import { Kpi } from '../../../../core/models/finance';
import { DashboardApiService } from '../../../../core/api/dashboard-api.service';
import { Observable, map } from 'rxjs';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { KpiPendingComponent } from '../kpi-pending.component';
import { leaveToWindow } from '../../../../core/http/reads/leave-to-window';

@Component({
  selector: 'app-kpi-quick-ratio',
  standalone: true,
  imports: [CommonModule, KpiPendingComponent, LucideAngularModule, TranslateModule, ...FORMAT_PIPES],
  templateUrl: './kpi-quick-ratio.html',
  styleUrls: ['../kpi-roe/kpi-roe.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KpiQuickRatio implements OnInit {
  private dashboardApiService = inject(DashboardApiService);

  kpi$!: Observable<Kpi>;

  protected readonly CardIcon = FlaskConical;
  protected readonly TrendingUpIcon = TrendingUp;
  protected readonly TrendingDownIcon = TrendingDown;
  protected readonly NeutralIcon = Minus;

  ngOnInit(): void {
    this.kpi$ = this.dashboardApiService.getQuickRatio().pipe(
      map((data): Kpi => ({
        title: 'dash.widget.kpi_quick_ratio.title',
        value: data.quickRatio.toString(), // CORRECCIÓN: Se envía el número directamente
        comparisonValue: '', // El backend no provee comparación aún
        comparisonPeriod: 'dash.widget.kpi_quick_ratio.vs_prior_month',
        isPositive: data.quickRatio > 1, // Un ratio > 1 se considera saludable
        iconName: 'FlaskConical',
        color: 'green'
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