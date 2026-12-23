import { Component, ChangeDetectionStrategy, inject, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, TrendingUp, TrendingDown, Minus, Wallet } from 'lucide-angular';
import { Kpi } from '../../../../core/models/finance';
import { DashboardApiService } from '../../../../core/api/dashboard-api.service';
import { Observable, map } from 'rxjs';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { KpiPendingComponent } from '../kpi-pending.component';
import { leaveToWindow } from '../../../../core/http/reads/leave-to-window';

@Component({
  selector: 'app-kpi-working-capital',
  standalone: true,
  imports: [CommonModule, KpiPendingComponent, LucideAngularModule, TranslateModule, ...FORMAT_PIPES],
  templateUrl: './kpi-working-capital.html',
  styleUrls: ['../kpi-roe/kpi-roe.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KpiWorkingCapital implements OnInit {
  private dashboardApiService = inject(DashboardApiService);

  kpi$!: Observable<Kpi>;

  protected readonly CardIcon = Wallet;
  protected readonly TrendingUpIcon = TrendingUp;
  protected readonly TrendingDownIcon = TrendingDown;
  protected readonly NeutralIcon = Minus;

  ngOnInit(): void {
    this.kpi$ = this.dashboardApiService.getWorkingCapital().pipe(
      map((data): Kpi => ({
        title: 'dash.widget.kpi_working_capital.title', // Usamos clave de traducción
        value: data.workingCapital.toString(), // CORRECCIÓN: Se envía el número directamente
        comparisonValue: '', // El backend no provee comparación aún
        comparisonPeriod: 'dash.widget.kpi_working_capital.current', // O 'Actual'
        isPositive: data.workingCapital > 0, // Lógica simple de ejemplo
        iconName: 'Wallet',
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