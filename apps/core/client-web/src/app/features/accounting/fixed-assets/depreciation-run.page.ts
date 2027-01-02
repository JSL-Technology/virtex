import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { previousIsoMonth } from '@virtex/shared/types';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { TranslateModule, FORMAT_PIPES, tenantToday } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxAmountComponent } from '../../../shared/components/amount';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { DialogService } from '../../../core/services/dialog.service';
import { NotificationService } from '../../../core/services/notification';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { DepreciationRunResult, FixedAssetsService } from '../data/fixed-assets.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';

/**
 * The month that just ended on the company's calendar: what a run is usually for. The browser's
 * month offered, from a reader ahead of the company, a month the company was still in (F-45).
 */
export function previousMonth(today: string = tenantToday()): string {
  return previousIsoMonth(today);
}

/**
 * Running depreciation (audit H-21): pick the month, see what each asset is due — every month it
 * is behind, not only this one — and post it as one entry. It runs on its own on the first of each
 * month and at each period close; this is for running it now, or catching up an asset registered
 * late. Running it twice charges nothing twice. A month that has not ended can be previewed — what
 * it will charge — but not posted (FINB-13).
 */
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
@Component({
  selector: 'app-depreciation-run-page',
  standalone: true,
  imports: [CanOpenDirective, FormsModule, ...VX_FORM_A11Y, RouterLink, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxAmountComponent, HasPermissionDirective],
  templateUrl: './depreciation-run.page.html',
  styleUrls: ['../../../shared/styles/document-list.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DepreciationRunPage implements OnInit {
  private readonly assets = inject(FixedAssetsService);
  private readonly dialog = inject(DialogService);
  private readonly notifications = inject(NotificationService);
  private readonly organization = inject(ActiveOrganizationService);

  /** `?period=`: the month to open on — the one being closed, from the close's checklist. */
  readonly period = input<string | undefined>();
  /** The month on screen: the one asked for, else the previous one. */
  readonly month = signal(previousMonth());
  readonly preview = signal<DepreciationRunResult | null>(null);
  /** The run just posted, kept on screen with a link to its entry. */
  readonly posted = signal<DepreciationRunResult | null>(null);
  readonly loading = signal(true);
  readonly running = signal(false);
  readonly error = signal<string | null>(null);

  readonly rows = computed(() => this.preview()?.assets ?? []);
  /** What the tax books are due: recorded by the run, posted nowhere (FINB-16). */
  readonly taxRows = computed(() => this.preview()?.tax?.assets ?? []);
  /** A revalued asset's months realize its surplus to retained earnings (IAS 16.41): the column shows when any does. */
  readonly realizesSurplus = computed(() => (this.preview()?.surplusTransfer ?? 0) > 0);
  /** Why the month on screen cannot be posted yet — it has not ended — or null. */
  readonly notPostable = computed(() => {
    const preview = this.preview();
    return preview && !preview.postable ? preview.notPostable : null;
  });
  // A month only the tax books are due is run too: the run records it.
  readonly canPost = computed(() => !this.running() && (this.rows().length > 0 || this.taxRows().length > 0) && this.preview()?.postable === true);
  readonly empty = computed(
    () => !this.loading() && !this.error() && this.rows().length === 0 && this.taxRows().length === 0 && !this.preview()?.skipped.length,
  );

  ngOnInit(): void {
    const requested = this.period();
    if (requested && /^\d{4}-(0[1-9]|1[0-2])$/.test(requested)) this.month.set(requested);
    this.load();
  }

  load(): void {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(this.month())) return;
    this.loading.set(true);
    this.error.set(null);
    this.assets.previewDepreciation(this.month()).subscribe({
      next: (preview) => {
        this.preview.set(preview);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(this.notifications.httpErrorMessage(error, 'fixed_assets.run.load_failed'));
        this.loading.set(false);
      },
    });
  }

  setPeriod(period: string): void {
    this.month.set(period);
    this.posted.set(null);
    this.load();
  }

  async run(): Promise<void> {
    const preview = this.preview();
    if (!preview || !this.canPost()) return;
    const taxTotal = preview.tax?.total ?? 0;
    // What the run posts, and what it records in the tax books alone.
    const message =
      preview.assets.length === 0 ? 'fixed_assets.run.confirm_tax_only_message' : taxTotal > 0 ? 'fixed_assets.run.confirm_message_with_tax' : 'fixed_assets.run.confirm_message';
    const confirmed = await this.dialog.confirm({
      title: 'fixed_assets.run.confirm_title',
      message,
      messageParams: { count: preview.assets.length, total: preview.total, period: this.month(), taxTotal, taxCount: preview.tax?.assets.length ?? 0 },
      confirmText: 'fixed_assets.run.post',
    });
    if (!confirmed) return;
    this.running.set(true);
    this.assets.runDepreciation(this.month()).subscribe({
      next: (result) => {
        this.running.set(false);
        this.posted.set(result);
        if (result.assets.length === 0 && (result.tax?.assets.length ?? 0) > 0) {
          this.notifications.showSuccess('fixed_assets.run.posted_tax_only', { count: result.tax.assets.length });
        } else {
          this.notifications.showSuccess('fixed_assets.run.posted', { count: result.assets.length });
        }
        this.load();
      },
      error: (error: unknown) => {
        this.running.set(false);
        this.notifications.showHttpError(error, 'fixed_assets.run.failed');
      },
    });
  }

  entryLink(entryId: string | null): string | null {
    return entryId ? this.organization.urlFor(`/accounting/journal-entries/${entryId}/edit`) : null;
  }
}
