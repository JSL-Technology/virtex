import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { ControlValueAccessor, FormsModule, NgControl } from '@angular/forms';
import { EMPTY } from 'rxjs';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import type { TrackingMethodValue } from '@virtex/shared/types';
import { VxDateFieldComponent } from '../../../shared/components/date';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { ProductTracking, ProductTrackingService } from '../data/product-tracking.service';
import { DocumentLot, StockLotRow, StockService } from '../data/stock.service';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { refreshable } from '../../../core/http/reads/refreshable';
import { RecordLinkDirective } from '../../../shared/components/record-link';

/** Quantities are compared to the micro-unit, as the server does. */
const EPSILON = 0.000001;
const round6 = (value: number) => Math.round(value * 1_000_000) / 1_000_000;

let nextId = 0;

interface EditableLot {
  lotId: string | null;
  code: string;
  quantity: number | null;
  expiryDate: string | null;
  manufacturedOn: string | null;
}

/**
 * The lots or serial numbers of one document line (V4), for a product tracked by lot or serial.
 * Renders nothing — and sets the `hidden` attribute on its host, so the row holding it collapses —
 * for a product without tracking.
 *
 * - **in** (a receipt, an adjustment that adds, a production output): the lots that arrive, as
 *   printed on the goods — code, quantity, and the expiry when the product tracks it. A serial
 *   product takes one row per unit; a list of serial numbers can be pasted or scanned at once.
 * - **out** (a sale, a transfer, an issue): the lots it takes, from what the warehouse holds, in
 *   the order they will be taken. For a lot product, naming none is allowed — the server takes the
 *   first to expire (FEFO); a serial is always named, by scanning or ticking it.
 *
 * The value is `DocumentLot[]` (empty: let the server decide where it may), in the line's unit.
 * It is a form control: `formControlName="lots"` on a line's group.
 */
@Component({
  selector: 'vx-lot-lines',
  standalone: true,
  imports: [RecordLinkDirective, NonePipe, FormsModule, ...VX_FORM_A11Y, TranslateModule, ...FORMAT_PIPES, VxDateFieldComponent, VxBadgeComponent],
  templateUrl: './lot-lines-editor.component.html',
  styleUrls: ['./lot-lines-editor.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[attr.hidden]': 'tracked() ? null : ""',
  },
})
export class LotLinesEditorComponent implements ControlValueAccessor {
  private readonly trackingApi = inject(ProductTrackingService);
  private readonly stock = inject(StockService);
  private readonly ngControl = inject(NgControl, { optional: true, self: true });

  readonly productId = input<string | null | undefined>(null);
  readonly warehouseId = input<string | null | undefined>(null);
  /** With no warehouse: the document's branch, whose warehouse the server moves the stock in. */
  readonly branchId = input<string | null | undefined>(null);
  readonly direction = input<'in' | 'out'>('out');
  /** The line's quantity, in its own unit: the lots should add up to it. */
  readonly quantity = input<number | null | undefined>(null);
  /** Only lots that may be sold (not expired, held or recalled). False for a transfer that sets them aside. */
  readonly sellableOnly = input(true);
  readonly readonly = input(false);
  /**
   * `identity`: the line names ONE lot and no quantities — an adjustment line, whose change the
   * server computes. An existing lot is chosen from all the warehouse holds (expired and held
   * ones included: a count corrects them too), or a new one is typed with its dates.
   */
  readonly mode = input<'quantities' | 'identity'>('quantities');

  protected readonly fieldId = `vx-lot-lines-${nextId++}`;

  /**
   * The tracking the host already knows — a product being created has no id to look it up by.
   * Given, it wins over what the server says of `productId`.
   */
  readonly trackingMethod = input<TrackingMethodValue | null>(null);
  readonly tracksExpiry = input<boolean | null>(null);

  private readonly trackingRead = refreshable(() => this.trackingApi.of(this.productId()));
  readonly tracking = computed<ProductTracking | null>(() => {
    const method = this.trackingMethod();
    if (method) {
      return { productId: this.productId() ?? '', name: '', trackingMethod: method, tracksExpiry: Boolean(this.tracksExpiry()) };
    }
    return this.trackingRead.value() ?? null;
  });
  readonly tracked = computed(() => {
    const method = this.tracking()?.trackingMethod;
    return method === 'LOT' || method === 'SERIAL_NUMBER';
  });
  readonly serial = computed(() => this.tracking()?.trackingMethod === 'SERIAL_NUMBER');
  readonly expiry = computed(() => Boolean(this.tracking()?.tracksExpiry));

  /** What the warehouse holds, for a line that takes goods out. */
  private readonly availableRequest = computed(() =>
    this.tracked() && (this.direction() === 'out' || this.mode() === 'identity') && this.productId()
      ? {
          productId: this.productId()!,
          warehouseId: this.warehouseId() ?? null,
          branchId: this.branchId() ?? null,
          sellableOnly: this.mode() === 'identity' ? false : this.sellableOnly(),
        }
      : null,
  );
  protected readonly availableRead = refreshable(() => {
    const request = this.availableRequest();
    return request ? this.stock.availableLots(request.productId, request) : EMPTY;
  });
  readonly available = computed(() => this.availableRead.value() ?? []);

  readonly rows = signal<EditableLot[]>([]);
  readonly disabled = signal(false);
  readonly scan = signal('');
  readonly scanProblem = signal<string | null>(null);

  readonly total = computed(() => round6(this.rows().reduce((sum, row) => sum + (Number(row.quantity) || 0), 0)));
  /** Named lots that do not add up to the line: said here, refused by the server. */
  readonly mismatch = computed(() => {
    const quantity = Number(this.quantity());
    if (!this.rows().length || !Number.isFinite(quantity) || quantity <= 0) return false;
    return Math.abs(this.total() - quantity) > EPSILON;
  });
  /** Out, a lot product with nothing named: the server takes the first lots to expire. */
  readonly automatic = computed(() => this.direction() === 'out' && !this.serial() && this.rows().length === 0);
  readonly serialMissing = computed(() => {
    if (!this.serial()) return 0;
    const quantity = Number(this.quantity());
    if (!Number.isFinite(quantity) || quantity <= 0) return 0;
    return Math.max(0, Math.round(quantity - this.rows().length));
  });

  private onChange: (value: DocumentLot[]) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  constructor() {
    if (this.ngControl) this.ngControl.valueAccessor = this;
    effect(() => {
      this.productId();
      this.trackingRead.load();
    });
    effect(() => (this.availableRequest() ? this.availableRead.load() : this.availableRead.clear()));
    // A line whose product changes starts its lots over: another product's lots mean nothing.
    let previous: string | null | undefined;
    effect(() => {
      const id = this.productId();
      untracked(() => {
        if (previous !== undefined && previous !== id && this.rows().length) this.commit([]);
        previous = id;
      });
    });
  }

  // ── ControlValueAccessor ─────────────────────────────────────────────────────────────────────

  writeValue(value: DocumentLot[] | null | undefined): void {
    this.rows.set(
      (value ?? []).map((lot) => ({
        lotId: lot.lotId ?? null,
        code: lot.code ?? '',
        quantity: lot.quantity ?? null,
        expiryDate: lot.expiryDate ?? null,
        manufacturedOn: lot.manufacturedOn ?? null,
      })),
    );
  }

  registerOnChange(fn: (value: DocumentLot[]) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }

  // ── Editing ──────────────────────────────────────────────────────────────────────────────────

  addRow(): void {
    const remaining = Math.max(0, round6(Number(this.quantity() ?? 0) - this.total()));
    this.commit([...this.rows(), { lotId: null, code: '', quantity: this.serial() ? 1 : remaining || null, expiryDate: null, manufacturedOn: null }]);
  }

  removeRow(index: number): void {
    this.commit(this.rows().filter((_, i) => i !== index));
  }

  setRow(index: number, change: Partial<EditableLot>): void {
    this.commit(this.rows().map((row, i) => (i === index ? { ...row, ...change } : row)));
  }

  // ── Identity mode ────────────────────────────────────────────────────────────────────────────

  /** The lot an identity line names: an existing lot's id, `new` while one is typed, or nothing. */
  readonly chosen = computed(() => {
    const row = this.rows()[0];
    if (!row) return '';
    return row.lotId ?? 'new';
  });

  /** A named lot the warehouse no longer holds (a posted count that emptied it): still shown. */
  readonly chosenElsewhere = computed(() => {
    const row = this.rows()[0];
    return row?.lotId && !this.available().some((lot) => lot.id === row.lotId) ? row : null;
  });

  choose(value: string): void {
    if (!value) {
      this.commit([]);
      return;
    }
    if (value === 'new') {
      this.commit([{ lotId: null, code: '', quantity: 0, expiryDate: null, manufacturedOn: null }]);
      return;
    }
    const lot = this.available().find((candidate) => candidate.id === value);
    if (lot) this.commit([{ lotId: lot.id, code: lot.code, quantity: 0, expiryDate: null, manufacturedOn: null }]);
  }

  /** Out: how much of an available lot this line takes. */
  takenFrom(lot: StockLotRow): number {
    return this.rows().find((row) => row.lotId === lot.id)?.quantity ?? 0;
  }

  setTaken(lot: StockLotRow, quantity: number | null): void {
    const others = this.rows().filter((row) => row.lotId !== lot.id);
    const value = Number(quantity);
    if (!Number.isFinite(value) || value <= 0) {
      this.commit(others);
      return;
    }
    this.commit(this.inAvailableOrder([...others, { lotId: lot.id, code: lot.code, quantity: round6(value), expiryDate: null, manufacturedOn: null }]));
  }

  toggleSerial(lot: StockLotRow, checked: boolean): void {
    this.setTaken(lot, checked ? 1 : null);
  }

  /**
   * Scanned or pasted codes, one per line or separated by commas. In: each becomes a row (one
   * unit each for a serial). Out: each must be a lot the warehouse holds and offers.
   */
  addScanned(): void {
    // A code scanned twice in one go is one lot (one unit, for a serial): repeats are dropped.
    const codes = [
      ...new Set(
        this.scan()
          .split(/[\n,;\t]+/)
          .map((code) => code.trim().toUpperCase())
          .filter(Boolean),
      ),
    ];
    if (!codes.length) return;
    this.scanProblem.set(null);
    if (this.direction() === 'in') {
      const known = new Set(this.rows().map((row) => row.code.trim().toUpperCase()));
      const fresh = codes.filter((code) => !known.has(code));
      this.commit([
        ...this.rows(),
        ...fresh.map((code) => ({ lotId: null, code, quantity: this.serial() ? 1 : null, expiryDate: null, manufacturedOn: null })),
      ]);
    } else {
      const unknown: string[] = [];
      let rows = this.rows();
      for (const code of codes) {
        const lot = this.available().find((candidate) => candidate.code.toUpperCase() === code);
        if (!lot) {
          unknown.push(code);
          continue;
        }
        if (rows.some((row) => row.lotId === lot.id)) continue;
        rows = [...rows, { lotId: lot.id, code: lot.code, quantity: this.serial() ? 1 : Math.min(lot.quantityOnHand, Number(this.quantity() ?? 1) || 1), expiryDate: null, manufacturedOn: null }];
      }
      this.commit(this.inAvailableOrder(rows));
      if (unknown.length) this.scanProblem.set(unknown.join(', '));
    }
    this.scan.set('');
  }

  clear(): void {
    this.commit([]);
  }

  touched(): void {
    this.onTouched();
  }

  private inAvailableOrder(rows: EditableLot[]): EditableLot[] {
    const order = new Map(this.available().map((lot, index) => [lot.id, index]));
    return [...rows].sort((a, b) => (order.get(a.lotId ?? '') ?? 1e9) - (order.get(b.lotId ?? '') ?? 1e9));
  }

  private commit(rows: EditableLot[]): void {
    this.rows.set(rows);
    this.onChange(
      rows
        .filter((row) => row.lotId || row.code.trim())
        .map((row) => ({
          ...(row.lotId ? { lotId: row.lotId } : {}),
          ...(row.code.trim() ? { code: row.code.trim().toUpperCase() } : {}),
          quantity: Number(row.quantity) || 0,
          ...(row.expiryDate ? { expiryDate: row.expiryDate } : {}),
          ...(row.manufacturedOn ? { manufacturedOn: row.manufacturedOn } : {}),
        })),
    );
    this.onTouched();
  }
}
