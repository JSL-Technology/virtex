import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { CounterpartReview, StateToReview, TaxpayersService } from '../../../core/api/taxpayers.service';
import { ErrorHandlerService } from '../../../core/services/error-handler.service';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { TAXPAYER_STATE } from '../../../shared/components/taxpayer-state';

/**
 * The customers or the suppliers of a company the authority does not list as active, all at once: the
 * ones recorded before there was a registry to ask, or that nobody has looked at since (ADR-0034).
 * Opened from their list, for whichever of the two the route says.
 */
@Component({
  selector: 'app-taxpayer-review-page',
  standalone: true,
  imports: [...VX_SORT, RouterLink, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent],
  templateUrl: './taxpayer-review.page.html',
  styleUrls: ['./taxpayer-review.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxpayerReviewPage implements OnInit {
  private readonly api = inject(TaxpayersService);
  private readonly errors = inject(ErrorHandlerService);
  private readonly subject: 'CUSTOMER' | 'SUPPLIER' = inject(ActivatedRoute).snapshot.data['subject'];

  protected readonly states = TAXPAYER_STATE;
  protected readonly titleKey = this.subject === 'CUSTOMER' ? 'taxpayer_registry.review.customers' : 'taxpayer_registry.review.suppliers';
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly review = signal<CounterpartReview | null>(null);
  protected readonly shown = signal<StateToReview | null>(null);

  /** How many records are in each state, in the order of how much they matter. */
  protected readonly counts = computed(() => {
    const counts = this.review()?.counts ?? {};
    return (Object.keys(TAXPAYER_STATE) as Array<keyof typeof TAXPAYER_STATE>)
      .filter((state): state is StateToReview => state !== 'ACTIVE' && !!counts[state])
      .map((state) => ({ state, count: counts[state] as number }));
  });
  protected readonly total = computed(() => this.counts().reduce((sum, { count }) => sum + count, 0));
  protected readonly records = computed(() => (this.review()?.records ?? []).filter(({ state }) => !this.shown() || state === this.shown()));
  protected readonly table = sortable(() => this.records());

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.review(this.subject).subscribe({
      next: (review) => {
        this.review.set(review);
        this.loading.set(false);
      },
      error: (error: HttpErrorResponse) => {
        this.error.set(this.errors.keyFor(error));
        this.loading.set(false);
      },
    });
  }
}
