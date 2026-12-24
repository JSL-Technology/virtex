import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { Consent, composeKey } from '@virtex/shared/types';
import { ConsentDirective } from '@virtex/shared/ui-consent';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { Observable } from 'rxjs';
import { CountryPackService } from '../../../../core/api/country-pack.service';
import { AccountsPayableService, ReceivedAnswerVerdict, ReceivedDocumentAnswer, ReceivedPurchaseDocument } from '../../../../core/services/accounts-payable';
import { NotificationService } from '../../../../core/services/notification';
import { VxAuthorityMessageComponent } from '../../../../shared/components/authority-message';
import { VxBadgeComponent } from '../../../../shared/components/badge';
import { VxDialogComponent } from '../../../../shared/components/dialog';
import { HasPermissionDirective } from '../../../../shared/directives/has-permission.directive';

/** What the authority's own format holds of a reason (*Aprobación Comercial* v1.0, `DetalleMotivoRechazo`). */
const REASON_MAX = 250;

/**
 * The company's answer to one received document: accepting it, or rejecting it with a reason, and
 * where that answer stands with the supplier and with the authority (QA-16).
 *
 * The product could send it and no screen offered it. It is asked for in a dialog that says who
 * receives it, because once it leaves the company it is not replaced by another; and it is shown
 * with its two addressees apart, because each may hold it while the other does not.
 */
@Component({
  selector: 'app-received-answer',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxAuthorityMessageComponent, VxBadgeComponent, VxDialogComponent, ConsentDirective, HasPermissionDirective],
  templateUrl: './received-answer.component.html',
  styleUrls: ['./received-answer.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceivedAnswerComponent {
  private readonly accountsPayable = inject(AccountsPayableService);
  private readonly notifications = inject(NotificationService);
  private readonly countryPack = inject(CountryPackService);
  private readonly translate = inject(TranslateService);

  readonly row = input.required<ReceivedPurchaseDocument>();
  /** The answer as it stands after giving it or sending it again. */
  readonly answered = output<ReceivedDocumentAnswer>();

  protected readonly k = composeKey;
  protected readonly REASON_MAX = REASON_MAX;
  protected readonly authority = computed(() => this.countryPack.pack()?.fiscalAuthority ?? '—');
  protected readonly supplier = computed(() => this.row().supplier?.name ?? this.row().issuerName ?? this.row().issuerTaxId);

  /** The answer being confirmed in the dialog; null while it is closed. */
  protected readonly giving = signal<ReceivedAnswerVerdict | null>(null);
  protected readonly reason = signal('');
  protected readonly reasonMissing = signal(false);
  protected readonly busy = signal(false);
  protected readonly reasonId = computed(() => `received-answer-reason-${this.row().id}`);

  protected ask(verdict: ReceivedAnswerVerdict): void {
    this.reason.set('');
    this.reasonMissing.set(false);
    this.giving.set(verdict);
  }

  protected close(): void {
    this.giving.set(null);
  }

  protected write(reason: string): void {
    this.reason.set(reason);
    if (reason.trim()) this.reasonMissing.set(false);
  }

  protected send(verdict: ReceivedAnswerVerdict, asked: Consent<'answer_received_document'>): void {
    if (this.busy()) return;
    const reason = verdict === 'REJECTED' ? this.reason().trim() : undefined;
    if (reason === '') {
      this.reasonMissing.set(true);
      return;
    }
    this.run(this.accountsPayable.answerReceived(this.row().id, verdict, reason, asked), 'accounts_payable.received.answer.answered');
  }

  protected resend(): void {
    if (this.busy()) return;
    this.run(this.accountsPayable.resendReceivedAnswer(this.row().id), 'accounts_payable.received.answer.resent');
  }

  private run(request: Observable<ReceivedDocumentAnswer>, doneKey: string): void {
    this.busy.set(true);
    request.subscribe({
      next: (answer) => {
        this.busy.set(false);
        this.close();
        this.notifications.showSuccess(doneKey);
        this.answered.emit(answer);
      },
      error: (err) => {
        this.busy.set(false);
        this.notifications.showHttpError(err, 'accounts_payable.received.answer.failed');
      },
    });
  }

  /** Why the supplier's copy has not arrived: this product's own message, never the service's raw answer. */
  protected supplierError(answer: ReceivedDocumentAnswer): string | null {
    const key = answer.supplier.error?.split(' (')[0];
    if (!key || !/^einvoicing\.[a-z_.]+$/.test(key)) return null;
    // These two statuses already say it, and what to do about it.
    if (answer.supplier.status === 'SKIPPED' || answer.supplier.status === 'NOT_ELECTRONIC') return null;
    return this.translate.instant(key) as string;
  }
}
