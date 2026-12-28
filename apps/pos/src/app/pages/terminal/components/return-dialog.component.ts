import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  OnInit,
  output,
  signal,
} from '@angular/core';
import { LucideAngularModule, Printer } from 'lucide-angular';
import { Consent, TENDER_METHODS, type TenderMethod } from '@virtex/shared/types';
import { ConsentDirective } from '@virtex/shared/ui-consent';
import { TranslateModule, FORMAT_PIPES, LocaleStore } from '@virtex/shared/ui-i18n';
import { DocumentsService } from '../../../core/documents.service';
import { PosSale, PosSaleReturn } from '../../../core/pos-api.service';
import { ToastService } from '../../../core/toast.service';
import { newIdempotencyKey } from '../../../domain/idempotency';
import { isLateReturn, previewRefund, returnableLines, ReturnableLine } from '../../../domain/sale-return';
import { TillStore } from '../../../state/till.store';
import { DialogComponent } from './dialog.component';

/**
 * Return goods of a sale, whole or in part: which lines and how many, how the money goes back and
 * why. The server prices the refund from the sale and issues the credit note that cites it (DO:
 * E34, or B04 on paper); its slip is printed for the customer to sign.
 *
 * A supervisor's act (`pos:manage_shifts`): the server enforces it, and that this till has an
 * open shift to pay the refund from.
 */
@Component({
  selector: 'pos-return-dialog',
  standalone: true,
  imports: [ConsentDirective, LucideAngularModule, TranslateModule, DialogComponent, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pos-dialog [title]="'pos.return.title'" [wide]="true" (closed)="closed.emit()">
      <p class="muted">
        {{
          (sale().fiscalNumber ? 'pos.return.modifies' : 'pos.return.of_ticket')
            | translate: { number: sale().fiscalNumber || sale().id.slice(0, 8).toUpperCase() }
        }}
        · {{ sale().createdAt | vxDate: 'dateTime' }}
      </p>

      @if (loading()) {
        <p class="muted">{{ 'pos.return.loading' | translate }}</p>
      } @else {
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{{ 'pos.return.product' | translate }}</th>
                <th scope="col" class="r">{{ 'pos.return.sold' | translate }}</th>
                <th scope="col" class="r">{{ 'pos.return.already_returned' | translate }}</th>
                <th scope="col" class="r">{{ 'pos.return.quantity' | translate }}</th>
              </tr>
            </thead>
            <tbody>
              @for (line of lines(); track line.lineIndex) {
                <tr [class.done]="line.remaining === 0">
                  <td>
                    {{ line.productName }}
                    <span class="muted">· {{ line.sold.unitPrice | vxMoney: till.currency() }}</span>
                    @if (line.sold.discount > 0) {
                      <!-- The refund gives back the price less this line's discount, in proportion (INV-04). -->
                      <span class="muted">
                        ·
                        {{
                          'pos.discount.line_off'
                            | translate: { amount: (line.sold.discount | vxMoney: till.currency()) }
                        }}
                      </span>
                    }
                  </td>
                  <td class="r num">{{ line.sold.quantity }}</td>
                  <td class="r num">{{ line.returned.quantity }}</td>
                  <td class="r">
                    <input
                      type="number"
                      inputmode="decimal"
                      min="0"
                      step="any"
                      [max]="line.remaining"
                      [disabled]="line.remaining === 0"
                      [value]="quantities().get(line.lineIndex) ?? 0"
                      (input)="setQuantity(line, $any($event.target).valueAsNumber)"
                      [attr.aria-label]="'pos.return.quantity_of' | translate: { product: line.productName }"
                    />
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <button type="button" class="btn btn-sm" (click)="returnAll()" [disabled]="nothingLeft()">
          {{ 'pos.return.all' | translate }}
        </button>

        <div class="grid">
          <label class="field">
            {{ 'pos.return.refund_method' | translate }}
            <select [value]="method()" (change)="method.set($any($event.target).value)">
              @for (m of methods; track m) {
                <option [value]="m">{{ 'pos.pay.method.' + m | translate }}</option>
              }
            </select>
          </label>
          <label class="field">
            {{ 'pos.return.reason_label' | translate }}
            <input
              type="text"
              minlength="3"
              maxlength="255"
              required
              [value]="reason()"
              (input)="reason.set($any($event.target).value)"
            />
          </label>
        </div>

        <dl class="kv">
          <div>
            <dt>{{ 'pos.subtotal' | translate }}</dt>
            <dd>{{ preview().subtotal | vxMoney: till.currency() }}</dd>
          </div>
          <div>
            <dt>{{ 'pos.taxes' | translate }}</dt>
            <dd>{{ preview().tax | vxMoney: till.currency() }}</dd>
          </div>
          <div class="strong">
            <dt>{{ 'pos.return.refunded' | translate }}</dt>
            <dd>{{ preview().total | vxMoney: till.currency() }}</dd>
          </div>
        </dl>
        @if (late) {
          <p class="note">{{ 'pos.return.late_note' | translate }}</p>
        }
        <p class="muted small">{{ 'pos.return.server_prices' | translate }}</p>

        @if (previous().length) {
          <h3>{{ 'pos.return.previous' | translate }}</h3>
          <ul class="previous">
            @for (r of previous(); track r.id) {
              <li>
                <span>{{ r.createdAt | vxDate: 'dateTime' }} · {{ r.fiscalNumber || '—' }}</span>
                <span class="num">{{ r.total | vxMoney: till.currency() }}</span>
                <button
                  type="button"
                  class="icon-btn"
                  (click)="reprint(r)"
                  [attr.aria-label]="'pos.return.reprint' | translate"
                  [title]="'pos.return.reprint' | translate"
                >
                  <lucide-icon [img]="PrintIcon" size="16" aria-hidden="true" />
                </button>
              </li>
            }
          </ul>
        }
      }

      <div dialog-actions class="actions">
        <button type="button" class="btn" (click)="closed.emit()">{{ 'pos.cancel' | translate }}</button>
        <button type="button" class="btn btn-danger" [disabled]="!ready() || busy()" vxConsent="return_till_sale" (given)="confirm($event)">
          {{ 'pos.return.confirm' | translate: { amount: (preview().total | vxMoney: till.currency()) } }}
        </button>
      </div>
    </pos-dialog>
  `,
  styles: [
    `
      .muted { color: var(--pos-muted); margin: 0 0 8px; }
      .small { font-size: 0.85rem; }
      .note { padding: 8px 12px; border-radius: 8px; background: color-mix(in srgb, var(--pos-warning, #d97706) 15%, transparent); margin: 8px 0; }
      .table-wrap { overflow: auto; max-height: 40vh; border: 1px solid var(--pos-border); border-radius: 12px; margin-bottom: 8px; }
      table { width: 100%; border-collapse: collapse; font-size: 0.92rem; }
      th { position: sticky; top: 0; background: var(--pos-surface-2); text-align: left; font-weight: 600; color: var(--pos-muted); padding: 10px 12px; }
      td { padding: 8px 12px; border-top: 1px solid var(--pos-border); }
      .r { text-align: right; }
      .done td { color: var(--pos-faint); }
      td input { width: 7rem; text-align: right; }
      .grid { display: grid; grid-template-columns: minmax(160px, 1fr) 2fr; gap: 12px; margin: 12px 0; }
      .strong { font-weight: 700; }
      .previous { list-style: none; padding: 0; margin: 0; }
      .previous li { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 4px 0; }
      .actions { display: flex; gap: 8px; justify-content: flex-end; }
    `,
  ],
})
export class ReturnDialogComponent implements OnInit {
  protected readonly till = inject(TillStore);
  private readonly documents = inject(DocumentsService);
  private readonly toast = inject(ToastService);
  private readonly locale = inject(LocaleStore);

  readonly sale = input.required<PosSale>();
  readonly closed = output<void>();
  readonly returned = output<PosSaleReturn>();

  protected readonly PrintIcon = Printer;
  protected readonly methods = TENDER_METHODS;

  protected readonly loading = signal(true);
  protected readonly previous = signal<PosSaleReturn[]>([]);
  protected readonly quantities = signal<ReadonlyMap<number, number>>(new Map());
  protected readonly method = signal<TenderMethod>('cash');
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  /** Previewed on the company's calendar, as the server decides it. */
  protected late = false;

  protected readonly lines = computed<ReturnableLine[]>(() => returnableLines(this.sale(), this.previous(), this.till.currency()));
  protected readonly nothingLeft = computed(() => this.lines().every((line) => line.remaining === 0));
  protected readonly preview = computed(() => previewRefund(this.lines(), this.quantities(), this.late, this.till.currency()));
  protected readonly ready = computed(
    () =>
      !this.loading() &&
      this.reason().trim().length >= 3 &&
      [...this.quantities().values()].some((quantity) => quantity > 0),
  );

  /** The key of the last attempt and what it sent: a retry of the same return reuses it. */
  private attempt: { body: string; key: string } | null = null;

  ngOnInit(): void {
    const sale = this.sale();
    this.late = isLateReturn(
      this.locale.today(new Date(sale.createdAt)),
      this.till.context()?.creditNoteTaxRefundWindowDays,
      this.locale.today(),
    );
    // The money goes back the way it came, unless the supervisor says otherwise.
    const first = sale.payments?.[0]?.method;
    if (first && TENDER_METHODS.includes(first)) this.method.set(first);
    this.till.saleReturns(sale.id).subscribe({
      next: (previous) => {
        this.previous.set(previous);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.toast.error(this.till.errorKey(err, 'pos.return.error'));
      },
    });
  }

  protected setQuantity(line: ReturnableLine, value: number): void {
    const quantity = Number.isFinite(value) ? Math.min(Math.max(0, value), line.remaining) : 0;
    this.quantities.update((current) => new Map(current).set(line.lineIndex, quantity));
  }

  protected returnAll(): void {
    this.quantities.set(new Map(this.lines().map((line) => [line.lineIndex, line.remaining])));
  }

  protected confirm(consent: Consent<'return_till_sale'>): void {
    if (!this.ready() || this.busy()) return;
    const lines = [...this.quantities().entries()]
      .filter(([, quantity]) => quantity > 0)
      .map(([lineIndex, quantity]) => ({ lineIndex, quantity }))
      .sort((a, b) => a.lineIndex - b.lineIndex);
    const reason = this.reason().trim();
    const body = JSON.stringify({ lines, method: this.method(), reason });
    if (this.attempt?.body !== body) this.attempt = { body, key: newIdempotencyKey() };
    this.busy.set(true);
    this.till.returnSale(this.sale(), lines, this.method(), reason, this.attempt.key, consent).subscribe({
      next: (saleReturn) => {
        this.busy.set(false);
        // Cash going back to the customer leaves the drawer: it opens with the slip (V6).
        void this.documents.printReturn(saleReturn, this.sale(), { openDrawer: saleReturn.refundMethod === 'cash' }).catch(() => undefined);
        this.returned.emit(saleReturn);
        this.closed.emit();
      },
      error: () => this.busy.set(false),
    });
  }

  protected reprint(saleReturn: PosSaleReturn): void {
    void this.documents.printReturn(saleReturn, this.sale());
  }
}
