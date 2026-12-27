import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { NavigationActionsService } from '../../../core/navigation/navigation-actions.service';
import { DocumentIntentService } from '../../../core/navigation/document-intent.service';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { LucideAngularModule, PlusCircle, RotateCw } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { StockTransfer, StockService } from '../data/stock.service';
import { STOCK_DOCUMENT_TONE } from '../adjustments/adjustment-form.page';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import type { StockDocumentStatusValue } from '@virtex/shared/types';
import { rowSections } from '../../../shared/components/action-bar';
import { stockTransferActions } from '../data/stock-transfer.actions';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { refreshable } from '../../../core/http/reads/refreshable';

/** Transfers between warehouses: drafts, and what was posted, newest first. */
@Component({
  selector: 'app-stock-transfers-page',
  standalone: true,
  imports: [VxEmptyStateComponent, ...VX_CONTEXT_MENU, FormsModule, ...VX_FORM_A11Y, RouterLink, TranslateModule, LucideAngularModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent, HasPermissionDirective, RowLinkDirective],
  templateUrl: './transfers.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StockTransfersPage implements OnInit {
  private readonly menuIntents = inject(DocumentIntentService);
  private readonly menuNavigation = inject(NavigationActionsService);

  readonly transfersMenu: ListMenuConfig<StockTransfer> = {
    resource: 'transfers',
    row: (ctx) => {
      const doc = ctx.entity as StockTransfer;
      const path = `/inventory/transfers/${doc.id}`;
      return [
        ...rowSections(stockTransferActions(doc, (action) => this.menuIntents.request(path, action))),
        { id: 'list', items: [{ id: 'refresh', label: 'actions.refresh', icon: RotateCw, run: () => this.rowsRead.load() }] },
      ];
    },
  };

  private readonly stock = inject(StockService);

  protected readonly PlusIcon = PlusCircle;
  protected readonly tones = STOCK_DOCUMENT_TONE;

  protected readonly rowsRead = refreshable(() => this.stock.transfers({ status: this.statusFilter() || undefined }), {
    failed: 'inventory.transfers.load_failed',
  });
  readonly rows = computed<StockTransfer[]>(() => this.rowsRead.value() ?? []);
  readonly statusFilter = signal<StockDocumentStatusValue | ''>('');
  readonly empty = computed(() => !this.rowsRead.loading() && !this.rowsRead.error() && this.rows().length === 0);

  ngOnInit(): void {
    this.rowsRead.load();
  }
}
