import { Controller, Get, Query } from '@nestjs/common';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { DashboardService } from './dashboard.service';
import { DashboardChartsService } from './dashboard-charts.service';
import { ChartWindowDto } from './dto/chart-window.dto';
import { CashFlowWaterfallDto } from './dto/cash-flow-waterfall.dto';
import { ApiOkResponse } from '@nestjs/swagger';
import type { FinancialKpis } from '@virtex/shared/types';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';

@InModule('reportes')
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboardService: DashboardService,
    /**
     * The series behind the charts. Every one of them used to be a literal in the browser bundle —
     * the same seven months of sales for every customer of the product.
     */
    private readonly charts: DashboardChartsService,
  ) {}

  @Get('summary')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  summary(@CurrentUser() user: AuthenticatedUser) {
    return this.charts.summary(user.organizationId);
  }

  @Get('sales-trend')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  salesTrend(@CurrentUser() user: AuthenticatedUser, @Query() query: ChartWindowDto) {
    return this.charts.salesTrend(user.organizationId, query.months ?? 12);
  }

  @Get('expense-breakdown')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  expenseBreakdown(@CurrentUser() user: AuthenticatedUser, @Query() query: ChartWindowDto) {
    return this.charts.expenseBreakdown(user.organizationId, query.months ?? 12, query.limit ?? 8);
  }

  @Get('budget-vs-actual')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  budgetVsActual(@CurrentUser() user: AuthenticatedUser, @Query() query: ChartWindowDto) {
    return this.charts.budgetVsActual(user.organizationId, query.months ?? 12);
  }

  @Get('invoice-status')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  invoiceStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.charts.invoiceStatusMix(user.organizationId);
  }

  @Get('receivables-ageing')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  receivablesAgeing(@CurrentUser() user: AuthenticatedUser) {
    return this.charts.receivablesAgeing(user.organizationId);
  }

  @Get('top-products')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  topProducts(@CurrentUser() user: AuthenticatedUser, @Query() query: ChartWindowDto) {
    return this.charts.topProducts(user.organizationId, query.months ?? 12, query.limit ?? 5);
  }

  @Get('low-stock')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  lowStock(@CurrentUser() user: AuthenticatedUser, @Query() query: ChartWindowDto) {
    return this.charts.lowStock(user.organizationId, query.limit ?? 10);
  }

  @Get('alerts')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  alerts(@CurrentUser() user: AuthenticatedUser) {
    return this.charts.alerts(user.organizationId);
  }

  /** The nine financial indicators, from one reading of the ledger. */
  @Get('financial-kpis')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  financialKpis(@CurrentUser() user: AuthenticatedUser): Promise<FinancialKpis> {
    return this.dashboardService.getFinancialKpis(user.organizationId);
  }

  @Get('consolidated-cash-flow-waterfall')
  @HasPermission(PERMISSIONS.DASHBOARD_VIEW)
  @ApiOkResponse({ type: CashFlowWaterfallDto })
  getConsolidatedCashFlowWaterfall(@CurrentUser() user: AuthenticatedUser): Promise<CashFlowWaterfallDto> {
    return this.dashboardService.getConsolidatedCashFlowWaterfall(user.organizationId);
  }
}
