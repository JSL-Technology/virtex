import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { composeKey, WebhookDeliveryStatus, WebhookDeliveryStatusValue } from '@virtex/shared/types';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { Observable } from 'rxjs';
import { NotificationService } from '../../../../core/services/notification';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { DeliveryAttempt, DeliveryDetail, DeliveryPage, DeliveryView, IntegrationsService, WebhookView } from '../../data/integrations.service';
import { EVENT_LABELS, FAILURE_LABELS } from './integration-labels';
import { refreshable } from '../../../../core/http/reads/refreshable';

const TONES: Record<WebhookDeliveryStatusValue, VxTone> = { PENDING: 'info', DELIVERED: 'ok', FAILED: 'danger' };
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
  protected readonly statuses: WebhookDeliveryStatusValue[] = Object.values(WebhookDeliveryStatus);
  protected readonly k = composeKey;

  protected readonly status = signal<WebhookDeliveryStatusValue | null>(null);
  /** Somebody went on to older ones: the newest are not asked again under them. */
  private readonly further = signal(false);
  protected readonly newestRead = refreshable(() => this.page(null), {
    // The product sends within seconds: while one of these is still on its way, look again.
    again: ({ data }) => !this.further() && this.webhook().status === 'ACTIVE' && data.some(untried) && LOOK_AGAIN_MS,
  });
  /** The pages behind the newest one, in the order they were asked for. */
  private readonly older = signal<readonly DeliveryPage[]>([]);
  protected readonly olderRead = refreshable(() => this.page(this.nextCursor()), {
    answered: (page) => this.older.update((pages) => [...pages, page]),
    refused: (reason) => this.notifications.showHttpError(reason, 'common.load_failed'),
  });
  protected readonly deliveries = computed<DeliveryView[]>(() => {
    const newest = this.newestRead.value();
    return newest ? [newest, ...this.older()].flatMap(({ data }) => data) : [];
  });
  protected readonly nextCursor = computed(() => (this.older().at(-1) ?? this.newestRead.value())?.nextCursor ?? null);

  private readonly opened = signal<string | null>(null);
  private readonly detailRead = refreshable(() => this.api.delivery(this.webhook().id, this.opened() ?? ''), {
    refused: (reason) => {
      this.close();
      this.notifications.showHttpError(reason, 'common.load_failed');
    },
  });
  protected readonly detail = computed<DeliveryDetail | null>(() => this.detailRead.value() ?? null);
  protected readonly busy = signal(false);
  protected readonly anyFailed = computed(() => this.webhook().failed > 0 || this.deliveries().some(({ status }) => status === 'FAILED'));

  ngOnInit(): void {
    this.load();
  }

  /** From the newest. */
  protected load(): void {
    this.further.set(false);
    this.older.set([]);
    this.olderRead.clear();
    this.newestRead.load();
  }

  /** The page after the last one shown. */
  protected loadOlder(): void {
    const newest = this.newestRead.value();
    if (!newest) return;
    this.further.set(true);
    // What is on its way for the newest would move them from under the older ones.
    this.newestRead.set(newest);
    this.olderRead.load();
  }

  private page(cursor: string | null): Observable<DeliveryPage> {
    return this.api.deliveries(this.webhook().id, { status: this.status(), cursor });
  }

  protected filter(status: string): void {
    this.status.set((status || null) as WebhookDeliveryStatusValue | null);
    this.close();
    this.load();
  }

  protected open(delivery: DeliveryView): void {
    if (this.opened() === delivery.id) return this.close();
    this.opened.set(delivery.id);
    this.detailRead.load();
  }

  private close(): void {
    this.opened.set(null);
    this.detailRead.clear();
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
        this.close();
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

/** On its way for the first time, or again at once. */
function untried({ status, nextAttemptAt }: DeliveryView): boolean {
  return status === 'PENDING' && !!nextAttemptAt && Date.parse(nextAttemptAt) <= Date.now() + LOOK_AGAIN_MS;
}
