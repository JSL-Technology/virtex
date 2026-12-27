import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TranslateModule, tenantToday } from '@virtex/shared/ui-i18n';
import { environment } from '../../../../../environments/environment';
import { NotificationService } from '../../../../core/services/notification';
import { DialogService } from '../../../../core/services/dialog.service';
import { TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import { NumberSeriesView, formatSeriesNumber, isValidSeriesPattern } from '@virtex/shared/types';
import { SettingsChanges, SettingsSaveBarComponent, SettingsShellService } from '../../shell';

type SeriesDraft = { prefix: string; pattern: string; nextNumber: number };

/**
 * The numbering of every document the company issues (QA M-09; ARQ-04).
 *
 * One row per series — per document type, and per journal for journal entries — from
 * `number_series`, the single mechanism every module numbers through. Prefix, format and next
 * number are editable. The next number only moves forward: the API refuses to move it back, because
 * a lower number may already be on an issued document. A series that restarts every year must keep
 * `{year}` in its format, or the second year would repeat the first one's numbers. Fiscal numbering
 * (NCF, e-CF) is not this: it is the ranges the authority grants, in «Comprobantes fiscales».
 *
 * One save for the table, not one per row: a «Guardar» per row was a fourth way of saving in
 * Settings (CG-15). Saving says what changes first — a new prefix or format applies to documents
 * from now on, and a jump in the number leaves a gap the series will show (CG-19). The preview is
 * built by `formatSeriesNumber`, the function the API numbers with, so what is shown is what will
 * be issued.
 */
@Component({
  selector: 'app-sequence-settings-page',
  standalone: true,
  imports: [TranslateModule, RouterLink, SettingsSaveBarComponent],
  templateUrl: './sequences.page.html',
  styleUrls: ['./sequences.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SequenceSettingsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly notifications = inject(NotificationService);
  private readonly dialog = inject(DialogService);
  private readonly translate = inject(TranslateService);
  private readonly shell = inject(SettingsShellService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private readonly url = `${environment.apiUrl}/number-series`;

  readonly rows = signal<NumberSeriesView[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly saving = signal(false);
  /** The server refused to show the numbering at all: retrying will not change that (CG-17). */
  readonly forbidden = signal(false);
  readonly canEdit = computed(() => this.shell?.canEdit() ?? true);
  /** Edits by series id, until saved. */
  readonly drafts = signal<Record<string, SeriesDraft>>({});
  /** The format tokens, passed as parameters so the reader sees them as they are typed. */
  readonly tokens = { prefix: '{prefix}', year: '{year}', number: '{number}', digits: '{number:N}' } as const;
  /**
   * The year a yearly series shows in its preview before it has numbered anything: the company's,
   * on its own clock, as the server numbers it (not the browser's).
   */
  private readonly thisYear = Number(tenantToday().slice(0, 4));

  /** Rows with an edit that differs from what is saved. */
  readonly changedRows = computed(() => this.rows().filter((row) => this.changed(row)));
  readonly dirty = computed(() => this.changedRows().length > 0);
  readonly invalid = computed(() => this.rows().some((row) => this.goesBack(row) || this.patternInvalid(row)));

  private readonly changes: SettingsChanges = {
    dirty: this.dirty,
    save: () => this.saveAll(),
    discard: () => this.drafts.set({}),
  };

  ngOnInit(): void {
    this.load();
    if (this.shell) {
      this.shell.register(this.changes);
      this.destroyRef.onDestroy(() => this.shell?.unregister(this.changes));
    }
  }

  /** Reads the numbering; after a failed save, keeps the edits so nothing typed is lost. */
  load(keepDrafts = false): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.http.get<NumberSeriesView[]>(this.url).subscribe({
      next: (rows) => {
        this.rows.set(rows);
        if (!keepDrafts) this.drafts.set({});
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.forbidden.set((error as { status?: number })?.status === 403);
        this.loadError.set(this.notifications.httpErrorMessage(error, 'settings.sequences.load_failed'));
      },
    });
  }

  draftOf(row: NumberSeriesView): SeriesDraft {
    return this.drafts()[row.id] ?? { prefix: row.prefix, pattern: row.pattern, nextNumber: row.nextNumber };
  }

  edit(row: NumberSeriesView, patch: Partial<SeriesDraft>): void {
    this.drafts.update((drafts) => ({ ...drafts, [row.id]: { ...this.draftOf(row), ...patch } }));
  }

  changed(row: NumberSeriesView): boolean {
    const draft = this.drafts()[row.id];
    return !!draft && (draft.prefix !== row.prefix || draft.pattern !== row.pattern || draft.nextNumber !== row.nextNumber);
  }

  /** Said before the round trip; the API refuses it too. */
  goesBack(row: NumberSeriesView): boolean {
    return this.draftOf(row).nextNumber < row.nextNumber;
  }

  /** The same rule the API applies: a number, and the year in a series that restarts yearly. */
  patternInvalid(row: NumberSeriesView): boolean {
    return !isValidSeriesPattern(this.draftOf(row).pattern.trim(), row.reset);
  }

  /** The document's name, and the journal's code for a journal's own series. */
  nameOf(row: NumberSeriesView): string {
    const name = this.translate.instant('settings.sequences.type.' + row.type);
    return row.scopeLabel ? `${name} · ${row.scopeLabel}` : name;
  }

  preview(row: NumberSeriesView): string {
    const draft = this.draftOf(row);
    return formatSeriesNumber(draft.pattern.trim(), {
      prefix: draft.prefix,
      year: row.period || this.thisYear,
      number: Math.max(1, Math.trunc(draft.nextNumber || 1)),
    });
  }

  save(): void {
    void this.saveAll();
  }

  /** Saves every changed row, after saying what the change does. */
  async saveAll(): Promise<boolean> {
    const changed = this.changedRows();
    if (!this.canEdit() || changed.length === 0 || this.invalid()) return false;
    const lines = changed.map((row) => {
      return this.translate.instant('settings.sequences.confirm_line', { document: this.nameOf(row), from: row.nextFormatted, to: this.preview(row) });
    });
    const jumps = changed.some((row) => this.draftOf(row).nextNumber > row.nextNumber);
    const confirmed = await this.dialog.confirm({
      title: 'settings.sequences.confirm_title',
      message: jumps ? 'settings.sequences.confirm_message_gap' : 'settings.sequences.confirm_message',
      messageParams: { changes: lines.join(' · ') },
      confirmText: 'settings.sequences.confirm_action',
      variant: 'warning',
    });
    if (!confirmed) return false;

    this.saving.set(true);
    return new Promise((resolve) =>
      forkJoin(
        changed.map((row) => {
          const draft = this.draftOf(row);
          return this.http.patch<NumberSeriesView>(`${this.url}/${row.id}`, {
            ...(draft.prefix !== row.prefix ? { prefix: draft.prefix } : {}),
            ...(draft.pattern !== row.pattern ? { pattern: draft.pattern.trim() } : {}),
            ...(draft.nextNumber !== row.nextNumber ? { nextNumber: draft.nextNumber } : {}),
          });
        }),
      ).subscribe({
        next: (saved) => {
          this.saving.set(false);
          const byId = new Map(saved.map((row) => [row.id, row]));
          this.rows.update((rows) => rows.map((r) => byId.get(r.id) ?? r));
          this.drafts.set({});
          this.notifications.showSuccess('settings.sequences.saved');
          resolve(true);
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'settings.sequences.save_failed');
          // Some rows may have saved before the one that failed: show what the server holds.
          this.load(true);
          resolve(false);
        },
      }),
    );
  }
}
