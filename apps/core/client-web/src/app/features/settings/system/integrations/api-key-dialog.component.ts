import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { DAY_MS } from '@virtex/shared/formats';
import { API_KEY_LIFETIMES_DAYS, CREDENTIAL_OVERLAP_HOURS, PUBLIC_API_SCOPES, PublicApiScope } from '@virtex/shared/types';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../../core/services/auth';
import { NotificationService } from '../../../../core/services/notification';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { ApiKeyView, IntegrationsService } from '../../data/integrations.service';
import { OVERLAP_LABELS, SCOPE_LABELS } from './integration-labels';
import { IssuedSecretComponent } from './issued-secret.component';

const NAME = { min: 3, max: 80 };

/**
 * Issues a key, or another in its place, and shows it the only time it can be seen (R-16).
 *
 * A key acts for the person who issues it, so what they may not do themselves is shown and cannot
 * be chosen. Once issued the dialog closes only by saying it was kept: a stray click on the scrim
 * would lose a credential nobody can show again.
 */
@Component({
  selector: 'vx-api-key-dialog',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxDialogComponent, IssuedSecretComponent],
  templateUrl: './api-key-dialog.component.html',
  styleUrls: ['./integrations-ui.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ApiKeyDialogComponent {
  private readonly api = inject(IntegrationsService);
  private readonly auth = inject(AuthService);
  private readonly notifications = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  /** The key being replaced; null to issue a new one. */
  readonly replaces = input<ApiKeyView | null>(null);
  /** A key exists that did not: the list behind has to say so, whatever happens to the dialog. */
  readonly issued = output<void>();
  readonly dismissed = output<void>();

  protected readonly scopeLabels = SCOPE_LABELS;
  protected readonly overlapLabels = OVERLAP_LABELS;
  protected readonly lifetimes = API_KEY_LIFETIMES_DAYS;
  protected readonly overlaps = CREDENTIAL_OVERLAP_HOURS;
  protected readonly maxName = NAME.max;
  protected readonly scopes = PUBLIC_API_SCOPES.map((scope) => ({ scope, held: this.auth.hasPermissions([scope]) }));

  protected readonly name = signal('');
  protected readonly chosen = signal<PublicApiScope[]>([]);
  protected readonly lifetime = signal<number>(365);
  protected readonly overlap = signal<number>(24);
  protected readonly checked = signal(false);
  protected readonly busy = signal(false);
  /** The key itself, from the moment it exists until the dialog closes. */
  protected readonly token = signal<string | null>(null);

  protected readonly nameMissing = computed(() => this.name().trim().length < NAME.min);
  protected readonly expiresAt = computed(() => new Date(Date.now() + this.lifetime() * DAY_MS));
  protected readonly title = computed(() => {
    if (this.token()) return 'settings.integrations.api_keys.issued_title';
    return this.replaces() ? 'settings.integrations.api_keys.rotate_title' : 'settings.integrations.api_keys.new';
  });

  protected toggle(scope: PublicApiScope): void {
    this.chosen.update((chosen) => (chosen.includes(scope) ? chosen.filter((one) => one !== scope) : [...chosen, scope]));
  }

  protected confirm(): void {
    if (this.busy()) return;
    this.checked.set(true);
    const replaced = this.replaces();
    if (!replaced && (this.nameMissing() || !this.chosen().length)) return;
    this.busy.set(true);
    (replaced
      ? this.api.rotateKey(replaced, this.overlap())
      : this.api.issueKey(
          { name: this.name().trim(), scopes: this.chosen(), expiresInDays: this.lifetime() },
          this.chosen().map((scope) => this.translate.instant(SCOPE_LABELS[scope]) as string).join(' · '),
        )
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ token }) => {
          this.busy.set(false);
          this.token.set(token);
          this.issued.emit();
        },
        error: (error) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'settings.integrations.api_keys.issue_failed');
        },
      });
  }
}
