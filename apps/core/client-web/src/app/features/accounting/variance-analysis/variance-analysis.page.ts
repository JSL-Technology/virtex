import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideAngularModule, ArrowUp, ArrowDown } from 'lucide-angular';

import { TranslateModule, FORMAT_PIPES, accountNameOf, LocaleStore, tenantToday } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { DateRangeValue, VxDateRangeComponent, completeRange } from '../../../shared/components/date';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { NotificationService } from '../../../core/services/notification';
import { BudgetsService, VarianceLine, VarianceReport, isFavourable } from '../data/budgets.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';

/**
 * Actual against budget, per account, over a run of months (audit H-16).
 *
 * This page used to render nothing and say why: no endpoint returned the actuals, and before that
 * it showed five invented rows. It now reads `GET /budgets/variance`, which adds up every monthly
 * budget in the range and the posted amounts of the same accounts in the same days, from the
 * tenant's default book.
 *
 * Two rules kept from before: whether a difference is good news comes from the account's TYPE
 * (over budget on income is good, on expense it is bad) — never from its name — and amounts are
 * money in the ledger's currency.
 *
 * A line's budget is compared with what was posted in the months it budgets; what was posted in the
 * other months of the range has its own column (FINB-21). Adding it to the actual set one month's
 * target against a year of postings.
 */
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
@Component({
  selector: 'app-variance-analysis-page',
  standalone: true,
  imports: [CanOpenDirective, ...VX_SORT, ...VX_FORM_A11Y, RouterLink, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxDateRangeComponent],
  templateUrl: './variance-analysis.page.html',
  styleUrls: ['../../../shared/styles/document-list.scss', './variance-analysis.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VarianceAnalysisPage implements OnInit {
  /** Names kept in several languages, in the language the company's data is shown in. */
  protected readonly locale = inject(LocaleStore);
  private readonly budgets = inject(BudgetsService);
  private readonly notifications = inject(NotificationService);

  /** `?from=YYYY-MM&to=YYYY-MM` — from a budget's own page. */
  readonly from = input<string>();
  readonly to = input<string>();

  protected readonly FavourableIcon = ArrowDown;
  protected readonly UnfavourableIcon = ArrowUp;
  protected readonly favourable = isFavourable;

  readonly report = signal<VarianceReport | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly fromPeriod = signal('');
  readonly toPeriod = signal('');

  readonly lines = computed(() => this.report()?.lines ?? []);
  readonly table = sortable(() => this.lines(), {
    account: (line) => line.accountCode ?? '',
  });
  readonly empty = computed(() => !this.loading() && !this.error() && this.lines().length === 0);
  readonly currency = computed(() => this.report()?.ledger?.currency ?? null);

  ngOnInit(): void {
    //  The year so far, in the company's calendar — not the browser's, nor UTC's (QA R3-M02).
    const thisMonth = tenantToday().slice(0, 7);
    this.fromPeriod.set(this.from() ?? `${thisMonth.slice(0, 4)}-01`);
    this.toPeriod.set(this.to() ?? thisMonth);
    this.load();
  }

  /**
   * The months, once per change. Both are needed and in order: a half-filled or backwards range
   * keeps the report of the last whole one, and the field says what is missing or wrong.
   */
  onPeriodChange(range: DateRangeValue): void {
    const period = completeRange(range);
    if (!period) return;
    this.fromPeriod.set(period.from);
    this.toPeriod.set(period.to);
    this.load();
  }

  load(): void {
    if (!completeRange({ from: this.fromPeriod(), to: this.toPeriod() })) return;
    this.loading.set(true);
    this.error.set(null);
    this.budgets.variance(this.fromPeriod(), this.toPeriod()).subscribe({
      next: (report) => {
        this.report.set(report);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(this.notifications.httpErrorMessage(error, 'budgets.variance.load_failed'));
        this.loading.set(false);
      },
    });
  }

  protected name(line: VarianceLine): string {
    return this.locale.nameOf(line.accountName as Parameters<typeof accountNameOf>[0]);
  }
}
