import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { roundAmount } from '@virtex/shared/money';
import {
  DEFAULT_SCALE_LABEL_LAYOUT,
  MASS_UNIT_KILOGRAMS,
  ScaleLabelLayout,
  ScaleLabelLayoutProblem,
  ScaleLabelValue,
  composeScaleLabel,
  scaleLabelLayoutProblem,
  scaleLabelValueDigits,
} from '@virtex/shared/types';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { environment } from '../../../../../environments/environment';
import { NotificationService } from '../../../../core/services/notification';
import { SettingsChanges, SettingsSaveBarComponent, SettingsShellService } from '../../shell';
import { NonePipe } from '../../../../core/http/reads/none.pipe';
import { VxSpinnerComponent, VxErrorStateComponent } from '../../../../shared/components/feedback';

/** One prefix's layout, as the API keeps it (`GET/PUT /pos/scale-label-formats`). */
export interface ScaleLabelFormatRow {
  prefix: string;
  pluDigits: number;
  value: ScaleLabelValue;
  decimals: number;
  weightUnit: string;
  valueCheckDigit: boolean;
}

/** Why a row cannot be saved: the shared contract's rule, or a prefix already used above. */
export type ScaleLabelRowProblem = ScaleLabelLayoutProblem | 'repeated_prefix';

export const SCALE_LABEL_PREFIXES = DEFAULT_SCALE_LABEL_LAYOUT.prefixes;
export const MASS_UNITS = Object.keys(MASS_UNIT_KILOGRAMS);
/** The till's own limit (the API refuses more): one row per prefix 20–29. */
export const MAX_SCALE_LABEL_FORMATS = 10;

/** The layout the shared contract reads a row with. */
export function layoutOf(row: ScaleLabelFormatRow): ScaleLabelLayout {
  return {
    prefixes: [row.prefix],
    pluDigits: row.pluDigits,
    value: row.value,
    decimals: row.decimals,
    weightUnit: row.value === 'WEIGHT' ? row.weightUnit : '',
    valueCheckDigit: row.valueCheckDigit,
  };
}

/** The problem of each row, in order: the same rule the API and the till apply. */
export function scaleLabelRowProblems(rows: readonly ScaleLabelFormatRow[]): Array<ScaleLabelRowProblem | null> {
  const seen = new Set<string>();
  return rows.map((row) => {
    const problem = scaleLabelLayoutProblem(layoutOf(row));
    if (problem) return problem;
    if (seen.has(row.prefix)) return 'repeated_prefix';
    seen.add(row.prefix);
    return null;
  });
}

/**
 * A label a scale of this layout would print, for an item with PLU 123: what the person compares
 * with a real label from their scale. A value that the layout's digits cannot hold is shrunk until
 * it fits, so a narrow layout still shows a sample.
 */
export function sampleLabel(row: ScaleLabelFormatRow): { code: string; value: number } | null {
  const layout = layoutOf(row);
  if (scaleLabelLayoutProblem(layout)) return null;
  const digits = scaleLabelValueDigits(layout);
  const largest = (10 ** digits - 1) / 10 ** row.decimals;
  let value = row.value === 'WEIGHT' ? 1.235 : 245.5;
  while (value > largest) value /= 10;
  value = roundAmount(value, row.decimals);
  const code = composeScaleLabel(layout, '123', value, row.prefix);
  return code ? { code, value } : null;
}

/** The shape a new row takes: the factory layout, on the first prefix not yet used. */
export function nextRow(rows: readonly ScaleLabelFormatRow[]): ScaleLabelFormatRow | null {
  const used = new Set(rows.map((row) => row.prefix));
  const prefix = SCALE_LABEL_PREFIXES.find((candidate) => !used.has(candidate));
  if (!prefix || rows.length >= MAX_SCALE_LABEL_FORMATS) return null;
  return {
    prefix,
    pluDigits: DEFAULT_SCALE_LABEL_LAYOUT.pluDigits,
    value: DEFAULT_SCALE_LABEL_LAYOUT.value,
    decimals: DEFAULT_SCALE_LABEL_LAYOUT.decimals,
    weightUnit: DEFAULT_SCALE_LABEL_LAYOUT.weightUnit,
    valueCheckDigit: DEFAULT_SCALE_LABEL_LAYOUT.valueCheckDigit,
  };
}

/** A row as the page edits it, from what the API returns (which also carries `prefixes`). */
export function toRow(format: Partial<ScaleLabelFormatRow>): ScaleLabelFormatRow {
  return {
    prefix: String(format.prefix ?? ''),
    pluDigits: Number(format.pluDigits),
    value: format.value === 'PRICE' ? 'PRICE' : 'WEIGHT',
    decimals: Number(format.decimals),
    weightUnit: format.weightUnit || DEFAULT_SCALE_LABEL_LAYOUT.weightUnit,
    valueCheckDigit: format.valueCheckDigit === true,
  };
}

function sameRows(a: readonly ScaleLabelFormatRow[], b: readonly ScaleLabelFormatRow[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The labels the shop's scales print, by prefix (doc 15, V6).
 *
 * A scale at the deli weighs, prints an EAN-13 that starts with 20–29 and carries the item's PLU
 * and the weight (or the price), and the till reads it. Which digits mean what is set on the scale,
 * so it is set here to match. Each row shows the label its layout would print for PLU 123, so the
 * person can hold a real label next to it. No row: the till reads no scale labels at all.
 *
 * The whole table is one save, like every other settings page (CG-15).
 */
@Component({
  selector: 'app-scale-label-settings-page',
  standalone: true,
  imports: [VxSpinnerComponent, VxErrorStateComponent, NonePipe, TranslateModule, SettingsSaveBarComponent],
  templateUrl: './scale-labels.page.html',
  styleUrls: ['./scale-labels.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScaleLabelSettingsPage implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly notifications = inject(NotificationService);
  private readonly shell = inject(SettingsShellService, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private readonly url = `${environment.apiUrl}/pos/scale-label-formats`;

  protected readonly prefixes = SCALE_LABEL_PREFIXES;
  protected readonly units = MASS_UNITS;

  readonly saved = signal<ScaleLabelFormatRow[]>([]);
  readonly rows = signal<ScaleLabelFormatRow[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly forbidden = signal(false);
  readonly saving = signal(false);
  readonly canEdit = computed(() => this.shell?.canEdit() ?? true);

  readonly problems = computed(() => scaleLabelRowProblems(this.rows()));
  readonly samples = computed(() => this.rows().map((row) => sampleLabel(row)));
  readonly dirty = computed(() => !sameRows(this.rows(), this.saved()));
  readonly invalid = computed(() => this.problems().some((problem) => problem !== null));
  readonly canAdd = computed(() => nextRow(this.rows()) !== null);

  private readonly changes: SettingsChanges = {
    dirty: this.dirty,
    save: () => this.saveAll(),
    discard: () => this.discard(),
  };

  ngOnInit(): void {
    this.load();
    if (this.shell) {
      this.shell.register(this.changes);
      this.destroyRef.onDestroy(() => this.shell?.unregister(this.changes));
    }
  }

  load(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.http.get<ScaleLabelFormatRow[]>(this.url).subscribe({
      next: (rows) => {
        const clean = rows.map(toRow);
        this.saved.set(clean);
        this.rows.set(clean);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.forbidden.set((error as { status?: number })?.status === 403);
        this.loadError.set(this.notifications.httpErrorMessage(error, 'settings.scale_labels.load_failed'));
      },
    });
  }

  add(): void {
    const row = nextRow(this.rows());
    if (row) this.rows.update((rows) => [...rows, row]);
  }

  remove(index: number): void {
    this.rows.update((rows) => rows.filter((_, i) => i !== index));
  }

  edit(index: number, patch: Partial<ScaleLabelFormatRow>): void {
    this.rows.update((rows) => rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  discard(): void {
    this.rows.set(this.saved());
  }

  save(): void {
    void this.saveAll();
  }

  async saveAll(): Promise<boolean> {
    if (!this.canEdit() || !this.dirty() || this.invalid()) return false;
    this.saving.set(true);
    const formats = this.rows().map((row) => ({
      ...row,
      weightUnit: row.value === 'WEIGHT' ? row.weightUnit : null,
    }));
    return new Promise((resolve) =>
      this.http.put<ScaleLabelFormatRow[]>(this.url, { formats }).subscribe({
        next: (rows) => {
          const clean = rows.map(toRow);
          this.saving.set(false);
          this.saved.set(clean);
          this.rows.set(clean);
          this.notifications.showSuccess('settings.scale_labels.saved');
          resolve(true);
        },
        error: (error: unknown) => {
          this.saving.set(false);
          this.notifications.showHttpError(error, 'settings.scale_labels.save_failed');
          resolve(false);
        },
      }),
    );
  }
}
