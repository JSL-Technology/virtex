import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateService } from '@ngx-translate/core';
import { composeKey } from '@virtex/shared/types';
import { AuthorityMessageView, FORMAT_PIPES, FormatService, TranslateModule, authorityViewsOf, wordCitedParams } from '@virtex/shared/ui-i18n';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { AccountsPayableService, SelfIssuedDocument, SelfIssuedRejection, SelfIssuedStanding, VendorBill } from '../../../core/services/accounts-payable';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { VxAuthorityMessageComponent } from '../../../shared/components/authority-message';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { isSettled, submissionTone } from '../../../shared/fiscal/submission-status';
import { VxErrorStateComponent } from '../../../shared/components/feedback';
import { refreshable } from '../../../core/http/reads/refreshable';

/** How long to wait before each look at a document just sent: it usually answers in seconds. */
const LOOK_AGAIN_MS = [2_000, 4_000, 8_000, 15_000, 30_000] as const;

/**
 * The document the company issued itself for a purchase — a Dominican E41, E43 or E47 — as its
 * authority sees it, on the bill it backs (QA-01).
 *
 * The number was a box the buyer typed into, and nothing ever told whether a document existed
 * behind it. Now the page says where it stands, in the authority's words and in the reader's
 * language, and offers to send it again, corrected, when the authority rejected it or never got it.
 */
@Component({
  selector: 'app-self-issued-document',
  standalone: true,
  imports: [VxErrorStateComponent, TranslateModule, VxBadgeComponent, VxAuthorityMessageComponent, HasPermissionDirective, ...FORMAT_PIPES],
  templateUrl: './self-issued-document.component.html',
  styleUrls: ['./self-issued-document.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SelfIssuedDocumentComponent {
  private readonly api = inject(AccountsPayableService);
  private readonly countryPack = inject(CountryPackService);
  private readonly consequences = inject(ConsequencesService);
  private readonly notifications = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);
  private readonly destroyed = inject(DestroyRef);

  readonly bill = input.required<VendorBill>();
  /** The document changed its number: the bill has to be read again. */
  readonly reissued = output<void>();

  protected readonly tone = submissionTone;
  protected readonly authority = computed(() => this.countryPack.pack()?.fiscalAuthority ?? '—');
  /** The document's own name, from the market: «E41 · Comprobante Electrónico de Compras». */
  protected readonly documentKey = computed(
    () => this.countryPack.selfIssuedPurchaseDocuments().find((document) => document.code === this.bill().selfIssuedDocumentType)?.labelKey ?? null,
  );
  /** Where it stands. It is sent after the bill is posted, and answered later: looked at again for a while. */
  protected readonly documentRead = refreshable(() => this.api.selfIssuedDocument(this.bill().id), {
    failed: 'accounts_payable.detail.self_issued_load_failed',
    again: (document, times) => document && !isSettled(document.status) && !document.cause && LOOK_AGAIN_MS[times],
  });
  protected readonly document = computed<SelfIssuedDocument | null>(() => this.documentRead.value() ?? null);
  protected readonly busy = signal(false);
  /** Attempts that ended, for the history; the one still open is the document itself. */
  protected readonly past = computed(() => (this.document()?.rejections ?? []).filter((attempt) => attempt.resolution));
  /** What the authority's own rules refused of it, when it was never sent. */
  protected readonly refusals = computed(() => {
    const open = (this.document()?.rejections ?? []).find((attempt) => !attempt.resolution);
    return open?.refusal?.issues ?? [];
  });

  constructor() {
    effect(() => {
      // A draft has no document yet: it is numbered, signed and sent when the bill is posted.
      if (this.bill().supplierFiscalNumber) this.documentRead.load();
      else this.documentRead.clear();
    });
  }

  protected statusKey(standing: SelfIssuedStanding): string {
    return composeKey('invoices.detail.regime.status', standing.status);
  }

  /** What happens next, as it is: what waits for a person is not «retried on its own». */
  protected hint(standing: SelfIssuedStanding): { key: string; params: Record<string, unknown> } {
    const params: Record<string, unknown> = { authority: this.authority() };
    if (standing.status === 'REJECTED') return { key: 'accounts_payable.detail.self_issued_rejected_hint', params };
    if (standing.reviewRequiredAt && !isSettled(standing.status)) return { key: 'accounts_payable.detail.self_issued_review_hint', params };
    if (standing.status === 'ERROR') {
      return standing.nextAttemptAt
        ? { key: 'invoices.detail.regime.hint.error', params: { ...params, when: this.format.date(standing.nextAttemptAt, 'dateTime') } }
        : { key: 'invoices.detail.regime.hint.refused', params };
    }
    return { key: composeKey('invoices.detail.regime.hint', standing.status), params };
  }

  /** This application's notice on the document, in the reader's words. */
  protected notice(standing: SelfIssuedStanding): string | null {
    const notice = standing.notice;
    if (!notice?.messageKey) return null;
    const localize = (params: Record<string, unknown>) => this.format.localizeParams(params);
    return this.translate.instant(notice.messageKey, localize(wordCitedParams(this.translate, notice.params ?? {}, localize))) as string;
  }

  protected said(from: Pick<SelfIssuedRejection, 'authorityMessages' | 'messages'>): AuthorityMessageView[] {
    return authorityViewsOf(this.translate, from.authorityMessages, from.messages);
  }

  protected async reissue(document: SelfIssuedDocument): Promise<void> {
    const asked = await this.consequences.ask('reissue_self_issued_document', { number: document.fiscalNumber ?? '—' });
    if (!asked) return;
    this.busy.set(true);
    this.api
      .reissueSelfIssuedDocument(this.bill().id, asked)
      .pipe(takeUntilDestroyed(this.destroyed))
      .subscribe({
        next: (reissued) => {
          this.busy.set(false);
          this.notifications.showSuccess('invoices.detail.rejection.reissued', { number: reissued?.fiscalNumber ?? '—' });
          this.reissued.emit();
        },
        error: (error: unknown) => {
          this.busy.set(false);
          this.notifications.showHttpError(error, 'invoices.detail.rejection.reissue_failed');
        },
      });
  }
}
