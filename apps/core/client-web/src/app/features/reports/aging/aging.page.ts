import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import { LucideAngularModule, RefreshCw } from 'lucide-angular';
import { ActivatedRoute } from '@angular/router';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { AgingReport, AgingService } from '../../../core/api/aging.service';
import { toIsoDate } from '../financial-statements/report-period';
import { VxAmountComponent } from '../../../shared/components/amount';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { toCents } from '@virtex/shared/money';
import { PageShellComponent } from '../../../shared/components/gestures';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';

export type AgingSide = 'payables' | 'receivables';

/**
 * Ageing of open balances, by counterparty and by how overdue.
 *
 * Neither side of the product had this report. It is what a treasurer opens to decide what to pay
 * next, what a collections clerk works from, and what an auditor asks for to substantiate the
 * receivable and payable balances on the balance sheet.
 *
 * One component serves both sides: the ladder, the arithmetic and the layout are identical, and
 * the only differences are which endpoint to call and whether the column says supplier or customer.
 * Two copies of this would drift.
 */
@Component({
  selector: 'app-aging-page',
  standalone: true,
  imports: [PageShellComponent, VxEmptyStateComponent, ...VX_SORT, CommonModule, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, VxAmountComponent, VxDateFieldComponent, FormsModule, ...VX_FORM_A11Y, VxBranchPickerComponent],
  templateUrl: './aging.page.html',
  styleUrls: ['./aging.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AgingPage {
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.report()?.rows, {}, undefined, (row, key: string) =>
    key.startsWith('bucket:') ? this.bucketAmount(row.buckets, key.slice(7)) : (row as unknown as Record<string, unknown>)[key],
  );
  private readonly api = inject(AgingService);

  /**
   * Which side of the ledger, from the route's own data.
   *
   * Read here rather than declared as a routed `input()`: the application does not enable
   * `withComponentInputBinding`, so a required input bound from route data would never be set and
   * the page would throw on its first read. Turning that on globally to serve one component would
   * change how every route in the product receives its parameters.
   */
  readonly side: AgingSide =
    (inject(ActivatedRoute).snapshot.data['side'] as AgingSide | undefined) ?? 'receivables';

  protected readonly RefreshIcon = RefreshCw;

  readonly asOfDate = signal(toIsoDate(new Date()));
  /** Empty: every branch the reader may see. */
  readonly branchFilter = signal<string | null>(null);
  readonly report = signal<AgingReport | null>(null);
  readonly loading = signal(true);
  readonly failed = signal(false);

  readonly titleKey =
    this.side === 'payables' ? 'reports.aging.accounts_payable_ageing' : 'reports.aging.accounts_receivable_ageing';

  readonly partyKey =
    this.side === 'payables' ? 'reports.aging.supplier' : 'reports.aging.customer';

  /**
   * The bucket labels the server sent, as catalogue keys.
   *
   * The labels are `'1-30'`, `'31-60'`, `'61-90'`, `'90+'` — stable identifiers, not sentences —
   * so the reader's language decides how they are spelled.
   */
  readonly bucketKeys = computed(() => {
    const buckets = this.report()?.totals.buckets ?? [];
    return buckets.map((bucket) => ({
      label: bucket.label,
      key: BUCKET_KEYS[bucket.label] ?? bucket.label,
    }));
  });

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    const request =
      this.side === 'payables'
        ? this.api.payables(this.asOfDate(), this.branchFilter())
        : this.api.receivables(this.asOfDate(), this.branchFilter());

    request.subscribe({
      next: (report) => {
        this.report.set(report);
        this.loading.set(false);
      },
      error: () => {
        this.report.set(null);
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  onBranchChange(branchId: string | null): void {
    this.branchFilter.set(branchId);
    this.load();
  }

  onDateChange(value: string): void {
    if (!value) return;
    this.asOfDate.set(value);
    this.load();
  }

  bucketAmount(buckets: { label: string; amount: number }[], label: string): number {
    return buckets.find((bucket) => bucket.label === label)?.amount ?? 0;
  }

  /**
   * Whether the subledger agrees with its control account.
   *
   * Compared in cents rather than against `=== 0`: both figures are sums of rounded amounts, and a
   * report that flags a one-cent binary-representation artefact as an unreconciled difference gets
   * ignored, which defeats the point of showing it.
   */
  readonly tiesOut = computed(() => {
    const report = this.report();
    return report ? toCents(report.controlAccountDifference) === 0 : true;
  });
}

const BUCKET_KEYS: Record<string, string> = {
  '1-30': 'reports.aging.30_days',
  '31-60': 'reports.aging.31_60_days',
  '61-90': 'reports.aging.61_90_days',
  '90+': 'reports.aging.over_90_days',
};
