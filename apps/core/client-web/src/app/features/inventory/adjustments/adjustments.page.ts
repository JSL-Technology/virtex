import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { NavigationActionsService } from '../../../core/navigation/navigation-actions.service';
import { DocumentIntentService } from '../../../core/navigation/document-intent.service';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { Ban, CheckCircle, LucideAngularModule, PlusCircle, RotateCw } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { InventoryAdjustment, StockService } from '../data/stock.service';
import { STOCK_DOCUMENT_TONE } from './adjustment-form.page';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import type { StockDocumentStatusValue } from '@virtex/shared/types';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { refreshable } from '../../../core/http/reads/refreshable';

/** Inventory adjustments: drafts waiting to be posted, and what was posted, newest first. */
@Component({
  selector: 'app-inventory-adjustments-page',
  standalone: true,
  imports: [VxEmptyStateComponent, ...VX_CONTEXT_MENU, FormsModule, ...VX_FORM_A11Y, RouterLink, TranslateModule, LucideAngularModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent, HasPermissionDirective, RowLinkDirective],
  templateUrl: './adjustments.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InventoryAdjustmentsPage implements OnInit {
  private readonly menuIntents = inject(DocumentIntentService);
  private readonly menuNavigation = inject(NavigationActionsService);

  readonly adjustmentsMenu: ListMenuConfig<InventoryAdjustment> = {
    resource: 'adjustments',
    relationshipMapType: 'INVENTORY_ADJUSTMENT',
    row: (ctx) => {
      const doc = ctx.entity as InventoryAdjustment;
      const path = `/inventory/adjustments/${doc.id}`;
      const ask = (action: string) => this.menuIntents.request(path, action);
      return [
        {
          id: 'document',
          items: [
            { id: 'post', label: 'inventory.adjustments.post', icon: CheckCircle, permission: 'inventory:adjust', visible: () => doc.status === 'DRAFT', run: () => ask('post') },
          ],
        },
        {
          id: 'corrections',
          items: [
            { id: 'cancel', label: 'inventory.adjustments.cancel_document', icon: Ban, danger: true, permission: 'inventory:adjust', visible: () => doc.status === 'DRAFT', run: () => ask('cancel') },
          ],
        },
        { id: 'list', items: [{ id: 'refresh', label: 'actions.refresh', icon: RotateCw, run: () => this.rowsRead.load() }] },
      ];
    },
  };

  private readonly stock = inject(StockService);

  protected readonly PlusIcon = PlusCircle;
  protected readonly tones = STOCK_DOCUMENT_TONE;

  protected readonly rowsRead = refreshable(() => this.stock.adjustments({ status: this.statusFilter() || undefined }), {
    failed: 'inventory.adjustments.load_failed',
  });
  readonly rows = computed<InventoryAdjustment[]>(() => this.rowsRead.value() ?? []);
  readonly statusFilter = signal<StockDocumentStatusValue | ''>('');
  readonly empty = computed(() => !this.rowsRead.loading() && !this.rowsRead.error() && this.rows().length === 0);

  ngOnInit(): void {
    this.rowsRead.load();
  }
}
