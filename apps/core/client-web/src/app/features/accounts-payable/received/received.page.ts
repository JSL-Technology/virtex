import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { RouterLink } from '@angular/router';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { VxAmountComponent } from '../../../shared/components/amount';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { NotificationService } from '../../../core/services/notification';
import { AccountsPayableService, ReceivedDocumentAnswer, ReceivedPurchaseDocument } from '../../../core/services/accounts-payable';
import { ReceivedAnswerComponent } from './answer/received-answer.component';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';

/**
 * The suppliers' electronic documents the company's receptor accepted. Each is a purchase: entered
 * already (its bill is linked) or still to enter, from the signed document itself rather than typed;
 * and each may be answered — accepted, or rejected with a reason — from its row (QA-16).
 */
@Component({
  selector: 'app-received-purchase-documents-page',
  standalone: true,
  imports: [VxEmptyStateComponent, RouterLink, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent, VxAmountComponent, HasPermissionDirective, ReceivedAnswerComponent],
  templateUrl: './received.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceivedPurchaseDocumentsPage implements OnInit {
  private readonly accountsPayable = inject(AccountsPayableService);
  private readonly notifications = inject(NotificationService);

  readonly rows = signal<ReceivedPurchaseDocument[]>([]);
  /** Where the list continues; null when all of it is on the page. */
  readonly nextCursor = signal<string | null>(null);
  readonly loading = signal(false);
  /** Apart from `loading`, which puts a skeleton where the list is. */
  readonly loadingMore = signal(false);
  /** Why the list could not be read, in words. */
  readonly error = signal<string | null>(null);
  readonly onlyPending = signal(true);
  readonly visible = computed(() => (this.onlyPending() ? this.rows().filter((row) => this.toEnter(row)) : this.rows()));
  readonly anyTakesAnswer = computed(() => this.rows().some((row) => row.takesAnswer || row.answer));
  /** Said only when it is the whole list: of a page, it would be read as all there is. */
  readonly count = computed(() => (this.nextCursor() ? null : this.visible().length));
  readonly empty = computed(() => !this.loading() && !this.error() && this.visible().length === 0);

  private reading?: Subscription;

  ngOnInit(): void {
    this.load();
  }

  /** From the newest; with `more`, the page after the last one shown. What was being read is dropped. */
  load(more = false): void {
    this.reading?.unsubscribe();
    this.loading.set(!more);
    this.loadingMore.set(more);
    this.error.set(null);
    this.reading = this.accountsPayable.receivedDocuments(this.onlyPending(), more ? this.nextCursor() : null).subscribe({
      next: ({ items, nextCursor }) => {
        this.rows.update((shown) => (more ? [...shown, ...items] : items));
        this.nextCursor.set(nextCursor);
        this.loading.set(false);
        this.loadingMore.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.loadingMore.set(false);
        // What is on the page already stays: only its next part could not be read.
        if (more) this.notifications.showHttpError(error, 'accounts_payable.received.load_failed');
        else this.error.set(this.notifications.httpErrorMessage(error, 'accounts_payable.received.load_failed'));
      },
    });
  }

  /** Still a purchase to enter: neither entered nor rejected — a rejected one is not the company's. */
  toEnter(row: ReceivedPurchaseDocument): boolean {
    return !row.billId && row.answer?.verdict !== 'REJECTED';
  }

  /** The answer just given or sent again, on its row: the list is read again only when nothing is left of it and there is more. */
  onAnswered(answer: ReceivedDocumentAnswer): void {
    this.rows.update((rows) => rows.map((row) => (row.id === answer.receivedId ? { ...row, answer } : row)));
    if (this.visible().length === 0 && this.nextCursor()) this.load();
  }

  togglePending(): void {
    this.onlyPending.update((value) => !value);
    this.load();
  }
}
