import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { composeKey } from '@virtex/shared/types';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { Observable } from 'rxjs';
import { AuthService } from '../../../../core/services/auth';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationService } from '../../../../core/services/notification';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { IntegrationsService, WebhookView } from '../../data/integrations.service';
import { EVENT_LABELS } from './integration-labels';
import { WebhookAct, WebhookDialogComponent } from './webhook-dialog.component';
import { WebhookLogDialogComponent } from './webhook-log-dialog.component';

const TONES: Record<WebhookView['status'], VxTone> = { ACTIVE: 'ok', PAUSED: 'neutral', DISABLED: 'danger' };

/**
 * Where the company's other programs are told of what happens (R-16): what each address hears, how
 * its deliveries are going, and what to do when they are not.
 */
@Component({
  selector: 'vx-webhooks-card',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxBadgeComponent, WebhookDialogComponent, WebhookLogDialogComponent],
  templateUrl: './webhooks-card.component.html',
  styleUrls: ['./integrations-ui.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebhooksCardComponent implements OnInit {
  private readonly api = inject(IntegrationsService);
  private readonly dialog = inject(DialogService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  /** Nothing is drawn for whoever may not manage integrations. */
  protected readonly allowed = inject(AuthService).hasPermissions(['integrations:manage']);
  protected readonly eventLabels = EVENT_LABELS;
  protected readonly tones = TONES;
  protected readonly k = composeKey;

  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly webhooks = signal<WebhookView[]>([]);
  protected readonly busy = signal<string | null>(null);
  protected readonly editing = signal<{ act: WebhookAct; webhook: WebhookView | null } | null>(null);
  protected readonly reading = signal<WebhookView | null>(null);

  ngOnInit(): void {
    if (this.allowed) this.load();
  }

  protected load(): void {
    this.api
      .webhooks()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (webhooks) => {
          this.webhooks.set(webhooks);
          this.state.set('ready');
        },
        error: () => this.state.set('failed'),
      });
  }

  /** Sends a message that means nothing and opens the log, where it can be seen to arrive. */
  protected test(webhook: WebhookView): void {
    this.run(webhook, this.api.testWebhook(webhook.id), 'settings.integrations.webhooks.test_failed', () => this.reading.set(webhook));
  }

  protected pause(webhook: WebhookView): void {
    this.run(webhook, this.api.pauseWebhook(webhook.id), 'settings.integrations.webhooks.pause_failed', () =>
      this.notifications.showSuccess('settings.integrations.webhooks.paused', { name: webhook.name }),
    );
  }

  protected resume(webhook: WebhookView): void {
    this.run(webhook, this.api.resumeWebhook(webhook.id), 'settings.integrations.webhooks.resume_failed', () =>
      this.notifications.showSuccess('settings.integrations.webhooks.resumed', { name: webhook.name }),
    );
  }

  protected async remove(webhook: WebhookView): Promise<void> {
    const confirmed = await this.dialog.confirm({
      title: 'settings.integrations.webhooks.remove_title',
      message: 'settings.integrations.webhooks.remove_message',
      messageParams: { name: webhook.name },
      confirmText: 'common.delete',
      variant: 'danger',
    });
    if (!confirmed) return;
    this.run(webhook, this.api.removeWebhook(webhook.id), 'settings.integrations.webhooks.remove_failed', () =>
      this.notifications.showSuccess('settings.integrations.webhooks.removed', { name: webhook.name }),
    );
  }

  protected closeLog(): void {
    this.reading.set(null);
    this.load();
  }

  private run(webhook: WebhookView, request: Observable<unknown>, failedKey: string, done: () => void): void {
    this.busy.set(webhook.id);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(null);
        done();
        this.load();
      },
      error: (error) => {
        this.busy.set(null);
        this.notifications.showHttpError(error, failedKey);
        this.load();
      },
    });
  }
}
