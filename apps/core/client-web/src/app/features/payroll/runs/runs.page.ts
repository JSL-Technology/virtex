import { DocumentIntentService } from '../../../core/navigation/document-intent.service';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { LucideAngularModule, Plus, RotateCw } from 'lucide-angular';
import { ListShellComponent } from '../../../shared/components/gestures';
import { isIsoMonth, monthOf, monthOfDate, monthPartsOf, shiftMonth, type IsoMonth } from '@virtex/shared/formats';
import { TranslateModule, FORMAT_PIPES, tenantToday } from '@virtex/shared/ui-i18n';
import type { PayrollRunStatusValue, PayrollRunTypeValue } from '@virtex/shared/types';
import { NotificationService } from '../../../core/services/notification';
import { PayrollRun, PayrollService } from '../../../core/api/payroll.service';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { AuthService } from '../../../core/services/auth';
import { rowSections } from '../../../shared/components/action-bar';
import { payrollRunActions } from '../data/payroll-run.actions';
import { refreshable } from '../../../core/http/reads/refreshable';

/**
 * Lo que significa cada estado de una nómina, no de qué color se pinta.
 *
 * Era una tabla de nombres de clase CSS, y esos nombres —`status-sent`, `status-rejected`— venían
 * de una hoja de estilos de otra pantalla: una nómina pagada no se «envía» a nadie. El tono dice
 * la idea y `vx-badge` decide el color una sola vez para todo el producto.
 */
const STATUS_TONE: Record<PayrollRunStatusValue, VxTone> = {
  DRAFT: 'draft',
  CALCULATED: 'warning',
  APPROVED: 'info',
  PAID: 'ok',
  CANCELLED: 'danger',
};

/**
 * Payroll runs.
 *
 * ## What existed
 *
 * Twenty-two payroll endpoints and no screen. The run lifecycle, the variable inputs, the payslips,
 * the concept catalogue, the statutory parameters and the three TSS filings were all live and all
 * unreachable: the product's only HR page was a placeholder with a heading and a sentence. A tenant
 * could pay their staff through this software only by writing HTTP requests.
 */
@Component({
  selector: 'app-payroll-runs-page',
  standalone: true,
  imports: [...VX_CONTEXT_MENU, RowLinkDirective, ...VX_SORT, CanOpenDirective, CommonModule, RouterLink, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent],
  templateUrl: './runs.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PayrollRunsPage {
  private readonly menuIntents = inject(DocumentIntentService);
  private readonly menuAuth = inject(AuthService);

  readonly runsMenu: ListMenuConfig<PayrollRun> = {
    resource: 'payroll-runs',
    relationshipMapType: 'PAYROLL_RUN',
    row: (ctx) => {
      const run = ctx.entity as PayrollRun;
      const path = `/payroll/runs/${run.id}`;
      const viewerId = this.menuAuth.currentUser()?.id ?? null;
      return [
        ...rowSections(payrollRunActions(run, viewerId, (action) => this.menuIntents.request(path, action))),
        { id: 'list', items: [{ id: 'refresh', label: 'actions.refresh', icon: RotateCw, run: () => this.runsRead.load() }] },
      ];
    },
  };

  private readonly translate = inject(TranslateService);
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.runs(), { period: (run) => run.periodStart, runType: (run) => this.translate.instant('payroll.runs.type_label.' + run.runType), status: (run) => this.translate.instant('payroll.runs.status_label.' + run.status) });
  private readonly payroll = inject(PayrollService);
  private readonly router = inject(Router);
  private readonly notifications = inject(NotificationService);

  protected readonly AddIcon = Plus;

  protected readonly runsRead = refreshable(() => this.payroll.listRuns());
  readonly runs = computed<PayrollRun[]>(() => this.runsRead.value()?.rows ?? []);
  readonly creating = signal(false);
  readonly busy = signal(false);

  // A new run defaults to the month just ended, which is the one being paid.
  readonly newPeriod = signal<IsoMonth>(shiftMonth(monthOfDate(tenantToday()), -1));
  readonly newType = signal<PayrollRunTypeValue>('REGULAR');

  readonly isEmpty = computed(() => !this.runsRead.loading() && this.runs().length === 0);

  constructor() {
    this.runsRead.load();
  }

  create(): void {
    const period = this.newPeriod();
    if (!isIsoMonth(period)) {
      this.notifications.showError('payroll.runs.month_invalid');
      return;
    }
    const { year, month } = monthPartsOf(period);
    this.busy.set(true);
    this.payroll
      .createRun({
        periodYear: year,
        periodMonth: month,
        runType: this.newType(),
      })
      .subscribe({
        next: (run) => {
          this.busy.set(false);
          this.creating.set(false);
          void this.router.navigate(['/payroll/runs', run.id]);
        },
        error: (error: unknown) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'payroll.runs.create_failed');
        },
      });
  }

  statusTone(status: PayrollRunStatusValue): VxTone {
    return STATUS_TONE[status] ?? 'neutral';
  }

  /** `2026-09`. The period, not the pay date: two runs can pay on the same day. */
  periodOf(run: PayrollRun): string {
    return monthOf(run.periodYear, run.periodMonth);
  }
}
