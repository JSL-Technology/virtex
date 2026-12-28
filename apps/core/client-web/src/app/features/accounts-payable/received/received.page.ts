import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { VxAmountComponent } from '../../../shared/components/amount';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { AccountsPayableService, ReceivedDocumentAnswer, ReceivedPurchaseDocument } from '../../../core/services/accounts-payable';
import { ReceivedAnswerComponent } from './answer/received-answer.component';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { refreshable } from '../../../core/http/reads/refreshable';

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

  /** From the newest. */
  protected readonly firstRead = refreshable(() => this.accountsPayable.receivedDocuments(this.onlyPending(), null), {
    failed: 'accounts_payable.received.load_failed',
    answered: () => this.nextRead.clear(),
  });
  /** The page after the last one shown, which joins what is on screen; what is there stays if it cannot be read. */
  protected readonly nextRead = refreshable(() => this.accountsPayable.receivedDocuments(this.onlyPending(), this.nextCursor()), {
    answered: ({ items, nextCursor }) => this.firstRead.update((shown) => ({ items: [...shown.items, ...items], nextCursor })),
  });
  readonly rows = computed<ReceivedPurchaseDocument[]>(() => this.firstRead.value()?.items ?? []);
  /** Where the list continues; null when all of it is on the page. */
  readonly nextCursor = computed<string | null>(() => this.firstRead.value()?.nextCursor ?? null);
  readonly onlyPending = signal(true);
  readonly visible = computed(() => (this.onlyPending() ? this.rows().filter((row) => this.toEnter(row)) : this.rows()));
  readonly anyTakesAnswer = computed(() => this.rows().some((row) => row.takesAnswer || row.answer));
  /** Said only when it is the whole list: of a page, it would be read as all there is. */
  readonly count = computed(() => (this.nextCursor() ? null : this.visible().length));
  readonly empty = computed(() => !this.firstRead.loading() && this.visible().length === 0);

  ngOnInit(): void {
    this.firstRead.load();
  }

  /** Still a purchase to enter: neither entered nor rejected — a rejected one is not the company's. */
  toEnter(row: ReceivedPurchaseDocument): boolean {
    return !row.billId && row.answer?.verdict !== 'REJECTED';
  }

  /** The answer just given or sent again, on its row: the list is read again only when nothing is left of it and there is more. */
  onAnswered(answer: ReceivedDocumentAnswer): void {
    this.firstRead.update((shown) => ({ ...shown, items: shown.items.map((row) => (row.id === answer.receivedId ? { ...row, answer } : row)) }));
    if (this.visible().length === 0 && this.nextCursor()) this.firstRead.load();
  }

  togglePending(): void {
    this.onlyPending.update((value) => !value);
    this.firstRead.load();
  }
}
