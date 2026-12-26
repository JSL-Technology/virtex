import { PERMISSIONS } from '@virtex/shared/types';
import { NavigationActionsService } from '../../../core/navigation/navigation-actions.service';
import { DocumentIntentService } from '../../../core/navigation/document-intent.service';
import { ListMenuConfig, VX_CONTEXT_MENU } from '../../../shared/components/context-menu';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { CalendarClock, LucideAngularModule, PackageX, Pencil, PlusCircle, RotateCw, Trash2 } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES, VxLocalizedNamePipe } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { VxPagerComponent } from '../../../shared/components/pager';
import { VxAmountComponent } from '../../../shared/components/amount';
import { VxBranchLabelComponent, VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { NotificationService } from '../../../core/services/notification';
import { BranchesService } from '../../../core/tenancy/branches.service';
import { FixedAsset, FixedAssetCategory, FixedAssetStatus, FixedAssetsService, hasBeenDepreciated } from '../data/fixed-assets.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { sumAmounts } from '@virtex/shared/money';

export const FIXED_ASSET_TONE: Record<FixedAssetStatus, VxTone> = { IN_USE: 'ok', SOLD: 'neutral', DISPOSED: 'neutral' };

/**
 * What a row of the register shows: on a day, what the asset stood at then and where it was; now,
 * its figures — carried at cost less depreciation and impairment (IAS 36) while in use, nothing
 * once it has left.
 */
export function figuresOf(asset: FixedAsset): { cost: number; accumulatedDepreciation: number; bookValue: number; branchId: string | null } {
  if (asset.onDay) return asset.onDay;
  return {
    cost: asset.cost,
    accumulatedDepreciation: asset.accumulatedDepreciation,
    bookValue: asset.status === 'IN_USE' ? asset.bookValue : 0,
    branchId: asset.branchId,
  };
}

/**
 * The fixed-asset register (audit H-21): what the company owns, what it cost, what has been
 * written off and what each is worth today — Odoo's *Assets*, NetSuite's *Fixed Assets*, SAP's
 * asset explorer. The server kept the register; nothing on screen showed it.
 */
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
@Component({
  selector: 'app-fixed-assets-page',
  standalone: true,
  imports: [CanOpenDirective, ...VX_CONTEXT_MENU, 
    FormsModule, ...VX_FORM_A11Y,
    RouterLink,
    TranslateModule,
    VxLocalizedNamePipe,
    LucideAngularModule,
    ...FORMAT_PIPES,
    ListShellComponent,
    VxBadgeComponent,
    VxPagerComponent,
    VxAmountComponent,
    VxBranchPickerComponent,
    VxBranchLabelComponent,
    VxDateFieldComponent,
    HasPermissionDirective,
    RowLinkDirective,
  ],
  templateUrl: './fixed-assets.page.html',
  styleUrls: ['../../../shared/styles/document-list.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FixedAssetsPage implements OnInit {
  private readonly menuIntents = inject(DocumentIntentService);
  private readonly menuNavigation = inject(NavigationActionsService);

  readonly assetsMenu: ListMenuConfig<FixedAsset> = {
    resource: 'fixed-assets',
    relationshipMapType: 'FIXED_ASSET',
    row: (ctx) => {
      const asset = ctx.entity as FixedAsset;
      const path = `/accounting/fixed-assets/${asset.id}`;
      const ask = (action: string) => this.menuIntents.request(path, action);
      return [
        {
          id: 'document',
          items: [
            { id: 'edit', label: 'fixed_assets.document.edit', icon: Pencil, permission: PERMISSIONS.FIXED_ASSETS_MANAGE, visible: () => asset.status === 'IN_USE', run: () => this.menuNavigation.open(`/accounting/fixed-assets/${asset.id}/edit`, 'preview') },
            { id: 'dispose', label: 'fixed_assets.document.dispose', icon: PackageX, permission: PERMISSIONS.FIXED_ASSETS_DISPOSE, visible: () => asset.status === 'IN_USE', run: () => this.menuNavigation.open(`/accounting/fixed-assets/${asset.id}/dispose`, 'preview') },
          ],
        },
        {
          id: 'corrections',
          items: [
            { id: 'delete', label: 'fixed_assets.document.delete', icon: Trash2, danger: true, permission: PERMISSIONS.FIXED_ASSETS_MANAGE, visible: () => asset.status === 'IN_USE' && !hasBeenDepreciated(asset), run: () => ask('delete') },
          ],
        },
        { id: 'list', items: [{ id: 'refresh', label: 'actions.refresh', icon: RotateCw, run: () => this.load() }] },
      ];
    },
  };

  private readonly assets = inject(FixedAssetsService);
  private readonly notifications = inject(NotificationService);
  protected readonly branches = inject(BranchesService);

  protected readonly NewIcon = PlusCircle;
  protected readonly RunIcon = CalendarClock;
  protected readonly tones = FIXED_ASSET_TONE;

  readonly rows = signal<FixedAsset[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly pageSize = signal(50);
  readonly search = signal('');
  readonly statusFilter = signal<FixedAssetStatus | ''>('IN_USE');
  readonly branchFilter = signal<string | null>(null);
  readonly categoryFilter = signal<string | null>(null);
  /**
   * The register on a day (FINB-16): what was held then — whatever became of it since —, at what it
   * stood at and where it was, by its transfers. Empty: the register now.
   */
  readonly asOf = signal('');
  /** The categories the register can be narrowed by: every one, the inactive too. */
  readonly categories = signal<FixedAssetCategory[]>([]);
  readonly empty = computed(() => !this.loading() && !this.error() && this.rows().length === 0);

  /** The register's totals on this page: what the visible assets cost and are carried at. */
  readonly totals = computed(() => {
    const cents = (pick: (asset: ReturnType<typeof figuresOf>) => number) =>
      sumAmounts(this.rows().map((asset) => pick(figuresOf(asset))));
    return {
      cost: cents((figures) => figures.cost),
      accumulated: cents((figures) => figures.accumulatedDepreciation),
      book: cents((figures) => figures.bookValue),
    };
  });

  protected readonly figuresOf = figuresOf;

  ngOnInit(): void {
    this.assets.listCategories(true).subscribe({ next: (categories) => this.categories.set(categories), error: () => this.categories.set([]) });
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.assets
      .list({
        // On a day, what was held then defines the list: its status now does not narrow it.
        status: this.asOf() ? null : this.statusFilter() || null,
        search: this.search().trim() || null,
        branchId: this.branchFilter(),
        categoryId: this.categoryFilter(),
        asOf: this.asOf() || null,
        page: this.page(),
        pageSize: this.pageSize(),
      })
      .subscribe({
        next: (result) => {
          this.rows.set(result.rows);
          this.total.set(result.total);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.error.set(this.notifications.httpErrorMessage(error, 'fixed_assets.page.load_failed'));
          this.loading.set(false);
        },
      });
  }

  applyFilters(): void {
    this.page.set(1);
    this.load();
  }

  goToPage(page: number): void {
    this.page.set(page);
    this.load();
  }

  changePageSize(size: number): void {
    this.pageSize.set(size);
    this.applyFilters();
  }

  /** `IN_USE` → `fixed_assets.status.in_use`. */
  statusKey(status: FixedAssetStatus): string {
    return `fixed_assets.status.${status.toLowerCase()}`;
  }
}
