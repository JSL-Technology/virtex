import type { RequiredPermission } from '@virtex/shared/types';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FORMAT_PIPES, FormatService, TranslateModule } from '@virtex/shared/ui-i18n';
import { finalize } from 'rxjs';
import { saveFile } from '../../../../core/files/browser-files';
import { AuthService } from '../../../../core/services/auth';
import { NonePipe } from '../../../../core/http/reads/none.pipe';
import { NotificationService } from '../../../../core/services/notification';
import { ArchiveCounts, FiscalArchiveOverview, FiscalSettingsService } from '../../data/fiscal-settings.service';
import { refreshable } from '../../../../core/http/reads/refreshable';

interface ArchiveYear extends ArchiveCounts {
  year: string;
  months: Array<ArchiveCounts & { month: string }>;
}

/** What opening them one by one takes: the archive holds what was sold and what was bought. */
const NEEDED: readonly RequiredPermission[] = ['invoices:view', 'accounts_payable:view'];

/**
 * The company's own copy of its electronic fiscal documents, a year or a month at a time (R-06).
 *
 * The law has the company keep them for years, wherever they live. This is how it takes them out
 * whole — for its own safekeeping, for an inspection, or before it leaves.
 */
@Component({
  selector: 'vx-fiscal-archive-card',
  standalone: true,
  imports: [NonePipe, TranslateModule, ...FORMAT_PIPES],
  templateUrl: './fiscal-archive-card.component.html',
  styleUrls: ['./fiscal-archive-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FiscalArchiveCardComponent implements OnInit {
  private readonly api = inject(FiscalSettingsService);
  private readonly auth = inject(AuthService);
  private readonly format = inject(FormatService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly archiveRead = refreshable(() => this.api.fiscalArchive());
  /** Null until read, and for whoever may not read it: nothing is shown. */
  protected readonly archive = computed<FiscalArchiveOverview | null>(() => this.archiveRead.value() ?? null);
  /** The years whose months are listed. */
  protected readonly open = signal<ReadonlySet<string>>(new Set());
  /** The period being downloaded: one at a time. */
  protected readonly downloading = signal<string | null>(null);

  protected readonly years = computed<ArchiveYear[]>(() => {
    const years: ArchiveYear[] = [];
    for (const month of this.archive()?.months ?? []) {
      const year = month.month.slice(0, 4);
      if (years.at(-1)?.year !== year) years.push({ year, issued: 0, received: 0, declared: 0, months: [] });
      const last = years[years.length - 1];
      last.months.push(month);
      last.issued += month.issued;
      last.received += month.received;
      last.declared += month.declared;
    }
    return years;
  });

  ngOnInit(): void {
    if (!this.auth.hasPermissions(NEEDED)) return;
    this.archiveRead.load();
  }

  /** The month as a date without a time: `2026-12` is December in every time zone. */
  protected monthName(month: string): string {
    return this.format.date(`${month}-01`, 'monthYear', { dateOnly: true });
  }

  protected toggle(year: string): void {
    this.open.update((open) => {
      const next = new Set(open);
      if (!next.delete(year)) next.add(year);
      return next;
    });
  }

  protected download(period: string): void {
    if (this.downloading()) return;
    this.downloading.set(period);
    this.api
      .downloadFiscalArchive(period)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.downloading.set(null)),
      )
      .subscribe({
        next: (file) => saveFile(file),
        error: (error) => this.notifications.showHttpError(error, 'settings.fiscal.archive.download_failed'),
      });
  }
}
