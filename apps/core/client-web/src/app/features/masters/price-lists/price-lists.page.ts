import { Component, ChangeDetectionStrategy, signal, inject, OnInit } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideAngularModule, PlusCircle, Edit, Trash2 } from 'lucide-angular';
import { PriceList } from '../../../core/models/price-list.model';
import { PriceListsService } from '../../../core/api/price-lists.service';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';

@Component({
  selector: 'app-price-lists-page',
  imports: [HasPermissionDirective, RowLinkDirective, ...VX_SORT, CanOpenDirective, RouterLink, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxBadgeComponent],
  templateUrl: './price-lists.page.html',
  styleUrls: ['./price-lists.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PriceListsPage implements OnInit {
  private readonly translate = inject(TranslateService);
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.priceLists(), { items: (list) => list.items.length, status: (list) => this.translate.instant('masters.price_lists.status_label.' + list.status) });
  private readonly consequences = inject(ConsequencesService);
  protected readonly PlusCircleIcon = PlusCircle;
  protected readonly EditIcon = Edit;
  protected readonly TrashIcon = Trash2;

  private priceListsService = inject(PriceListsService);
  private notificationService = inject(NotificationService);

  priceLists = signal<PriceList[]>([]);
  isLoading = signal(true);

  ngOnInit(): void {
    this.loadPriceLists();
  }

  loadPriceLists(): void {
    this.isLoading.set(true);
    this.priceListsService.getPriceLists().subscribe({
      next: (data) => {
        this.priceLists.set(data);
        this.isLoading.set(false);
      },
      error: () => {
        this.notificationService.showError('masters.price_lists.price_lists_could_not_loaded');
        this.isLoading.set(false);
      },
    });
  }

  async deletePriceList(list: PriceList): Promise<void> {
    const consent = await this.consequences.ask('delete_price_list', { name: list.name });
    if (consent) {
      this.priceListsService.deletePriceList(list.id, consent).subscribe({
        next: () => {
          this.notificationService.showSuccess('masters.price_lists.price_list_deleted');
          this.loadPriceLists();
        },
        error: (error: unknown) => {
          this.notificationService.showHttpError(error, 'masters.price_lists.price_list_could_not_deleted');
        }
      });
    }
  }

  statusTone(status: PriceList['status']): VxTone {
    if (status === 'Active') return 'ok';
    if (status === 'Inactive') return 'neutral';
    return 'draft';
  }
}
