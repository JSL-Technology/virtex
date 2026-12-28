import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { handleDocumentIntents } from '../../../core/navigation/document-intent.service';
import { Router, RouterLink } from '@angular/router';

import { Ban, LucideAngularModule } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES, FormatService } from '@virtex/shared/ui-i18n';
import { DocumentShellComponent } from '../../../shared/components/gestures';
import { VxBranchLabelComponent } from '../../../shared/components/branch-picker';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { DialogService } from '../../../core/services/dialog.service';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { ActiveOrganizationService } from '../../../core/tenancy/active-organization.service';
import { BranchesService } from '../../../core/tenancy/branches.service';
import { Warehouse, WarehousesService } from '../../masters/data/warehouses.service';
import { GoodsReceipt, PurchasingService } from '../data/purchasing.service';
import { GOODS_RECEIPT_TONE } from './receipts.page';
import { RecordLinkDirective } from '../../../shared/components/record-link';
import { refreshable } from '../../../core/http/reads/refreshable';
import { exceedsQuantity } from '@virtex/shared/money';


/**
 * One goods receipt, read: what arrived against which order, where, at what value, and the entry
 * it posted. Voiding it (MIGO 102) is offered only while none of it has been billed — after that
 * the goods go back to the supplier with a debit note, which is the document for a return.
 */
@Component({
  selector: 'app-goods-receipt-page',
  standalone: true,
  imports: [RecordLinkDirective, RouterLink, TranslateModule, LucideAngularModule, ...FORMAT_PIPES, DocumentShellComponent, VxBranchLabelComponent, HasPermissionDirective],
  templateUrl: './receipt.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GoodsReceiptPage implements OnInit {

  private readonly purchasing = inject(PurchasingService);
  private readonly warehousesApi = inject(WarehousesService);
  private readonly dialog = inject(DialogService);
  private readonly consequences = inject(ConsequencesService);
  private readonly format = inject(FormatService);
  private readonly notifications = inject(NotificationService);
  private readonly organization = inject(ActiveOrganizationService);
  private readonly router = inject(Router);
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  protected readonly branches = inject(BranchesService);

  readonly id = input.required<string>();

  protected readonly VoidIcon = Ban;

  protected readonly receiptRead = refreshable(() => this.purchasing.receipt(this.id()), {
    failed: 'purchasing.receipts.load_one_failed',
    answered: (receipt) => this.tab?.setTitle(receipt.number),
  });
  readonly receipt = computed<GoodsReceipt | null>(() => this.receiptRead.value() ?? null);
  protected readonly warehousesRead = refreshable(() => this.warehousesApi.list());
  readonly warehouses = computed<Warehouse[]>(() => this.warehousesRead.value() ?? []);
  readonly busy = signal(false);

  readonly tone = computed(() => GOODS_RECEIPT_TONE[this.receipt()?.status ?? 'POSTED']);
  /** Billed already: the bill cleared «received not invoiced» for it, so it is returned, not voided. */
  readonly billed = computed(() => {
    const receipt = this.receipt();
    if (!receipt) return false;
    return receipt.lines.some((line) => {
      if (line.receivedOnOrder === null || line.billedOnOrder === null) return false;
      return exceedsQuantity(line.billedOnOrder, line.receivedOnOrder - line.quantity);
    });
  });
  readonly canVoid = computed(() => this.receipt()?.status === 'POSTED' && !this.billed());
  readonly warehouseName = computed(() => {
    const id = this.receipt()?.warehouseId;
    return id ? (this.warehouses().find((warehouse) => warehouse.id === id)?.name ?? null) : null;
  });

  constructor() {
    // What a list row's menu asked of this document (QA R3-B08): the same methods its own buttons
    // run, once it has loaded, and only while its own rules still allow them.
    handleDocumentIntents({
      route: () => `/purchasing/receipts/${this.id()}`,
      ready: () => !!this.receipt(),
      actions: {
        'void': () => this.canVoid() && this.voidReceipt(),
      },
    });
  }

  ngOnInit(): void {
    this.warehousesRead.load();
    this.receiptRead.load();
  }

  entryLink(entryId: string | null): string | null {
    return entryId ? this.organization.urlFor(`/accounting/journal-entries/${entryId}/edit`) : null;
  }

  async voidReceipt(): Promise<void> {
    const receipt = this.receipt();
    if (!receipt) return;
    const consent = await this.consequences.ask('void_receipt', { number: receipt.number });
    if (!consent) return;
    this.busy.set(true);
    this.purchasing.voidReceipt(receipt.id, consent).subscribe({
      next: (voided) => {
        this.busy.set(false);
        this.receiptRead.set(voided);
        this.notifications.showSuccess('purchasing.receipts.voided', { number: voided.number });
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'purchasing.receipts.void_failed');
      },
    });
  }

  /** Send part of one line back to the supplier (CMP-15): how many, and why. */
  async returnLine(lineId: string, description: string, available: number): Promise<void> {
    const receipt = this.receipt();
    if (!receipt) return;
    const quantityText = await this.dialog.prompt({
      title: 'purchasing.receipts.return_title',
      message: 'purchasing.receipts.return_quantity_message',
      messageParams: { description, available },
      placeholder: 'purchasing.receipts.return_quantity',
      minLength: 1,
      tooShort: 'purchasing.receipts.return_quantity_invalid',
    });
    const quantity = Number(String(quantityText ?? '').replace(',', '.'));
    if (!quantityText) return;
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > available) {
      this.notifications.showError('purchasing.receipts.return_quantity_invalid');
      return;
    }
    const consent = await this.consequences.ask('return_receipt', { quantity: this.format.number(quantity, '1.0-6'), description });
    if (!consent) return;
    this.busy.set(true);
    this.purchasing.returnGoods(receipt.id, [{ lineId, quantity }], consent).subscribe({
      next: () => {
        this.busy.set(false);
        this.notifications.showSuccess('purchasing.receipts.return_done');
        this.receiptRead.load();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.notifications.showHttpError(error, 'purchasing.receipts.return_failed');
      },
    });
  }

  goToList(): void {
    void this.router.navigateByUrl(this.organization.urlFor('/purchasing/receipts'));
  }
}
