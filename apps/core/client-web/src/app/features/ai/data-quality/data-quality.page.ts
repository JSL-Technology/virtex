import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideAngularModule, ScanSearch } from 'lucide-angular';
import { FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { composeKey, DUPLICATE_STATUSES, DuplicateDecision, DuplicateEntityType, DuplicateStatus } from '@virtex/shared/types';
import { NotificationService } from '../../../core/services/notification';
import { ListShellComponent } from '../../../shared/components/gestures';
import { DataQualityApiService, DuplicateList, DuplicateSuggestion } from './data-quality.service';
import { RecordLinkDirective } from '../../../shared/components/record-link';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { refreshable } from '../../../core/http/reads/refreshable';

/**
 * Master data › Data quality: customers, suppliers and products that are probably entered twice.
 *
 * Each pair says why it was proposed (the same tax id, e-mail, phone, barcode or code, or a very
 * similar name) and is decided by a person: the same record, or two different ones. A decision is
 * kept, so a pair once dismissed is never proposed again. Nothing is merged from here — the two
 * records are opened side by side and merged, if at all, by whoever owns them.
 *
 * Only the record types the person may read appear; deciding needs their edit permission.
 */
@Component({
  selector: 'app-data-quality-page',
  standalone: true,
  imports: [VxEmptyStateComponent, RecordLinkDirective, TranslatePipe, LucideAngularModule, ...FORMAT_PIPES, ListShellComponent],
  templateUrl: './data-quality.page.html',
  styleUrl: './data-quality.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DataQualityPage implements OnInit {
  private readonly api = inject(DataQualityApiService);
  private readonly notifications = inject(NotificationService);

  protected readonly ScanIcon = ScanSearch;
  protected readonly k = composeKey;
  protected readonly statuses: readonly DuplicateStatus[] = DUPLICATE_STATUSES;

  protected readonly dataRead = refreshable(() => this.api.list({ type: this.type(), status: this.status(), limit: 100 }), {
    failed: 'ai.data_quality.load_failed',
  });
  readonly data = computed<DuplicateList | null>(() => this.dataRead.value() ?? null);
  readonly scanning = signal(false);
  readonly type = signal<DuplicateEntityType | null>(null);
  readonly status = signal<DuplicateStatus>('OPEN');

  /** The types this person may read, as the server counted them. */
  readonly types = computed(() => Object.keys(this.data()?.counts ?? {}) as DuplicateEntityType[]);

  /** Looking for new pairs serves whoever can decide something about them, and nobody else. */
  readonly canScan = computed(() => (this.data()?.decidable.length ?? 0) > 0);

  ngOnInit(): void {
    this.dataRead.load();
  }

  setType(type: DuplicateEntityType | null): void {
    this.type.set(type);
    this.dataRead.load();
  }

  setStatus(status: DuplicateStatus): void {
    this.status.set(status);
    this.dataRead.load();
  }

  canDecide(item: DuplicateSuggestion): boolean {
    return this.data()?.decidable.includes(item.entityType) ?? false;
  }

  scan(): void {
    this.scanning.set(true);
    this.api.scan().subscribe({
      next: (summary) => {
        this.scanning.set(false);
        const added = Object.values(summary).reduce((sum, row) => sum + row.added, 0);
        this.notifications.showSuccess('ai.data_quality.scanned', { count: added });
        this.dataRead.load();
      },
      error: (error) => {
        this.scanning.set(false);
        this.notifications.showHttpError(error, 'ai.data_quality.scan_failed');
      },
    });
  }

  decide(item: DuplicateSuggestion, decision: DuplicateDecision): void {
    this.api.decide(item.id, decision).subscribe({
      next: () => this.dataRead.load(),
      error: (error) => this.notifications.showHttpError(error, 'ai.data_quality.decide_failed'),
    });
  }
}
