import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';

import { TranslateModule } from '@virtex/shared/ui-i18n';
import {
  AuthorityEnvironment,
  AuthoritySuspension,
  FiscalEnvironment,
  FiscalSettingsService,
  SubmissionForReview,
} from '../../data/fiscal-settings.service';
import { NotificationService } from '../../../../core/services/notification';
import { DialogService } from '../../../../core/services/dialog.service';
import { VxBadgeComponent } from '../../../../shared/components/badge';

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
 */
@Component({
  selector: 'vx-authority-conduct-card',
  standalone: true,
  imports: [TranslateModule, VxBadgeComponent, DatePipe],
  templateUrl: './authority-conduct-card.component.html',
  styleUrls: ['./authority-conduct-card.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AuthorityConductCardComponent implements OnInit {
  private readonly api = inject(FiscalSettingsService);
  private readonly notifications = inject(NotificationService);
  private readonly dialog = inject(DialogService);
  private readonly destroyRef = inject(DestroyRef);

  readonly readonly = input(false);

  readonly environment = signal<FiscalEnvironment | null>(null);
  readonly offered = signal<FiscalEnvironment[]>([]);
  readonly limitations = signal<Partial<Record<FiscalEnvironment, string[]>>>({});
  readonly suspension = signal<AuthoritySuspension | null>(null);
  readonly review = signal<SubmissionForReview[]>([]);
  readonly busy = signal(false);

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
      .setAuthorityEnvironment(next)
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
