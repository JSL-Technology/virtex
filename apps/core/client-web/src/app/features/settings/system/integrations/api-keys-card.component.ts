import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { API_KEY_EXPIRY_NOTICE_DAYS, composeKey } from '@virtex/shared/types';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../../core/services/auth';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationService } from '../../../../core/services/notification';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { ApiKeyView, IntegrationsService } from '../../data/integrations.service';
import { ApiKeyDialogComponent } from './api-key-dialog.component';
import { SCOPE_LABELS } from './integration-labels';

const TONES: Record<ApiKeyView['status'], VxTone> = { ACTIVE: 'ok', OWNER_WITHOUT_ACCESS: 'danger', EXPIRED: 'neutral', REVOKED: 'neutral' };

/**
 * The company's keys to the public API (R-16): who issued each, what it may do, until when, and when
 * and from where it was last used — what tells a key that can be revoked from one that is in use.
 */
@Component({
  selector: 'vx-api-keys-card',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxBadgeComponent, ApiKeyDialogComponent],
  templateUrl: './api-keys-card.component.html',
  styleUrls: ['./integrations-ui.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ApiKeysCardComponent implements OnInit {
  private readonly api = inject(IntegrationsService);
  private readonly dialog = inject(DialogService);
  private readonly notifications = inject(NotificationService);
  private readonly destroyRef = inject(DestroyRef);

  /** Nothing is drawn for whoever may not manage integrations. */
  protected readonly allowed = inject(AuthService).hasPermissions(['integrations:manage']);
  protected readonly publicApi = this.api.publicApi;
  protected readonly contract = this.api.contract;
  protected readonly scopeLabels = SCOPE_LABELS;

  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly keys = signal<ApiKeyView[]>([]);
  protected readonly showOld = signal(false);
  /** `new`, or the key being replaced, while its dialog is open. */
  protected readonly issuing = signal<'new' | ApiKeyView | null>(null);

  /** Those that no longer open anything are history: one click away, not in the way. */
  protected readonly old = computed(() => this.keys().filter(isOver).length);
  protected readonly shown = computed(() => (this.showOld() ? this.keys() : this.keys().filter((key) => !isOver(key))));
  protected readonly replacing = computed(() => {
    const issuing = this.issuing();
    return issuing === 'new' ? null : issuing;
  });

  ngOnInit(): void {
    if (this.allowed) this.load();
  }

  protected load(): void {
    this.api
      .keys()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (keys) => {
          this.keys.set(keys);
          this.state.set('ready');
        },
        error: () => this.state.set('failed'),
      });
  }

  /** Another was issued in its place: it works for a while longer, and there is nothing to renew. */
  protected replaced(key: ApiKeyView): boolean {
    return key.status === 'ACTIVE' && this.keys().some(({ rotatedFromId }) => rotatedFromId === key.id);
  }

  protected expiresSoon(key: ApiKeyView): boolean {
    return key.status === 'ACTIVE' && !this.replaced(key) && Date.parse(key.expiresAt) - Date.now() < API_KEY_EXPIRY_NOTICE_DAYS * 86_400_000;
  }

  protected stateLabel(key: ApiKeyView): string {
    if (this.replaced(key)) return 'settings.integrations.api_keys.replaced';
    return this.expiresSoon(key) ? 'settings.integrations.api_keys.expires_soon' : composeKey('settings.integrations.api_keys.state', key.status);
  }

  protected toneOf(key: ApiKeyView): VxTone {
    if (this.replaced(key)) return 'neutral';
    return this.expiresSoon(key) ? 'warning' : TONES[key.status];
  }

  protected async revoke(key: ApiKeyView): Promise<void> {
    const confirmed = await this.dialog.confirm({
      title: 'settings.integrations.api_keys.revoke_title',
      message: 'settings.integrations.api_keys.revoke_message',
      messageParams: { name: key.name },
      confirmText: 'settings.integrations.api_keys.revoke',
      variant: 'danger',
    });
    if (!confirmed) return;
    this.api
      .revokeKey(key.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.notifications.showSuccess('settings.integrations.api_keys.revoked', { name: key.name });
          this.load();
        },
        error: (error) => {
          this.notifications.showHttpError(error, 'settings.integrations.api_keys.revoke_failed');
          this.load();
        },
      });
  }
}

/** It opens nothing and never will again. */
function isOver({ status }: ApiKeyView): boolean {
  return status === 'REVOKED' || status === 'EXPIRED';
}
