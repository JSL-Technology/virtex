import { Component, computed, effect, inject, input, linkedSignal, output, signal } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { firstValueFrom } from 'rxjs';
import { NotificationService } from '../../../core/services/notification';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { refreshable } from '../../../core/http/reads/refreshable';
import { VxErrorStateComponent } from '../../../shared/components/feedback';
import { DatasheetImportService, Dataset, IMPORT_ROW_LIMIT } from '../services/datasheet-import.service';
import type { CellContent } from './sheet-cells';
import { TranslateService } from '@ngx-translate/core';
import type { DatasheetCellType } from '@virtex/shared/types';

export type DatasheetSidebarTab = 'properties' | 'import';

const nameOf = ({ id, set }: Dataset): string => `${id}.${set}`;

/**
 * The editor's side panel: how the selected cells are shown, and bringing records of the ERP into them.
 *
 * It asked the server for modules «with their sets» and the server answers datasets with their columns,
 * so opening «Import» threw; and what it wrote was a formula that no engine or server ever had. It
 * writes the records themselves.
 */
@Component({
  selector: 'app-datasheet-sidebar',
  standalone: true,
  imports: [NonePipe, TranslateModule, VxErrorStateComponent],
  template: `
    <div class="ds-side">
      <div class="ds-side__tabs" role="tablist">
        @for (tab of tabs; track tab) {
          <button type="button" role="tab" [id]="'ds-tab-' + tab" aria-controls="ds-panel" [attr.aria-selected]="shown() === tab" [class.is-active]="shown() === tab" (click)="shown.set(tab)">
            {{ 'datasheets.' + tab | translate }}
          </button>
        }
      </div>

      <div class="ds-side__body" id="ds-panel" role="tabpanel" [attr.aria-labelledby]="'ds-tab-' + shown()">
        @if (shown() === 'properties') {
          <h3 class="ds-side__heading">{{ 'datasheets.cell_format' | translate }}</h3>
          <label class="ds-side__label" for="datasheet-cell-type">{{ 'datasheets.cell_type' | translate }}</label>
          <select id="datasheet-cell-type" class="ds-side__select" (change)="cellTypeChange.emit($any($event.target).value)">
            @for (type of cellTypes; track type) {
              <option [value]="type">{{ 'datasheets.cell_type.' + type | translate }}</option>
            }
          </select>
          <p class="ds-side__hint">{{ 'datasheets.cell_type_hint' | translate }}</p>
        } @else {
          <h3 class="ds-side__heading">{{ 'datasheets.import_wizard' | translate }}</h3>
          @if (datasetsRead.error(); as message) {
            <vx-error-state [titleKey]="message" (retry)="datasetsRead.load()" />
          }
          <label class="ds-side__label" for="datasheet-dataset">{{ 'datasheets.import_what' | translate }}</label>
          <select id="datasheet-dataset" class="ds-side__select" (change)="choose($any($event.target).value)">
            @for (dataset of datasets(); track nameOf(dataset)) {
              <option [value]="nameOf(dataset)" [selected]="dataset === chosen()">{{ 'datasheets.dataset.' + nameOf(dataset) | translate }}</option>
            }
          </select>
          @if (chosen(); as dataset) {
            <fieldset class="ds-side__box">
              <legend class="ds-side__label">{{ 'datasheets.columns_to_import' | translate }}</legend>
              @for (column of dataset.columns; track column) {
                <label class="ds-side__check">
                  <input type="checkbox" [checked]="columns().includes(column)" (change)="toggle(column)" />
                  {{ 'datasheets.column.' + column | translate }}
                </label>
              }
            </fieldset>
            <p class="ds-side__hint">{{ 'datasheets.import_hint' | translate }}</p>
            <button type="button" class="primary-button ds-side__confirm" [disabled]="!columns().length || importing()" (click)="confirmImport(dataset)">
              {{ 'datasheets.confirm_import' | translate }}
            </button>
          } @else if (datasets()) {
            <p class="ds-side__hint">{{ 'datasheets.no_import_modules' | vxNone }}</p>
          }
        }
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; }
    .ds-side { display: flex; flex-direction: column; height: 100%; background: var(--bg-primary); color: var(--text-primary); }
    .ds-side__tabs { display: flex; border-bottom: 1px solid var(--border-color); }
    .ds-side__tabs button {
      flex: 1; padding: var(--space-3) var(--space-2); background: none; border: 0; border-bottom: 2px solid transparent;
      font: inherit; font-size: var(--text-sm); font-weight: 500; color: var(--text-secondary); cursor: pointer;
    }
    .ds-side__tabs button:hover { color: var(--text-primary); }
    .ds-side__tabs button.is-active { color: var(--accent-text); border-bottom-color: var(--accent-primary); }
    .ds-side__body { flex: 1; overflow: auto; padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-2); }
    .ds-side__heading { margin: 0 0 var(--space-2); font-size: var(--text-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--text-secondary); }
    .ds-side__label { font-size: var(--text-xs); color: var(--text-secondary); }
    .ds-side__select { width: 100%; }
    .ds-side__hint { margin: 0; font-size: var(--text-xs); color: var(--text-secondary); }
    .ds-side__box { margin: 0; padding: var(--space-3); border: 0; background: var(--bg-secondary); border-radius: var(--radius-md); display: flex; flex-direction: column; gap: var(--space-1); }
    .ds-side__check { display: flex; align-items: center; gap: var(--space-2); font-size: var(--text-sm); }
    .ds-side__confirm { justify-content: center; }
  `],
})
export class DatasheetSidebarComponent {
  private readonly importService = inject(DatasheetImportService);
  private readonly notifications = inject(NotificationService);
  private readonly translate = inject(TranslateService);

  readonly activeTab = input<DatasheetSidebarTab>('properties');
  /** The format chosen for the selected cells. */
  readonly cellTypeChange = output<DatasheetCellType | 'general'>();
  /** The records to write from the selected cell, under the name of each column. */
  readonly imported = output<CellContent[][]>();

  protected readonly tabs = ['properties', 'import'] as const;
  protected readonly cellTypes = ['general', 'number', 'currency', 'date'] as const;
  protected readonly nameOf = nameOf;
  protected readonly shown = linkedSignal(() => this.activeTab());

  protected readonly datasetsRead = refreshable(() => this.importService.datasets());
  protected readonly datasets = this.datasetsRead.value;
  private readonly name = signal<string | null>(null);
  protected readonly chosen = computed(() => this.datasets()?.find((dataset) => nameOf(dataset) === this.name()) ?? this.datasets()?.[0]);
  protected readonly columns = linkedSignal(() => this.chosen()?.columns ?? []);
  protected readonly importing = signal(false);

  constructor() {
    effect(() => {
      if (this.shown() === 'import') this.datasetsRead.ensure();
    });
  }

  protected choose(name: string): void {
    this.name.set(name);
  }

  /** In the dataset's order, whatever the order they were marked in. */
  protected toggle(column: string): void {
    const kept = this.columns();
    this.columns.set((this.chosen()?.columns ?? []).filter((each) => (each === column ? !kept.includes(each) : kept.includes(each))));
  }

  protected async confirmImport(dataset: Dataset): Promise<void> {
    this.importing.set(true);
    try {
      const columns = this.columns();
      const { rows, total } = await firstValueFrom(this.importService.rows(dataset, columns));
      if (!rows.length) return this.notifications.showInfo('datasheets.import_empty');
      this.imported.emit([columns.map((column) => this.translate.instant('datasheets.column.' + column) as string), ...rows]);
      if (total > rows.length) this.notifications.showWarning('datasheets.import_cut', { limit: IMPORT_ROW_LIMIT, total });
      else this.notifications.showSuccess('datasheets.import_done', { count: rows.length });
    } catch (error) {
      this.notifications.showHttpError(error, 'datasheets.import_failed');
    } finally {
      this.importing.set(false);
    }
  }
}
