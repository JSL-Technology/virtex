import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { VxAmountComponent } from '../../../shared/components/amount';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { NotificationService } from '../../../core/services/notification';
import { AccountsPayableService, ReceivedDocumentAnswer, ReceivedPurchaseDocument } from '../../../core/services/accounts-payable';
import { ReceivedAnswerComponent } from './answer/received-answer.component';

/**
 * The suppliers' electronic documents the company's receptor accepted. Each is a purchase: entered
 * already (its bill is linked) or still to enter, from the signed document itself rather than typed;
 * and each may be answered — accepted, or rejected with a reason — from its row (QA-16).
 */
@Component({
  selector: 'app-received-purchase-documents-page',
  standalone: true,
  imports: [RouterLink, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent, VxAmountComponent, HasPermissionDirective, ReceivedAnswerComponent],
  templateUrl: './received.page.html',
  styleUrls: ['../../../shared/styles/document-list.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceivedPurchaseDocumentsPage implements OnInit {
  private readonly accountsPayable = inject(AccountsPayableService);
  private readonly notifications = inject(NotificationService);

  readonly rows = signal<ReceivedPurchaseDocument[]>([]);
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly onlyPending = signal(true);
  readonly visible = computed(() => (this.onlyPending() ? this.rows().filter((row) => this.toEnter(row)) : this.rows()));
  readonly anyTakesAnswer = computed(() => this.rows().some((row) => row.takesAnswer || row.answer));
  readonly empty = computed(() => !this.loading() && !this.error() && this.visible().length === 0);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(false);
    this.accountsPayable.receivedDocuments().subscribe({
      next: (rows) => {
        this.rows.set(rows);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(true);
        this.notifications.showHttpError(err, 'accounts_payable.received.load_failed');
      },
    });
  }

  /** Still a purchase to enter: neither entered nor rejected — a rejected one is not the company's. */
  toEnter(row: ReceivedPurchaseDocument): boolean {
    return !row.billId && row.answer?.verdict !== 'REJECTED';
  }

  /** The answer just given or sent again, on its row: the list is not read again for it. */
  onAnswered(answer: ReceivedDocumentAnswer): void {
    this.rows.update((rows) => rows.map((row) => (row.id === answer.receivedId ? { ...row, answer } : row)));
  }

  togglePending(): void {
    this.onlyPending.update((value) => !value);
  }
}
