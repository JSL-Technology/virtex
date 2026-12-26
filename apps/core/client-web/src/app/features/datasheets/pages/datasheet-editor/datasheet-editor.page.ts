import { Component, OnInit, inject, linkedSignal, signal, viewChild } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FORMAT_PIPES, LocaleStore, TranslateModule } from '@virtex/shared/ui-i18n';
import { TranslateService } from '@ngx-translate/core';
import { Database, FileSpreadsheet, LucideAngularModule, PanelRight, RefreshCw, Save } from 'lucide-angular';
import { firstValueFrom, forkJoin, of } from 'rxjs';
import { NotificationService } from '../../../../core/services/notification';
import { ViewportService } from '../../../../core/services/viewport.service';
import { TAB_CONTEXT } from '../../../../core/tabs/tab-context';
import { injectScreenAccess } from '../../../../core/modules/screen-access';
import { VxErrorStateComponent } from '../../../../shared/components/feedback';
import { EditOnlyDirective } from '../../../../shared/directives/edit-only.directive';
import { DatasheetGridComponent, SelectedCell } from '../../components/datasheet-grid.component';
import { DatasheetSidebarComponent } from '../../components/datasheet-sidebar.component';
import { DatasheetSheet, DatasheetVariablesService, ERPVariable } from '../../services/datasheet-variables.service';

@Component({
  selector: 'app-datasheet-editor',
  standalone: true,
  imports: [DatasheetGridComponent, DatasheetSidebarComponent, EditOnlyDirective, LucideAngularModule, TranslateModule, VxErrorStateComponent, ...FORMAT_PIPES],
  styleUrl: './datasheet-editor.page.scss',
  template: `
    @if (loadError(); as error) {
      <vx-error-state [titleKey]="error" (retry)="open()" />
    }
    @if (book(); as book) {
      <div class="editor-container">
        <h1 class="sr-only">{{ bookName() || ('datasheets.book_name' | translate) }}</h1>
        <div class="toolbar">
          <div class="toolbar-left">
            <div class="book-info">
              <div class="icon-wrapper">
                <lucide-icon [img]="FileSpreadsheetIcon" [size]="18" aria-hidden="true"></lucide-icon>
              </div>
              <input type="text" maxlength="200" [readOnly]="!access.canEdit()" [attr.aria-label]="'datasheets.book_name' | translate" [value]="bookName()" (input)="bookName.set($any($event.target).value); changed()" />
            </div>
            <div class="separator"></div>
            <div class="actions">
              <button appEditOnly type="button" (click)="saveBook()" [disabled]="saving()" class="icon-button" [title]="'datasheets.save' | translate" [attr.aria-label]="'datasheets.save' | translate">
                <lucide-icon [img]="SaveIcon" [size]="18"></lucide-icon>
              </button>
              <button type="button" (click)="refreshGrid()" class="icon-button" [title]="'datasheets.refresh_data' | translate" [attr.aria-label]="'datasheets.refresh_data' | translate">
                <lucide-icon [img]="RefreshIcon" [size]="18"></lucide-icon>
              </button>
              <div class="separator"></div>
              <div appEditOnly class="mode-toggle">
                 <span class="mode-label">{{ (takenAt() ? 'datasheets.mode_snapshot' : 'datasheets.mode_live') | translate }}</span>
                 <button type="button" role="switch" [attr.aria-checked]="!takenAt()" [attr.aria-label]="'datasheets.mode_live' | translate" (click)="toggleMode()" class="toggle-switch" [class.active]="!takenAt()">
                    <div class="toggle-dot"></div>
                 </button>
              </div>
              @if (takenAt(); as moment) {
                <span class="snapshot-moment">{{ 'datasheets.values_as_of' | translate: { when: moment | vxDate: 'dateTime' } }}</span>
              }
            </div>
          </div>

          <!-- History, Share and Insert chart were buttons with nothing behind them (QA R3-A06); they
               return when they do something. «Import from the ERP» opens the wizard. -->
          <div class="toolbar-right">
            <button appEditOnly type="button" class="secondary-button" (click)="sidebarTab.set('import'); panelOpen.set(true)">
              <lucide-icon [img]="DatabaseIcon" [size]="16" aria-hidden="true"></lucide-icon>
              {{ 'datasheets.import_erp' | translate }}
            </button>
            <button appEditOnly type="button" class="icon-button" [attr.aria-pressed]="panelOpen()" (click)="panelOpen.set(!panelOpen())"
                    [title]="'datasheets.panel' | translate" [attr.aria-label]="'datasheets.panel' | translate">
              <lucide-icon [img]="PanelIcon" [size]="18" aria-hidden="true"></lucide-icon>
            </button>
          </div>
        </div>

        <!-- What the selected cell holds; Enter writes it. -->
        <div class="formula-bar">
          <div class="cell-address" [attr.aria-label]="'datasheets.cell_address' | translate: { address: cell().address }" role="status">{{ cell().address }}</div>
          <div class="separator"></div>
          <div class="fx-icon" aria-hidden="true">fx</div>
          <input
            #formula
            type="text"
            autocomplete="off"
            [readOnly]="!access.canEdit()"
            [value]="cell().content"
            (input)="suggestFor(formula.value)"
            (keydown.enter)="write(formula.value)"
            (keydown.escape)="formula.value = cell().content; suggestions.set([])"
            [attr.aria-label]="'datasheets.formula' | translate" [placeholder]="'datasheets.formula_placeholder' | translate"
          />

          @if (suggestions().length) {
            <div class="autocomplete-menu">
               <div class="menu-header">{{ 'datasheets.erp_variables' | translate }}</div>
               <div class="suggestions-list">
                 @for (variable of suggestions(); track variable.nameEn) {
                   <button type="button" (click)="useVariable(variable, formula)" class="suggestion-item">
                     <span class="item-header">
                       <span class="variable-name">{{ nameOf(variable) }}</span>
                       <span class="module-badge">{{ 'datasheets.variable_module.' + variable.module.toLowerCase() | translate }}</span>
                     </span>
                     <span class="item-description">{{ 'datasheets.variable.' + variable.nameEn.toLowerCase() | translate }}</span>
                   </button>
                 }
               </div>
            </div>
          }
        </div>

        <div class="grid-area">
          <div class="spreadsheet-container">
             <app-datasheet-grid
               [readOnly]="!access.canEdit()"
               [variables]="book.variables"
               [cells]="book.sheet?.cells ?? null"
               [snapshot]="book.sheet?.snapshot ?? null"
               (selected)="cell.set($event); suggestions.set([])"
               (edited)="changed()"
             />
          </div>

          <!-- The panel formats cells and imports into them: a reader has nothing to do in it. -->
          @if (access.canEdit()) {
            <div class="sidebar-container" [hidden]="!panelOpen()">
              <app-datasheet-sidebar [activeTab]="sidebarTab()" (imported)="insert($event)" (cellTypeChange)="grid()?.setCellType($event)" />
            </div>
          }
        </div>

        <!-- One sheet: a second tab and a «+» that did nothing implied a multi-sheet book that does
             not exist (QA R3-A06). -->
        <div class="footer">
          <span class="tab-button active">{{ 'datasheets.sheet_numbered' | translate: { number: 1 } }}</span>
        </div>
      </div>
    }
  `,
})
export class DatasheetEditorPage implements OnInit {
  /** Whoever may only look at the book reads it: no name, cells or mode to change (V-06). */
  protected readonly access = injectScreenAccess();
  private readonly viewport = inject(ViewportService);
  private readonly notificationService = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly locale = inject(LocaleStore);
  private readonly route = inject(ActivatedRoute);
  private readonly variablesService = inject(DatasheetVariablesService);
  /** Optional: also reachable through the router outlet, where there is no tab to rename. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  protected readonly grid = viewChild(DatasheetGridComponent);

  protected readonly SaveIcon = Save;
  protected readonly RefreshIcon = RefreshCw;
  protected readonly DatabaseIcon = Database;
  protected readonly PanelIcon = PanelRight;
  protected readonly FileSpreadsheetIcon = FileSpreadsheet;

  protected readonly bookName = signal('');
  protected readonly sidebarTab = signal<'properties' | 'import'>('properties');
  /** Beside the sheet; on a phone it would cover it, so it opens when asked for. */
  protected readonly panelOpen = linkedSignal(() => !this.viewport.compact());
  protected readonly cell = signal<SelectedCell>({ address: 'A1', content: '' });
  protected readonly suggestions = signal<ERPVariable[]>([]);
  protected readonly saving = signal(false);

  /** When the figures of a «snapshot» are from; `null` in a live book. */
  protected readonly takenAt = signal<string | null>(null);

  /**
   * The book could not be read. The grid would then be blank under the real book's id, and saving
   * it would replace the person's cells with nothing: the editor is not shown and does not save.
   */
  readonly loadError = signal<string | null>(null);

  /**
   * What the grid is built with, once: the figures it can use and the sheet it opens on. `null` until
   * both are known, so that what is on the grid is always the book and saving it saves the book.
   */
  protected readonly book = signal<{ variables: ERPVariable[]; sheet: DatasheetSheet | null } | null>(null);
  private bookId: string | undefined;
  private sheetId: string | undefined;

  ngOnInit(): void {
    if (this.access.canEdit()) this.tab?.registerSaveHandler(() => this.saveBook());
    void this.open();
  }

  protected async open(): Promise<void> {
    this.loadError.set(null);
    const id = this.route.snapshot.paramMap.get('id');
    const saved = id && id !== 'new' ? this.variablesService.getBook(id) : of(null);
    try {
      const [variables, book] = await firstValueFrom(forkJoin([this.variablesService.getVariables(), saved]));
      const sheet = book?.sheets?.[0] ?? null;
      this.bookId = book?.id;
      this.sheetId = sheet?.id;
      this.bookName.set(book?.name ?? this.translate.instant('datasheets.untitled_book'));
      //  La hoja se llama por su nombre, no por el UUID con el que se abrió la pestaña.
      if (book) this.tab?.setTitle(book.name);
      this.takenAt.set(book?.mode === 'snapshot' ? (sheet?.snapshot?.takenAt ?? new Date().toISOString()) : null);
      this.book.set({ variables, sheet });
    } catch (error) {
      this.loadError.set(this.notificationService.httpErrorMessage(error, 'datasheets.load_failed'));
    }
  }

  /** A snapshot keeps the figures as they are now; going live asks for today's. */
  protected toggleMode(): void {
    this.changed();
    if (!this.takenAt()) return this.takenAt.set(new Date().toISOString());
    this.takenAt.set(null);
    this.grid()?.refresh();
  }

  /** Today's figures. In a snapshot, they become the ones it keeps. */
  protected refreshGrid(): void {
    this.grid()?.refresh();
    if (!this.takenAt()) return;
    this.takenAt.set(new Date().toISOString());
    this.changed();
  }

  /** The imported rows go into the sheet: where the panel covers it, it steps aside to show them. */
  protected insert(rows: Parameters<DatasheetGridComponent['insertRows']>[0]): void {
    this.grid()?.insertRows(rows);
    if (this.viewport.compact()) this.panelOpen.set(false);
  }

  /** Closing the window asks before losing it. */
  protected changed(): void {
    if (this.access.canEdit()) this.tab?.markDirty();
  }

  protected readonly nameOf = (variable: ERPVariable): string => (this.locale.language() === 'es' ? variable.nameEs : variable.nameEn);

  /** The figures whose name, in either language, holds the word being typed in a formula. */
  protected suggestFor(text: string): void {
    const word = /^=.*?([A-Za-z_]\w*)?$/.exec(text)?.[1]?.toUpperCase() ?? '';
    const matches = (variable: ERPVariable) => variable.nameEn.includes(word) || variable.nameEs.includes(word);
    this.suggestions.set(text === '=' || word ? (this.book()?.variables ?? []).filter(matches) : []);
  }

  /** Put the figure where its name was being typed. One that needs a parameter waits for it. */
  protected useVariable(variable: ERPVariable, field: HTMLInputElement): void {
    const parameters = variable.params?.length ? '("' : '()';
    field.value = field.value.replace(/[A-Za-z_]\w*$/, '') + this.nameOf(variable) + parameters;
    this.suggestions.set([]);
    if (variable.params?.length) return field.focus();
    this.write(field.value);
  }

  protected write(content: string): void {
    if (!this.access.canEdit()) return;
    this.suggestions.set([]);
    this.grid()?.setContent(content);
  }

  /** `true` if it is kept, which is what the window asks before closing. */
  protected async saveBook(): Promise<boolean> {
    const grid = this.grid();
    if (!grid || !this.access.canEdit() || this.saving()) return false;
    this.saving.set(true);
    const name = this.bookName().trim() || (this.translate.instant('datasheets.untitled_book') as string);
    const takenAt = this.takenAt();
    try {
      const saved = await firstValueFrom(
        this.variablesService.saveBook({
          id: this.bookId,
          name,
          mode: takenAt ? 'snapshot' : 'live',
          sheets: [
            {
              id: this.sheetId,
              name: this.translate.instant('datasheets.sheet_numbered', { number: 1 }),
              index: 0,
              cells: grid.getCells(),
              snapshot: takenAt ? { takenAt, values: grid.figuresNow() } : null,
            },
          ],
        }),
      );
      const isNew = !this.bookId;
      // They keep their ids, so the next save updates the book and its sheet instead of adding others.
      this.bookId = saved.id;
      this.sheetId = saved.sheets?.[0]?.id;
      this.tab?.markClean();
      // The window is the book's from now on: reloading it opens the book, not another blank sheet.
      if (isNew) this.tab?.replaceRoute(`/datasheets/${saved.id}`, { title: name });
      else this.tab?.setTitle(name);
      this.notificationService.showSuccess('dialog.notify.workbook_saved');
      return true;
    } catch (error) {
      this.notificationService.showHttpError(error, 'datasheets.save_failed');
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}
