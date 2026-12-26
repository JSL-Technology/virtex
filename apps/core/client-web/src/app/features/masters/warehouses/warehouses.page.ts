import { RouterLink } from '@angular/router';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { VxBranchLabelComponent, VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import { BranchesService } from '../../../core/tenancy/branches.service';
import { Component, ChangeDetectionStrategy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { LucideAngularModule, PlusCircle } from 'lucide-angular';
import { TranslateModule, VxLocalizedNamePipe } from '@virtex/shared/ui-i18n';

import { ListShellComponent } from '../../../shared/components/gestures';
import { Warehouse, WarehousesService } from '../../../core/api/warehouses.service';
import { ErrorHandlerService } from '../../../core/services/error-handler.service';
import { NotificationService } from '../../../core/services/notification';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { CanOpenDirective } from '../../../core/modules/can-open.directive';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { VxNameTranslationsComponent } from '../../../shared/components/name-translations';
import type { LocalizedName } from '@virtex/shared/types';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';

/**
 * Where stock is held.
 *
 * ## What this replaces
 *
 * Three invented sites with invented managers — Almacén Principal / Carlos Pérez, Almacén de
 * Santiago / María Rodríguez, Almacén Zona Franca / Ana Gómez — held in a signal in this component,
 * with no request made and a "New warehouse" button wired to nothing. The `warehouses` table held
 * zero rows and `/wms/warehouses` had answered full CRUD the whole time. Someone configuring the
 * company believed they had three warehouses; stock could be assigned to none of them.
 *
 * `manager` is gone from the columns because there is no such field: it was part of the fiction.
 */
@Component({
  selector: 'app-warehouses-page',
  standalone: true,
  imports: [VxEmptyStateComponent, ...VX_SORT, CanOpenDirective, RouterLink, HasPermissionDirective, LucideAngularModule, TranslateModule, VxLocalizedNamePipe, ListShellComponent, FormsModule, ...VX_FORM_A11Y, VxBadgeComponent, VxBranchPickerComponent, VxBranchLabelComponent, VxNameTranslationsComponent],
  templateUrl: './warehouses.page.html',
  styleUrls: ['./warehouses.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WarehousesPage implements OnInit {
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.warehouses());
  protected readonly PlusCircleIcon = PlusCircle;

  private readonly api = inject(WarehousesService);
  private readonly errors = inject(ErrorHandlerService);
  private readonly notifications = inject(NotificationService);

  readonly warehouses = signal<Warehouse[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);

  readonly creating = signal(false);
  readonly draftName = signal('');
  readonly draftCode = signal('');
  readonly draftCity = signal('');
  readonly draftBranch = signal<string | null>(null);
  readonly draftTranslations = signal<LocalizedName>({});
  protected readonly branches = inject(BranchesService);

  /**
   * The warehouse being renamed: its name as the books keep it, and in the other languages. The
   * screen only created warehouses, so a name — and how it reads in another language — could not
   * be corrected once given.
   */
  readonly renaming = signal<Warehouse | null>(null);
  readonly renameName = signal('');
  readonly renameTranslations = signal<LocalizedName>({});

  readonly canSave = computed(() => !this.saving() && this.draftName().trim().length > 0);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.list().subscribe({
      next: (list) => {
        this.warehouses.set(list ?? []);
        this.loading.set(false);
      },
      error: (err: HttpErrorResponse) => {
        this.error.set(this.errors.keyFor(err));
        this.loading.set(false);
      },
    });
  }

  toggleCreate(): void {
    this.creating.update((open) => !open);
    if (!this.creating()) this.resetDraft();
  }

  /** Set when Save was pressed with no name: the field says so (QA R3-B08). */
  readonly nameMissing = signal(false);

  save(): void {
    if (this.saving()) return;
    if (!this.draftName().trim()) {
      // The button used to be disabled with nothing saying why; now it explains and points.
      this.nameMissing.set(true);
      this.notifications.showError('masters.warehouses.name_required');
      document.getElementById('warehouse-name')?.focus();
      return;
    }
    this.nameMissing.set(false);
    this.saving.set(true);
    this.api
      .create({
        name: this.draftName().trim(),
        nameTranslations: this.draftTranslations(),
        code: this.draftCode().trim() || undefined,
        city: this.draftCity().trim() || undefined,
        branchId: this.draftBranch() ?? undefined,
      })
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.creating.set(false);
          this.resetDraft();
          this.notifications.showSuccess('masters.warehouses.created');
          this.load();
        },
        error: (err: HttpErrorResponse) => {
          this.saving.set(false);
          this.notifications.showError(this.errors.keyFor(err));
        },
      });
  }

  /** Where stock goes when a document names no warehouse; the server moves the designation. */
  makeDefault(warehouse: Warehouse): void {
    this.api.update(warehouse.id, { isDefault: true }).subscribe({
      next: () => {
        this.notifications.showSuccess('masters.warehouses.default_set', { name: warehouse.name });
        this.load();
      },
      error: (err: HttpErrorResponse) => this.notifications.showHttpError(err, 'masters.warehouses.update_failed'),
    });
  }

  /**
   * Close or reopen. The server refuses to close the default warehouse or one that still holds
   * stock — and says which, so the reason reaches the person who asked.
   */
  setActive(warehouse: Warehouse, active: boolean): void {
    this.api.update(warehouse.id, { isActive: active }).subscribe({
      next: () => {
        this.notifications.showSuccess(active ? 'masters.warehouses.reopened' : 'masters.warehouses.closed', { name: warehouse.name });
        this.load();
      },
      error: (err: HttpErrorResponse) => this.notifications.showHttpError(err, 'masters.warehouses.update_failed'),
    });
  }

  startRename(warehouse: Warehouse): void {
    this.renameName.set(warehouse.name);
    this.renameTranslations.set({ ...(warehouse.nameTranslations ?? {}) });
    this.renaming.set(warehouse);
  }

  cancelRename(): void {
    this.renaming.set(null);
  }

  saveRename(): void {
    const warehouse = this.renaming();
    const name = this.renameName().trim();
    if (!warehouse || this.saving()) return;
    if (!name) {
      this.notifications.showError('masters.warehouses.name_required');
      document.getElementById('warehouse-rename')?.focus();
      return;
    }
    this.saving.set(true);
    this.api.update(warehouse.id, { name, nameTranslations: this.renameTranslations() }).subscribe({
      next: () => {
        this.saving.set(false);
        this.renaming.set(null);
        this.notifications.showSuccess('masters.warehouses.renamed', { name });
        this.load();
      },
      error: (err: HttpErrorResponse) => {
        this.saving.set(false);
        this.notifications.showHttpError(err, 'masters.warehouses.update_failed');
      },
    });
  }

  private resetDraft(): void {
    this.draftName.set('');
    this.draftCode.set('');
    this.draftCity.set('');
    this.draftBranch.set(null);
    this.draftTranslations.set({});
  }
}
