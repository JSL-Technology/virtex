import { AuthService } from '../../../../core/services/auth';
import { TranslateService } from '@ngx-translate/core';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, ViewContainerRef, computed, inject, input, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { TranslateModule, VxDatePipe } from '@virtex/shared/ui-i18n';
import {
  AuthorityEnvironment,
  AuthoritySuspension,
  FiscalEnvironment,
  FiscalSettingsService,
  SubmissionForReview,
  SubmissionHistory,
} from '../../data/fiscal-settings.service';
import { CountryService } from '../../../../core/services/country.service';
import { InvoicingContext } from '../../../../core/services/invoices';
import { StepUpService } from '../../../../core/services/step-up.service';
import { NotificationService } from '../../../../core/services/notification';
import { DialogService } from '../../../../core/services/dialog.service';
import { VxBadgeComponent } from '../../../../shared/components/badge';
import { NonePipe } from '../../../../core/http/reads/none.pipe';
import { StepUpSubject, authorization } from '../../../../core/services/step-up-actions';
import { HasPermissionDirective } from '../../../../shared/directives/has-permission.directive';

const ENVIRONMENT_LABELS: Record<FiscalEnvironment, string> = {
  TEST: 'settings.fiscal.authority.env_test',
  CERTIFICATION: 'settings.pages.einvoicing.env_certification',
  PRODUCTION: 'settings.pages.einvoicing.env_production',
};

/**
 * How the company deals with its tax authority, apart from any one document (audit 2026-12-13):
 *
 * - **The environment** (F-01): pre-certification where the market has one (the DGII's TesteCF),
 *   certification, or production. Changing it is re-authenticated on the server, and moving to
 *   production is confirmed first: from then on every document has legal effect.
 * - **A suspended exchange** (F-02): the authority refused the company's credentials, so nothing
 *   is sent until they are fixed. The card says what the authority said and offers to resume once
 *   the cause was fixed (a new certificate lifts it on its own).
 * - **What the environment cannot do** (A-04): an environment that leaves out part of the exchange
 *   (the DGII's certification environment publishes no receiver directory) says so, so a company
 *   testing there does not read a missing delivery as a fault.
 * - **Documents to review** (F-01, F-03): no longer retried or asked about automatically — no
 *   verdict within the polling budget, an environment changed under them — with a retry per row.
 *   Every kind of document is here, a till's sale and return as much as an invoice: for a document
 *   of unknown fate (H-02) the row offers what the invoice page offers — record the authority's
 *   Track ID, or authorize resending it — and any row shows its exchanges and changes of state.
 */
/** The statuses a submission can hold, each with its words in `invoices.detail.regime.status.*`. */
const SUBMISSION_STATUSES = new Set([
  'PENDING', 'NOT_CONFIGURED', 'SENT', 'CONTINGENCY', 'ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS', 'REJECTED', 'ERROR', 'UNKNOWN',
]);

@Component({
  selector: 'vx-authority-conduct-card',
  standalone: true,
  imports: [HasPermissionDirective, NonePipe, TranslateModule, VxBadgeComponent, VxDatePipe],
  templateUrl: './authority-conduct-card.component.html',
  styleUrls: ['./authority-conduct-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuthorityConductCardComponent implements OnInit {
  private readonly api = inject(FiscalSettingsService);
  private readonly notifications = inject(NotificationService);
  private readonly dialog = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly stepUp = inject(StepUpService);
  private readonly viewContainerRef = inject(ViewContainerRef);
  private readonly countries = inject(CountryService);

  private readonly auth = inject(AuthService);
  /** Shown, not changeable: the environment, the suspension and an authorized resend are `taxes:edit`. */
  protected readonly readonly = computed(() => !this.auth.hasPermissions(['taxes:edit']));
  /** What the page already knows of the company's market: the authority is named from it. */
  readonly context = input<InvoicingContext | null>(null);

  readonly environment = signal<FiscalEnvironment | null>(null);
  readonly offered = signal<FiscalEnvironment[]>([]);
  readonly limitations = signal<Partial<Record<FiscalEnvironment, string[]>>>({});
  readonly suspension = signal<AuthoritySuspension | null>(null);
  readonly review = signal<SubmissionForReview[]>([]);
  readonly busy = signal(false);
  /** The row whose history is open, and that history once loaded. */
  readonly historyOf = signal<string | null>(null);
  readonly history = signal<SubmissionHistory | null>(null);
  readonly fiscalAuthority = computed(
    () => this.context()?.fiscalAuthority || this.countries.currentCountry()?.fiscalAuthority || '—',
  );

  /** Nothing to choose where the market offers a single environment, or none. */
  readonly canChoose = computed(() => this.offered().length > 1);

  /** What the environment the company is in cannot do (A-04). */
  readonly currentLimitations = computed(() => {
    const environment = this.environment();
    return environment ? (this.limitations()[environment] ?? []) : [];
  });

  ngOnInit(): void {
    this.load();
  }

  labelOf(environment: FiscalEnvironment | null): string {
    return environment ? ENVIRONMENT_LABELS[environment] : '';
  }

  load(): void {
    this.api
      .authorityEnvironment()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (view) => this.show(view),
        error: () => {
          this.offered.set([]);
          this.limitations.set({});
        },
      });
    this.api
      .authoritySuspension()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (view) => this.suspension.set(view.suspension), error: () => this.suspension.set(null) });
    this.api
      .submissionsForReview()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (rows) => this.review.set(rows), error: () => this.review.set([]) });
  }

  private show(view: AuthorityEnvironment): void {
    this.environment.set(view.environment);
    this.offered.set(view.offered);
    this.limitations.set(view.limitations ?? {});
  }

  async choose(next: FiscalEnvironment): Promise<void> {
    if (next === this.environment() || this.busy()) return;
    const confirmed = await this.dialog.confirm({
      title: 'settings.fiscal.authority.change_title',
      message: next === 'PRODUCTION' ? 'settings.fiscal.authority.to_production' : 'settings.fiscal.authority.to_testing',
      messageParams: { environment: next },
      confirmText: 'settings.fiscal.authority.change_confirm',
      variant: next === 'PRODUCTION' ? 'warning' : 'primary',
    });
    if (!confirmed) return;
    this.busy.set(true);
    this.api
      .setAuthorityEnvironment(next, { environment: this.translate.instant(this.labelOf(next)) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (view) => {
          this.busy.set(false);
          this.show(view);
          this.notifications.showSuccess('settings.fiscal.authority.changed');
          this.load();
        },
        error: (error) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'settings.fiscal.authority.change_failed');
        },
      });
  }

  async resume(): Promise<void> {
    const confirmed = await this.dialog.confirm({
      title: 'settings.fiscal.authority.resume_title',
      message: 'settings.fiscal.authority.resume_message',
      confirmText: 'settings.fiscal.authority.resume',
      variant: 'warning',
    });
    if (!confirmed) return;
    this.busy.set(true);
    this.api
      .resumeAuthority()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ requeued }) => {
          this.busy.set(false);
          this.notifications.showSuccess('settings.fiscal.authority.resumed', { count: requeued });
          this.load();
        },
        error: (error) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'settings.fiscal.authority.resume_failed');
        },
      });
  }

  /** What the row is: an invoice, a till's sale or a till's return. */
  kindOf(row: SubmissionForReview): string {
    if (row.posSaleId) return 'settings.fiscal.authority.kind_pos_sale';
    if (row.posSaleReturnId) return 'settings.fiscal.authority.kind_pos_return';
    return 'settings.fiscal.authority.kind_invoice';
  }

  /** A submission status, or what an exchange came to, in words: the codes stay out of sight. */
  statusLabel(status: string | null | undefined): string {
    return status && SUBMISSION_STATUSES.has(status) ? `invoices.detail.regime.status.${status.toLowerCase()}` : (status ?? '—');
  }

  /** What an exchange was: the document sent, or a question about it. */
  attemptKindLabel(kind: string): string {
    return kind === 'STATUS' ? 'settings.fiscal.authority.attempt_status' : 'settings.fiscal.authority.attempt_transmit';
  }

  /** Whether the request reached the authority, as far as anyone can know. */
  deliveryLabel(delivery: string | null): string {
    switch (delivery) {
      case 'DELIVERED':
        return 'settings.fiscal.authority.delivery_delivered';
      case 'NOT_DELIVERED':
        return 'settings.fiscal.authority.delivery_not_delivered';
      case 'UNKNOWN':
        return 'settings.fiscal.authority.delivery_unknown';
      default:
        return 'settings.fiscal.authority.delivery_open';
    }
  }

  toggleHistory(row: SubmissionForReview): void {
    if (this.historyOf() === row.id) {
      this.historyOf.set(null);
      this.history.set(null);
      return;
    }
    this.historyOf.set(row.id);
    this.history.set(null);
    this.api
      .submissionHistory(row.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (history) => {
          if (this.historyOf() === row.id) this.history.set(history);
        },
        error: (error) => {
          this.historyOf.set(null);
          this.notifications.showHttpError(error, 'settings.fiscal.authority.history_failed');
        },
      });
  }

  /**
   * A document of unknown fate the authority cannot be asked about (H-02): a person who checked the
   * authority's portal and found nothing authorizes resending it, with a reason and a fresh
   * re-authentication; the server keeps who and why.
   */
  async authorizeRetransmission(row: SubmissionForReview): Promise<void> {
    if (row.status !== 'UNKNOWN' || this.busy()) return;
    const reason = await this.dialog.prompt({
      title: 'invoices.detail.reconcile.authorize_title',
      message: 'invoices.detail.reconcile.authorize_message',
      messageParams: { authority: this.fiscalAuthority() },
      placeholder: 'invoices.detail.reconcile.reason_placeholder',
      minLength: 10,
      tooShort: 'invoices.detail.reconcile.reason_too_short',
      confirmText: 'invoices.detail.reconcile.authorize',
      variant: 'danger',
    });
    if (!reason) return;
    this.reconcile(authorization('authorize_retransmission', { document: row.fiscalNumber }), () => this.api.authorizeRetransmission(row.id, reason));
  }

  /** The handle the authority's portal shows for the document, recorded by hand and confirmed with the authority. */
  async recordAuthorityHandle(row: SubmissionForReview): Promise<void> {
    if (row.status !== 'UNKNOWN' || this.busy()) return;
    const trackingId = await this.dialog.prompt({
      title: 'invoices.detail.reconcile.handle_title',
      message: 'invoices.detail.reconcile.handle_message',
      messageParams: { authority: this.fiscalAuthority() },
      placeholder: 'invoices.detail.reconcile.handle_placeholder',
      minLength: 1,
      confirmText: 'common.continue',
    });
    if (!trackingId) return;
    const reason = await this.dialog.prompt({
      title: 'invoices.detail.reconcile.handle_title',
      message: 'invoices.detail.reconcile.handle_reason_message',
      messageParams: { trackingId: trackingId.trim() },
      placeholder: 'invoices.detail.reconcile.reason_placeholder',
      minLength: 10,
      tooShort: 'invoices.detail.reconcile.reason_too_short',
      confirmText: 'invoices.detail.reconcile.record_handle',
    });
    if (!reason) return;
    this.reconcile(authorization('record_authority_handle', { document: row.fiscalNumber, tracking: trackingId }), () =>
      this.api.recordAuthorityHandle(row.id, trackingId.trim(), reason),
    );
  }

  private reconcile(subject: StepUpSubject, action: () => Observable<unknown>): void {
    this.busy.set(true);
    this.stepUp
      .requireStepUp(subject, this.viewContainerRef, action)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.notifications.showSuccess('invoices.detail.reconcile.done');
          this.load();
        },
        error: (error) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'invoices.detail.reconcile.failed');
        },
        complete: () => this.busy.set(false),
      });
  }

  retry(row: SubmissionForReview): void {
    this.busy.set(true);
    this.api
      .retrySubmission(row.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busy.set(false);
          this.notifications.showSuccess('settings.fiscal.authority.retried', { number: row.fiscalNumber ?? '—' });
          this.load();
        },
        error: (error) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'settings.fiscal.authority.retry_failed');
          this.load();
        },
      });
  }
}
