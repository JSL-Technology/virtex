import { FormsModule } from '@angular/forms';
import { NavigationActionsService } from '../../../core/navigation/navigation-actions.service';
import { DocumentIntentService } from '../../../core/navigation/document-intent.service';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { VxBranchLabelComponent, VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import { BranchesService } from '../../../core/tenancy/branches.service';
import { Component, ChangeDetectionStrategy, signal, inject, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideAngularModule, PlusCircle, RotateCw } from 'lucide-angular';
import { composeKey, isOwedBill } from '@virtex/shared/types';
import { AccountsPayableService, SelfIssuedStanding, VendorBill } from '../../../core/services/accounts-payable';
import { NotificationService } from '../../../core/services/notification';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { submissionTone } from '../../../shared/fiscal/submission-status';
import { VxAmountComponent } from '../../../shared/components/amount';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { InboundMailInboxComponent } from '../../inbound-mail/inbound-mail-inbox.component';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { AuthService } from '../../../core/services/auth';
import { rowSections } from '../../../shared/components/action-bar';
import { VendorBillAction, vendorBillActions } from '../data/vendor-bill.actions';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { VxDueDateComponent } from '../../../shared/components/date';

@Component({
  selector: 'app-vendor-bills-list-page',
  standalone: true,
  imports: [VxEmptyStateComponent, HasPermissionDirective, ...VX_CONTEXT_MENU, InboundMailInboxComponent, RowLinkDirective, ...VX_SORT, CanOpenDirective, RouterLink, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent, VxAmountComponent, FormsModule, ...VX_FORM_A11Y, VxBranchPickerComponent, VxBranchLabelComponent, VxDueDateComponent],
  templateUrl: './list.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorBillsListPage implements OnInit {
  protected readonly isOwedBill = isOwedBill;
  private readonly menuIntents = inject(DocumentIntentService);
  private readonly menuAuth = inject(AuthService);
  private readonly menuNavigation = inject(NavigationActionsService);

  readonly billsMenu: ListMenuConfig<VendorBill> = {
    resource: 'vendor-bills',
    relationshipMapType: 'VENDOR_BILL',
    row: (ctx) => {
      const bill = ctx.entity as VendorBill;
      const path = `/accounts-payable/${bill.id}`;
      const elsewhere: Partial<Record<VendorBillAction, string>> = {
        edit: `${path}/edit`,
        pay: `/accounts-payable/payments/new?billId=${bill.id}`,
        'debit-note': `/accounts-payable/debit-notes/new?billId=${bill.id}`,
      };
      const viewer = { userId: this.menuAuth.currentUser()?.id ?? null };
      const actions = vendorBillActions(bill, viewer, (action) => {
        const target = elsewhere[action];
        if (target) this.menuNavigation.open(target, 'preview');
        else this.menuIntents.request(path, action);
      });
      return [
        ...rowSections(actions),
        { id: 'list', items: [{ id: 'refresh', label: 'actions.refresh', icon: RotateCw, run: () => this.loadVendorBills() }] },
      ];
    },
  };

  private readonly translate = inject(TranslateService);
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.vendorBills(), { vendor: (bill) => bill.vendor?.name, status: (bill) => this.translate.instant(this.statusKey(bill.status)) });
  protected readonly PlusCircleIcon = PlusCircle;

  private accountsPayableService = inject(AccountsPayableService);
  private notificationService = inject(NotificationService);

  vendorBills = signal<VendorBill[]>([]);
  /** Empty: every branch the person may see. */
  readonly branchFilter = signal<string | null>(null);
  protected readonly branches = inject(BranchesService);
  isLoading = signal(true);
  error = signal<string | null>(null);

  ngOnInit(): void {
    this.loadVendorBills();
  }

  setBranch(branchId: string | null): void {
    this.branchFilter.set(branchId);
    this.loadVendorBills();
  }

  loadVendorBills(): void {
    this.isLoading.set(true);
    this.error.set(null);
    this.accountsPayableService.getVendorBills(this.branchFilter()).subscribe({
      next: (data) => {
        this.vendorBills.set(data);
        this.isLoading.set(false);
      },
      error: (err) => {
        this.error.set('accounts_payable.list.load_failed');
        this.notificationService.showError('accounts_payable.list.load_failed');
        this.isLoading.set(false);
      },
    });
  }

  /**
   * The stored status becomes a catalogue key.
   *
   * The switch below compared against `'Paid'`, `'Approved'`, `'Submitted'` and `'Void'` — five
   * title-case words the server has never sent, since the enum is uppercase. Every bill therefore
   * fell through to `status-draft`, and the badge printed the raw enum member next to it.
   */
  statusKey(status: VendorBill['status']): string {
    return `accounts_payable.status.${status}`;
  }

  /**
   * What the state of a bill MEANS, which is the only thing a badge needs.
   *
   * It used to return a CSS class, and the five classes it returned were not five colours: `PAID`
   * and `OPEN` both rendered green-ish through `.status-paid` / `.status-approved` defined in
   * this page's own stylesheet. The tone says the thing directly — settled, in progress, waiting,
   * rejected — and one stylesheet gives each one its colour for the whole product.
   */
  statusTone(status: VendorBill['status']): VxTone {
    switch (status) {
      case 'PAID':
        return 'ok';
      case 'PARTIALLY_PAID':
      case 'OPEN':
        return 'info';
      case 'PENDING_APPROVAL':
        return 'warning';
      case 'VOID':
      case 'REJECTED':
        return 'danger';
      default:
        return 'draft';
    }
  }

  protected readonly submissionTone = submissionTone;

  protected submissionKey(status: SelfIssuedStanding['status']): string {
    return composeKey('invoices.detail.regime.status', status);
  }

  /** Anulada o rechazada: la factura existe y ya no cuenta. */
  isVoid(status: VendorBill['status']): boolean {
    return status === 'VOID' || status === 'REJECTED';
  }
}
