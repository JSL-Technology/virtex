import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { composeKey } from '@virtex/shared/types';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { Observable, interval } from 'rxjs';
import { NotificationService } from '../../../../core/services/notification';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { DeliveryAttempt, DeliveryDetail, DeliveryStatus, DeliveryView, IntegrationsService, WebhookView } from '../../data/integrations.service';
import { EVENT_LABELS, FAILURE_LABELS } from './integration-labels';

const TONES: Record<DeliveryStatus, VxTone> = { PENDING: 'info', DELIVERED: 'ok', FAILED: 'danger' };
/** The product sends within five seconds: until what is new has been tried, the list looks again. */
const LOOK_AGAIN_MS = 3_000;

/**
 * What was sent to an address and what its server answered (R-16): the first thing an integrator
 * asks for when something did not arrive, and where it is sent again.
 */
@Component({
  selector: 'vx-webhook-log-dialog',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxBadgeComponent, VxDialogComponent],
  templateUrl: './webhook-log-dialog.component.html',
  styleUrls: ['./integrations-ui.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebhookLogDialogComponent implements OnInit {
  private readonly api = inject(IntegrationsService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  readonly webhook = input.required<WebhookView>();
  readonly dismissed = output<void>();

  protected readonly tones = TONES;
  protected readonly statuses: DeliveryStatus[] = ['PENDING', 'DELIVERED', 'FAILED'];
  protected readonly k = composeKey;

  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly status = signal<DeliveryStatus | null>(null);
  protected readonly deliveries = signal<DeliveryView[]>([]);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly detail = signal<DeliveryDetail | null>(null);
  protected readonly busy = signal(false);
  protected readonly anyFailed = computed(() => this.webhook().failed > 0 || this.deliveries().some(({ status }) => status === 'FAILED'));

  ngOnInit(): void {
    this.load();
    interval(LOOK_AGAIN_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        // Only the first page, and only while something on it has yet to be tried: never under a reader.
        if (this.webhook().status === 'ACTIVE' && this.deliveries().length <= PAGE && this.deliveries().some(untried)) this.load();
      });
  }

  /** From the newest; with `more`, the page after the last one shown. */
  protected load(more = false): void {
    this.api
      .deliveries(this.webhook().id, { status: this.status(), cursor: more ? this.nextCursor() : null })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => {
          this.deliveries.update((shown) => (more ? [...shown, ...page.data] : page.data));
          this.nextCursor.set(page.nextCursor);
          this.state.set('ready');
        },
        error: () => this.state.set('failed'),
      });
  }

  protected filter(status: string): void {
    this.status.set((status || null) as DeliveryStatus | null);
    this.detail.set(null);
    this.load();
  }

  protected open(delivery: DeliveryView): void {
    if (this.detail()?.id === delivery.id) {
      this.detail.set(null);
      return;
    }
    this.api
      .delivery(this.webhook().id, delivery.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (detail) => this.detail.set(detail),
        error: (error) => this.notifications.showHttpError(error, 'common.load_failed'),
      });
  }

  protected resend(delivery: DeliveryView): void {
    this.again(this.api.resend(this.webhook().id, delivery.id));
  }

  protected resendFailed(): void {
    this.again(this.api.resendFailed(this.webhook().id));
  }

  protected eventLabel(type: string): string {
    return (EVENT_LABELS as Record<string, string>)[type] ?? 'settings.integrations.event.other';
  }

  /** What came of an attempt when there was no answer: why, in words. */
  protected failureLabel(attempt: DeliveryAttempt): string {
    return attempt.failure ? FAILURE_LABELS[attempt.failure] : 'settings.integrations.failure.connection_failed';
  }

  protected messageOf(detail: DeliveryDetail): string {
    return JSON.stringify(detail.message, null, 2);
  }

  private again(request: Observable<unknown>): void {
    this.busy.set(true);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(false);
        this.detail.set(null);
        this.notifications.showSuccess(
          this.webhook().status === 'ACTIVE' ? 'settings.integrations.webhooks.resent' : 'settings.integrations.webhooks.resent_when_resumed',
        );
        this.load();
      },
      error: (error) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'settings.integrations.webhooks.resend_failed');
      },
    });
  }
}

/** The server's page. */
const PAGE = 50;

/** On its way for the first time, or again at once. */
function untried({ status, nextAttemptAt }: DeliveryView): boolean {
  return status === 'PENDING' && !!nextAttemptAt && Date.parse(nextAttemptAt) <= Date.now() + LOOK_AGAIN_MS;
}
