import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { IssuerStanding, TaxpayersService } from '../../../../core/api/taxpayers.service';
import { AuthService } from '../../../../core/services/auth';
import { DialogService } from '../../../../core/services/dialog.service';
import { NotificationService } from '../../../../core/services/notification';
import { VxBadgeComponent } from '../../../../shared/components/badge';
import { TAXPAYER_STATE } from '../../../../shared/components/taxpayer-state';

/**
 * That the authority does not list the company as an active taxpayer, what has stopped because of it
 * and what to do (ADR-0034). Not drawn while there is nothing to say.
 */
@Component({
  selector: 'vx-issuer-standing-card',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxBadgeComponent],
  templateUrl: './issuer-standing-card.component.html',
  styleUrls: ['./issuer-standing-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IssuerStandingCardComponent implements OnInit {
  /** Whether the company sends electronic documents to its authority today: elsewhere nothing is stopped. */
  readonly sends = input(true);

  /** Somebody answered for sending: whatever shows what the company can send should be read again. */
  readonly changed = output<void>();

  private readonly api = inject(TaxpayersService);
  private readonly auth = inject(AuthService);
  private readonly dialogs = inject(DialogService);
  private readonly notifications = inject(NotificationService);

  protected readonly states = TAXPAYER_STATE;
  protected readonly standing = signal<IssuerStanding | null>(null);
  protected readonly stopped = computed(() => this.sends() && !!this.standing()?.stopped);
  protected readonly busy = signal(false);
  protected readonly mayAnswer = computed(() => this.auth.hasPermissions(['settings:edit_company']));

  ngOnInit(): void {
    // A notice about the page, not the point of it: without it the rest works the same.
    this.api.issuerStanding().subscribe({ next: (standing) => this.standing.set(standing), error: () => this.standing.set(null) });
  }

  protected async resume(): Promise<void> {
    const authority = this.standing()?.source?.authority;
    const reason = await this.dialogs.prompt({
      title: 'taxpayer_registry.issuer.resume_title',
      message: 'taxpayer_registry.issuer.resume_message',
      messageParams: { authority },
      confirmText: 'taxpayer_registry.issuer.resume',
      minLength: 10,
      tooShort: 'taxpayer_registry.operator.reason_too_short',
      variant: 'warning',
    });
    if (reason === null) return;
    this.busy.set(true);
    this.api.overrideIssuerStanding(reason).subscribe({
      next: (standing) => {
        this.busy.set(false);
        this.standing.set(standing);
        this.notifications.showSuccess('taxpayer_registry.issuer.resumed');
        this.changed.emit();
      },
      error: (error) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'taxpayer_registry.operator.not_done');
      },
    });
  }
}
