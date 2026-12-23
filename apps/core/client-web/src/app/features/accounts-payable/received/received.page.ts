import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { VxAmountComponent } from '../../../shared/components/amount';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { NotificationService } from '../../../core/services/notification';
import { AccountsPayableService, ReceivedPurchaseDocument } from '../../../core/services/accounts-payable';

/**
 * The suppliers' electronic documents the company's receptor accepted. Each is a purchase: entered
 * already (its bill is linked) or still to enter, from the signed document itself rather than typed.
 */
@Component({
  selector: 'app-received-purchase-documents-page',
  standalone: true,
  imports: [RouterLink, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent, VxAmountComponent, HasPermissionDirective],
  templateUrl: './received.page.html',
  styleUrls: ['../../../shared/styles/document-list.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReceivedPurchaseDocumentsPage implements OnInit {
  private readonly accountsPayable = inject(AccountsPayableService);
  private readonly notifications = inject(NotificationService);

  readonly rows = signal<ReceivedPurchaseDocument[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly onlyPending = signal(true);
  readonly visible = computed(() => (this.onlyPending() ? this.rows().filter((row) => !row.billId) : this.rows()));
  readonly empty = computed(() => !this.loading() && !this.error() && this.visible().length === 0);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.accountsPayable.receivedDocuments().subscribe({
      next: (rows) => {
        this.rows.set(rows);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.error.set(this.notifications.httpErrorMessage(error, 'accounts_payable.received.load_failed'));
      },
    });
  }

  togglePending(): void {
    this.onlyPending.update((value) => !value);
  }
}
