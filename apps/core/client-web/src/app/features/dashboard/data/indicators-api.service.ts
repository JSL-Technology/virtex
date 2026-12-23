import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type {
  BreakdownSlice, BudgetVsActualPoint, CashFlowWaterfall, DashboardAlert, DashboardSummary, FinancialKpis, InvoiceStatusSlice, LowStockItem,
  ReceivablesAgeingRung, TrendPoint,
} from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';

/** The company's own figures, already added up by the server. All of them ask for `dashboard:view`. */
@Injectable({ providedIn: 'root' })
export class IndicatorsApiService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/dashboard`;

  summary = () => this.http.get<DashboardSummary>(`${this.url}/summary`);
  financialKpis = () => this.http.get<FinancialKpis>(`${this.url}/financial-kpis`);
  budgetVsActual = () => this.http.get<BudgetVsActualPoint[]>(`${this.url}/budget-vs-actual`);
  cashFlow = () => this.http.get<CashFlowWaterfall>(`${this.url}/consolidated-cash-flow-waterfall`);
  salesTrend = () => this.http.get<TrendPoint[]>(`${this.url}/sales-trend`);
  expenses = () => this.http.get<BreakdownSlice[]>(`${this.url}/expense-breakdown`);
  receivablesAgeing = () => this.http.get<ReceivablesAgeingRung[]>(`${this.url}/receivables-ageing`);
  invoiceStatus = () => this.http.get<InvoiceStatusSlice[]>(`${this.url}/invoice-status`);
  topProducts = () => this.http.get<BreakdownSlice[]>(`${this.url}/top-products`);
  lowStock = () => this.http.get<LowStockItem[]>(`${this.url}/low-stock`);
  alerts = () => this.http.get<DashboardAlert[]>(`${this.url}/alerts`);
}
