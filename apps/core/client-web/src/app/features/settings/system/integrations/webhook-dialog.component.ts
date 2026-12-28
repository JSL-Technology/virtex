import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { isHttpsAddress } from '@virtex/shared/formats';
import { CREDENTIAL_OVERLAP_HOURS, INTEGRATION_EVENTS, INTEGRATION_EVENT_TYPES, IntegrationEventType } from '@virtex/shared/types';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { Observable, map } from 'rxjs';
import { AuthService } from '../../../../core/services/auth';
import { NotificationService } from '../../../../core/services/notification';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { IntegrationsService, WebhookView } from '../../data/integrations.service';
import { EVENT_LABELS, OVERLAP_LABELS } from './integration-labels';
import { IssuedSecretComponent } from './issued-secret.component';

const NAME = { min: 3, max: 80 };
const MAX_URL = 512;
/** The server's reasons to refuse an address, which belong under the address and not in a passing notice. */
const URL_PROBLEM = 'integrations.webhook_url.';

export type WebhookAct = 'create' | 'edit' | 'rotate';

/**
 * Adds an address the company is told at, changes it, or replaces its secret (R-16).
 *
 * The secret is shown once and the dialog closes only by saying it was kept, as with a key.
 */
@Component({
  selector: 'vx-webhook-dialog',
  standalone: true,
  imports: [TranslateModule, VxDialogComponent, IssuedSecretComponent],
  templateUrl: './webhook-dialog.component.html',
  styleUrls: ['./integrations-ui.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebhookDialogComponent implements OnInit {
  private readonly api = inject(IntegrationsService);
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  readonly act = input.required<WebhookAct>();
  /** The one being changed; null when creating. */
  readonly webhook = input<WebhookView | null>(null);
  readonly saved = output<void>();
  readonly dismissed = output<void>();

  protected readonly eventLabels = EVENT_LABELS;
  protected readonly overlapLabels = OVERLAP_LABELS;
  protected readonly overlaps = CREDENTIAL_OVERLAP_HOURS;
  protected readonly maxName = NAME.max;
  protected readonly maxUrl = MAX_URL;
  protected readonly events = INTEGRATION_EVENT_TYPES.map((type) => ({ type, held: this.auth.hasPermissions([INTEGRATION_EVENTS[type]]) }));

  protected readonly name = signal('');
  protected readonly url = signal('');
  protected readonly chosen = signal<IntegrationEventType[]>([]);
  protected readonly overlap = signal<number>(24);
  protected readonly checked = signal(false);
  protected readonly busy = signal(false);
  protected readonly secret = signal<string | null>(null);
  /** What the server found wrong with the address, until it is edited. */
  protected readonly urlProblem = signal<string | null>(null);

  protected readonly nameMissing = computed(() => this.name().trim().length < NAME.min);
  /** Already explained by the server, or plainly not an address it would take. */
  protected readonly urlError = computed(() => {
    if (this.urlProblem()) return this.urlProblem();
    return this.checked() && !isHttpsAddress(this.url().trim()) ? 'settings.integrations.webhooks.url_required' : null;
  });
  protected readonly title = computed(() => {
    if (this.secret()) return 'settings.integrations.webhooks.issued_title';
    return TITLES[this.act()];
  });

  ngOnInit(): void {
    const webhook = this.webhook();
    if (!webhook) return;
    this.name.set(webhook.name);
    this.url.set(webhook.url);
    this.chosen.set([...webhook.events]);
  }

  protected toggle(type: IntegrationEventType): void {
    this.chosen.update((chosen) => (chosen.includes(type) ? chosen.filter((one) => one !== type) : [...chosen, type]));
  }

  protected writeUrl(value: string): void {
    this.url.set(value);
    this.urlProblem.set(null);
  }

  protected confirm(): void {
    if (this.busy()) return;
    this.checked.set(true);
    if (this.act() !== 'rotate' && (this.nameMissing() || this.urlError() || !this.chosen().length)) return;
    this.busy.set(true);
    this.request()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (secret) => {
          this.busy.set(false);
          this.saved.emit();
          if (secret) {
            this.secret.set(secret);
            return;
          }
          this.notifications.showSuccess('settings.integrations.webhooks.saved', { name: this.name().trim() });
          this.dismissed.emit();
        },
        error: (error) => {
          this.busy.set(false);
          const key = error instanceof HttpErrorResponse ? String(error.error?.messageKey ?? '') : '';
          if (key.startsWith(URL_PROBLEM)) this.urlProblem.set(key);
          else this.notifications.showHttpError(error, 'settings.integrations.webhooks.save_failed');
        },
      });
  }

  /** The new secret, when the act issues one. */
  private request(): Observable<string | null> {
    const webhook = this.webhook();
    const form = { name: this.name().trim(), url: this.url().trim(), events: this.chosen() };
    if (!webhook) return this.api.createWebhook(form).pipe(map(({ secret }) => secret));
    return this.act() === 'rotate'
      ? this.api.rotateWebhookSecret(webhook, this.overlap()).pipe(map(({ secret }) => secret))
      : this.api.updateWebhook(webhook.id, form).pipe(map(() => null));
  }
}

const TITLES: Record<WebhookAct, string> = {
  create: 'settings.integrations.webhooks.new',
  edit: 'settings.integrations.webhooks.edit_title',
  rotate: 'settings.integrations.webhooks.rotate_title',
};
