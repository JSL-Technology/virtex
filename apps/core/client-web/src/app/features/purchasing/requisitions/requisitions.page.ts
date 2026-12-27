import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { NavigationActionsService } from '../../../core/navigation/navigation-actions.service';
import { DocumentIntentService } from '../../../core/navigation/document-intent.service';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { RouterLink } from '@angular/router';
import { LucideAngularModule, PlusCircle, RotateCw } from 'lucide-angular';
import { TranslateService } from '@ngx-translate/core';
import { refreshable } from '../../../core/http/reads/refreshable';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import type { PurchaseRequisitionStatusValue } from '@virtex/shared/types';
import { ListShellComponent } from '../../../shared/components/gestures';
import { PurchaseRequisition, PurchasingService } from '../../../core/api/purchasing.service';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { rowSections } from '../../../shared/components/action-bar';
import { purchaseRequisitionActions } from '../data/purchase-requisition.actions';

/** Lo que significa cada estado de una solicitud. El color lo pone `vx-badge`, una vez. */
const STATUS_TONE: Record<PurchaseRequisitionStatusValue, VxTone> = {
  DRAFT: 'draft',
  PENDING_APPROVAL: 'warning',
  APPROVED: 'ok',
  REJECTED: 'danger',
  CONVERTED_TO_PO: 'info',
};

/**
 * Purchase requisitions: somebody asking to buy something.
 *
 * ## What this was
 *
 * Three requisitions written into the component — `REQ-001 Ana Pérez IT $2,500.00` and two more —
 * with a "department" column the data model never had and requester names that belong to nobody.
 * The endpoint existed the whole time and this screen never called it.
 */
@Component({
  selector: 'app-requisitions-page',
  standalone: true,
  imports: [...VX_CONTEXT_MENU, ...VX_SORT, RowLinkDirective, CanOpenDirective, RouterLink, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent],
  templateUrl: './requisitions.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RequisitionsPage implements OnInit {
  private readonly menuIntents = inject(DocumentIntentService);
  private readonly menuNavigation = inject(NavigationActionsService);

  readonly requisitionsMenu: ListMenuConfig<PurchaseRequisition> = {
    resource: 'purchase-requisitions',
    relationshipMapType: 'PURCHASE_REQUISITION',
    row: (ctx) => {
      const req = ctx.entity as PurchaseRequisition;
      const path = `/purchasing/requisitions/${req.id}/edit`;
      return [
        ...rowSections(purchaseRequisitionActions(req, (action) => this.menuIntents.request(path, action))),
        { id: 'list', items: [{ id: 'refresh', label: 'actions.refresh', icon: RotateCw, run: () => this.requisitionsRead.load() }] },
      ];
    },
  };

  private readonly translate = inject(TranslateService);
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.requisitions(), { items: (req) => this.itemCount(req), status: (req) => this.translate.instant('purchasing.requisitions.status_label.' + req.status) });
  private readonly purchasing = inject(PurchasingService);

  protected readonly PlusCircleIcon = PlusCircle;

  protected readonly requisitionsRead = refreshable(() => this.purchasing.listRequisitions());
  readonly requisitions = computed<PurchaseRequisition[]>(() => this.requisitionsRead.value()?.rows ?? []);

  ngOnInit(): void {
    this.requisitionsRead.load();
  }

  statusTone(status: PurchaseRequisitionStatusValue): VxTone {
    return STATUS_TONE[status] ?? 'neutral';
  }

  /** How many things were asked for. The old screen showed a department the model never had. */
  itemCount(requisition: PurchaseRequisition): number {
    return requisition.lines?.length ?? 0;
  }
}
