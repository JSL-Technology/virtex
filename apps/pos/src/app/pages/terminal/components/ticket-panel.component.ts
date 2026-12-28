import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  LucideAngularModule,
  Minus,
  Plus,
  Trash2,
  ShoppingCart,
  CreditCard,
  PauseCircle,
  PlayCircle,
  UserRound,
  Lock,
  Eraser,
  BadgePercent,
} from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/auth.service';
import type { LineAmounts } from '@virtex/shared/money';
import { type CartLine, lineAlone } from '../../../domain/cart';
import { OfflineTillStore } from '../../../state/offline-till.store';
import { TillStore } from '../../../state/till.store';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import type { DiscountTarget } from './discount-dialog.component';
import { CashCountLine, cashDenominationsOf } from '@virtex/shared/types';
import type { CashCount } from './cash-count.component';
import { OpeningCountDialogComponent } from './opening-count-dialog.component';
import { roundTyped } from '@virtex/shared/money';

/**
 * The open ticket: who it is for, what is on it, what it comes to — and, while the till has no
 * shift, the form that opens one. Charging is never offered on a till that cannot record the sale:
 * the web client's version once rendered a complete point of sale, «Connected» indicator and all,
 * on a till whose shift had failed to open.
 */
@Component({
  selector: 'pos-ticket-panel',
  standalone: true,
  imports: [FormsModule, ...VX_FORM_A11Y, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, OpeningCountDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="head">
      <h2>{{ 'pos.current_order' | translate }}</h2>
      <div class="head__actions">
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          (click)="recallRequested.emit()"
          [disabled]="till.parked().length === 0"
          [title]="'pos.park.recall' | translate"
        >
          <lucide-icon [img]="RecallIcon" size="16" aria-hidden="true" />
          {{ 'pos.park.recall' | translate }}
          @if (till.parked().length) {
            <span class="count">{{ till.parked().length }}</span>
          }
        </button>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          (click)="till.park()"
          [disabled]="till.lines().length === 0"
          [title]="'pos.park.park' | translate"
        >
          <lucide-icon [img]="ParkIcon" size="16" aria-hidden="true" />
          {{ 'pos.park.park' | translate }} <kbd aria-hidden="true">F8</kbd>
        </button>
      </div>
    </header>

    <label class="customer">
      <lucide-icon [img]="UserIcon" size="16" aria-hidden="true" />
      <span class="sr-only">{{ 'pos.customer' | translate }}</span>
      <input
        type="text"
        maxlength="255"
        autocomplete="off"
        [placeholder]="'pos.walk_in_customer' | translate"
        [ngModel]="till.customer()"
        (ngModelChange)="till.customer.set($event)"
        data-testid="pos-customer"
      />
    </label>
    @if (till.buyerTaxIdAccepted()) {
      <label class="customer">
        <span class="sr-only">{{ 'pos.customer_tax_id' | translate }}</span>
        <input
          type="text"
          inputmode="numeric"
          maxlength="20"
          autocomplete="off"
          [placeholder]="'pos.customer_tax_id' | translate"
          [title]="'pos.customer_tax_id_hint' | translate"
          [ngModel]="till.customerTaxId()"
          (ngModelChange)="till.customerTaxId.set($event)"
          [attr.aria-invalid]="buyerRefusal() ? 'true' : null"
          [attr.aria-describedby]="buyerRefusal() ? 'pos-customer-tax-id-error' : null"
          data-testid="pos-customer-tax-id"
        />
      </label>
      @if (buyerRefusal(); as why) {
        <p class="field-error" id="pos-customer-tax-id-error" role="alert">{{ why | translate }}</p>
      }
    }

    <div
      class="lines"
      role="list"
      [attr.aria-label]="'pos.current_order' | translate"
      data-testid="pos-ticket-lines"
    >
      @for (line of till.lines(); track line.productId) {
        <div
          class="line"
          role="listitem"
          [class.line--selected]="till.selectedId() === line.productId"
          (click)="till.selectedId.set(line.productId)"
        >
          <div class="line__info">
            <!-- The + and − keys act on the chosen line, so the keyboard has to be able to choose it. -->
            <button
              type="button"
              class="line__name"
              [attr.aria-pressed]="till.selectedId() === line.productId"
              (click)="till.selectedId.set(line.productId)"
            >{{ line.name }}</button>
            <span class="line__unit num"
              >{{ line.price | vxMoney: till.currency() }}
              @if (line.taxRate === 0 && till.standardRate() > 0) {
                · {{ 'pos.tax_exempt' | translate }}
              }
            </span>
            @if (alone(line).discount > 0) {
              <span class="line__discount num" [attr.data-testid]="'pos-line-discount-amount-' + line.productId">
                {{
                  'pos.discount.line_off'
                    | translate: { amount: (alone(line).discount | vxMoney: till.currency()) }
                }}
                @if (line.discount?.kind === 'percent') {
                  ({{ line.discount!.value / 100 | vxPercent }})
                }
              </span>
            }
          </div>
          <div class="qty">
            <button
              type="button"
              class="icon-btn"
              (click)="
                till.increment(line.productId, -1); $event.stopPropagation()
              "
              [attr.aria-label]="
                'pos.decrease_qty' | translate: { name: line.name }
              "
            >
              <lucide-icon [img]="MinusIcon" size="14" aria-hidden="true" />
            </button>
            <input
              type="number"
              class="qty__input num"
              min="1"
              inputmode="numeric"
              [value]="line.quantity"
              (change)="
                till.setQuantity(
                  line.productId,
                  $any($event.target).valueAsNumber
                )
              "
              (click)="$event.stopPropagation()"
              [attr.aria-label]="
                'pos.quantity_of' | translate: { name: line.name }
              "
            />
            <button
              type="button"
              class="icon-btn"
              (click)="
                till.increment(line.productId, 1); $event.stopPropagation()
              "
              [attr.aria-label]="
                'pos.increase_qty' | translate: { name: line.name }
              "
            >
              <lucide-icon [img]="PlusIcon" size="14" aria-hidden="true" />
            </button>
          </div>
          <span class="line__total num">{{
            alone(line).total | vxMoney: till.currency()
          }}</span>
          <div class="line__tools">
            @if (till.discountsOffered()) {
              <button
                type="button"
                class="icon-btn"
                [class.discount--on]="!!line.discount"
                (click)="
                  discountRequested.emit({ kind: 'line', productId: line.productId });
                  $event.stopPropagation()
                "
                [attr.aria-label]="
                  'pos.discount.line_action' | translate: { name: line.name }
                "
                [title]="'pos.discount.line_action' | translate: { name: line.name }"
                [attr.data-testid]="'pos-line-discount-' + line.productId"
              >
                <lucide-icon [img]="DiscountIcon" size="16" aria-hidden="true" />
              </button>
            }
            <button
              type="button"
              class="icon-btn remove"
              (click)="till.remove(line.productId); $event.stopPropagation()"
              [attr.aria-label]="
                'pos.remove_item' | translate: { name: line.name }
              "
            >
              <lucide-icon [img]="TrashIcon" size="16" aria-hidden="true" />
            </button>
          </div>
          @if (line.serials?.length) {
            <span class="line__serials" [attr.data-testid]="'pos-line-serials-' + line.productId">
              {{ 'pos.serial.on_line' | translate: { serials: line.serials!.join(', ') } }}
            </span>
          }
        </div>
      } @empty {
        <div class="empty">
          <lucide-icon [img]="CartIcon" size="44" aria-hidden="true" />
          <p>{{ 'pos.empty_order' | translate }}</p>
          <p class="hint">{{ 'pos.scan_hint' | translate }}</p>
        </div>
      }
    </div>

    <footer class="foot">
      @if (till.discountsOffered() && till.lines().length) {
        <button
          type="button"
          class="ticket-discount"
          [class.ticket-discount--on]="!!till.ticketDiscount()"
          (click)="discountRequested.emit({ kind: 'ticket' })"
          data-testid="pos-ticket-discount"
        >
          <lucide-icon [img]="DiscountIcon" size="16" aria-hidden="true" />
          @if (till.ticketDiscount(); as d) {
            <span>{{
              'pos.discount.ticket_set'
                | translate
                  : {
                      value:
                        d.kind === 'percent'
                          ? (d.value / 100 | vxPercent)
                          : (d.value | vxMoney: till.currency()),
                    }
            }}</span>
          } @else {
            <span>{{ 'pos.discount.ticket_action' | translate }}</span>
          }
          <kbd aria-hidden="true">⇧F3</kbd>
        </button>
      }
      <dl class="kv totals">
        <!-- Before the discounts, so the lines, the discounts and the tax add up to the total. -->
        <div>
          <dt>{{ 'pos.subtotal' | translate }}</dt>
          <dd>{{ till.totals().gross | vxMoney: till.currency() }}</dd>
        </div>
        @if (till.totals().discount > 0) {
          <div class="discounts">
            <dt>{{ 'pos.discount.total' | translate }}</dt>
            <dd data-testid="pos-discount-total">
              −{{ till.totals().discount | vxMoney: till.currency() }}
            </dd>
          </div>
        }
        <div>
          <dt>
            @if (till.totals().rate !== null) {
              {{
                'pos.tax_at_rate'
                  | translate: { rate: (till.totals().rate | vxPercent) }
              }}
            } @else {
              {{ 'pos.taxes' | translate }}
            }
          </dt>
          <dd>{{ till.totals().tax | vxMoney: till.currency() }}</dd>
        </div>
        <div class="grand">
          <dt>{{ 'pos.total' | translate }}</dt>
          <dd data-testid="pos-total">
            {{ till.totals().total | vxMoney: till.currency() }}
          </dd>
        </div>
      </dl>

      @if (till.taxNeedsConfiguration()) {
        <p class="alert alert-warning">
          {{ 'pos.tax_needs_configuration' | translate }}
        </p>
      }

      <!-- A discount more than whoever is signed in grants: the server would refuse the sale. -->
      @if (till.discountPastLimit(); as past) {
        <p class="alert alert-warning" role="status" data-testid="pos-discount-past-limit">
          {{ past.key | translate: past.params }}
        </p>
      }

      <!-- Where every sale carries a fiscal receipt, say before the first charge that none can be drawn. -->
      @if (till.receiptBlocked(); as blocked) {
        <p class="alert alert-warning" role="status" data-testid="pos-receipt-blocked">
          {{ blocked.key | translate: blocked.params }}
        </p>
      }

      @if (till.shiftLoading()) {
        <p class="muted">{{ 'pos.loading_shift' | translate }}</p>
      } @else if (!till.shiftReady()) {
        <!-- The till takes no sale until a shift is open: the drawer needs someone accountable. -->
        <form
          class="open-shift"
          (ngSubmit)="openShift()"
          data-testid="pos-open-shift"
        >
          <p class="open-shift__title">
            <lucide-icon [img]="LockIcon" size="16" aria-hidden="true" />
            {{ 'pos.shift_blocked_title' | translate }}
          </p>
          @if (till.shiftError(); as error) {
            <p class="alert alert-error" role="alert">
              {{ error | translate }}
            </p>
          } @else {
            <p class="muted">{{ 'pos.open_shift_help' | translate }}</p>
          }
          <div class="open-shift__row">
            <label class="field">
              {{ 'pos.opening_float' | translate }}
              <input
                type="number"
                name="float"
                min="0"
                step="0.01"
                inputmode="decimal"
                [(ngModel)]="openingFloat"
                [readonly]="openingCount().length > 0 || countRequired()"
                required
                data-testid="pos-opening-float"
              />
            </label>
            @if (countable()) {
              <!-- The float counted note by note (V5): required by the company, or the cashier's choice. -->
              <button
                type="button"
                class="btn btn-sm"
                (click)="countingFloat.set(true)"
                data-testid="pos-count-float"
              >
                {{ (openingCount().length ? 'pos.cash_count.edit_count' : 'pos.cash_count.count_float') | translate }}
              </button>
            }
            @if (till.branches().length > 1) {
              <label class="field">
                {{ 'pos.branch' | translate }}
                <select
                  name="branch"
                  [ngModel]="till.branchId()"
                  (ngModelChange)="till.branchId.set($event || null)"
                >
                  @if (!till.branchId()) {
                    <option [ngValue]="null" disabled>
                      {{ 'pos.choose_branch' | translate }}
                    </option>
                  }
                  @for (branch of till.branches(); track branch.id) {
                    <option [ngValue]="branch.id">
                      {{ branch.code }} · {{ branch.name }}
                    </option>
                  }
                </select>
              </label>
            }
          </div>
          @if (countRequired() && !openingCount().length) {
            <p class="field-hint">{{ 'pos.cash_count.required_hint' | translate }}</p>
          }
          @if (!auth.canOperate()) {
            <p class="alert alert-info">{{ 'pos.view_only' | translate }}</p>
          }
          <button
            type="submit"
            class="btn btn-primary btn-lg"
            [disabled]="opening() || !auth.canOperate() || !validFloat()"
          >
            {{
              (opening() ? 'pos.opening_shift' : 'pos.open_shift') | translate
            }}
          </button>
        </form>
      } @else {
        @if (till.shiftIsForeign()) {
          <p class="alert alert-warning">
            {{
              (auth.canSupervise()
                ? 'pos.foreign_shift_supervisor'
                : 'pos.shift_belongs_to_another_cashier'
              ) | translate
            }}
          </p>
        }
        <div class="actions">
          <button
            type="button"
            class="btn btn-danger"
            (click)="till.clearTicket()"
            [disabled]="till.lines().length === 0"
            [attr.aria-label]="'pos.clear_ticket' | translate"
            [title]="'pos.clear_ticket' | translate"
          >
            <lucide-icon [img]="ClearIcon" size="18" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="btn btn-success btn-lg charge"
            (click)="chargeRequested.emit()"
            [disabled]="
              till.lines().length === 0 ||
              !till.canSell() ||
              till.charging() ||
              !!till.discountPastLimit()
            "
            data-testid="pos-charge"
          >
            <lucide-icon [img]="CardIcon" size="20" aria-hidden="true" />
            <span>{{
              'pos.charge'
                | translate
                  : { amount: (till.totals().total | vxMoney: till.currency()) }
            }}</span>
            <kbd aria-hidden="true">F9</kbd>
          </button>
        </div>
      }
    </footer>
    @if (countingFloat()) {
      <pos-opening-count-dialog
        [initial]="openingCount()"
        (confirmed)="useOpeningCount($event)"
        (closed)="countingFloat.set(false)"
      />
    }
  `,
  styles: [
    `
      .field-error {
        margin: 0;
        padding: 0 14px 8px;
        color: var(--pos-danger);
        font-size: 0.85rem;
      }
      :host {
        display: flex;
        flex-direction: column;
        min-height: 0;
        background: var(--pos-surface);
        border-left: 1px solid var(--pos-border);
      }
      .head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 14px 16px 6px;
      }
      .head h2 {
        margin: 0;
        font-size: 1.05rem;
      }
      .head__actions {
        display: flex;
        gap: 4px;
      }
      .count {
        display: inline-grid;
        place-items: center;
        min-width: 20px;
        height: 20px;
        padding: 0 6px;
        border-radius: 999px;
        background: var(--pos-primary);
        color: #fff;
        font-size: 0.72rem;
      }
      .customer {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 6px 16px 8px;
        padding: 0 12px;
        min-height: 44px;
        border: 1px solid var(--pos-border-strong);
        border-radius: var(--pos-radius);
        background: var(--pos-bg);
        color: var(--pos-muted);
      }
      .customer:focus-within {
        border-color: var(--pos-primary);
        box-shadow: var(--pos-focus);
      }
      .customer input {
        flex: 1;
        background: transparent;
        border: 0;
        outline: none;
        min-width: 0;
      }
      .customer input:focus-visible {
        box-shadow: none;
      }
      .lines {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding: 4px 8px;
      }
      .line {
        display: grid;
        grid-template-columns: 1fr auto auto auto;
        align-items: center;
        gap: 8px;
        padding: 10px 8px;
        border-radius: 10px;
        border: 1px solid transparent;
        cursor: default;
      }
      .line + .line {
        border-top-color: var(--pos-border);
        border-top-left-radius: 0;
        border-top-right-radius: 0;
      }
      .line--selected {
        background: var(--pos-surface-2);
        border-color: var(--pos-border-strong) !important;
        border-radius: 10px !important;
      }
      .line__info {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }
      .line__name {
        padding: 0;
        border: 0;
        background: none;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
        font-weight: 600;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .line__unit {
        color: var(--pos-faint);
        font-size: 0.8rem;
      }
      .line__total {
        font-weight: 700;
        min-width: 84px;
        text-align: right;
      }
      .line__serials {
        grid-column: 1 / -1;
        color: var(--pos-faint);
        font-size: 0.75rem;
        font-family: var(--pos-font-mono, ui-monospace, monospace);
        overflow-wrap: anywhere;
      }
      .line__discount {
        color: var(--pos-success);
        font-size: 0.8rem;
      }
      .line__tools {
        display: flex;
        align-items: center;
      }
      .discount--on {
        color: var(--pos-success) !important;
      }
      .ticket-discount {
        display: flex;
        align-items: center;
        gap: 8px;
        min-height: 40px;
        padding: 0 12px;
        border-radius: var(--pos-radius);
        border: 1px dashed var(--pos-border-strong);
        background: transparent;
        color: var(--pos-muted);
        font-weight: 600;
      }
      .ticket-discount span {
        flex: 1;
        text-align: left;
      }
      .ticket-discount--on {
        border-style: solid;
        border-color: var(--pos-success);
        color: var(--pos-success);
      }
      .totals .discounts dd {
        color: var(--pos-success);
      }
      .qty {
        display: flex;
        align-items: center;
        gap: 2px;
        background: var(--pos-bg);
        border: 1px solid var(--pos-border);
        border-radius: 10px;
      }
      .qty__input {
        width: 46px;
        text-align: center;
        background: transparent;
        border: 0;
        color: var(--pos-text);
        font-weight: 700;
        -moz-appearance: textfield;
      }
      .qty__input::-webkit-inner-spin-button {
        -webkit-appearance: none;
      }
      .remove:hover {
        color: var(--pos-danger) !important;
      }
      .empty {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        height: 100%;
        min-height: 180px;
        color: var(--pos-faint);
        text-align: center;
        gap: 6px;
      }
      .empty p {
        margin: 0;
      }
      .hint {
        font-size: 0.82rem;
      }
      .foot {
        border-top: 1px solid var(--pos-border);
        padding: 14px 16px 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        background: var(--pos-surface);
      }
      .totals .grand {
        padding-top: 8px;
        border-top: 1px dashed var(--pos-border-strong);
        font-size: 1.5rem;
      }
      .totals .grand dt {
        color: var(--pos-text);
        font-weight: 700;
      }
      .totals .grand dd {
        font-weight: 800;
      }
      .muted {
        color: var(--pos-muted);
        margin: 0;
        font-size: 0.9rem;
      }
      .open-shift {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .open-shift__title {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 0;
        font-weight: 700;
        color: var(--pos-warning);
      }
      .open-shift__row {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
        gap: 10px;
      }
      .actions {
        display: flex;
        gap: 10px;
      }
      .actions .btn-danger {
        min-height: 60px;
        width: 60px;
        padding: 0;
        border-radius: 14px;
      }
      .charge {
        flex: 1;
      }
      .charge kbd {
        background: rgb(0 0 0 / 0.15);
        color: inherit;
        border-color: rgb(0 0 0 / 0.25);
      }
    `,
  ],
})
export class TicketPanelComponent {
  protected readonly till = inject(TillStore);
  protected readonly auth = inject(AuthService);
  private readonly offline = inject(OfflineTillStore);

  /** Cut off, whether a buyer who gives their tax ID can be handed its document: said as they give it. */
  protected readonly buyerRefusal = computed(() =>
    this.offline.offline() && this.till.customerTaxId().trim() ? this.offline.buyerOutlook().refusal : null,
  );

  readonly chargeRequested = output<void>();
  readonly recallRequested = output<void>();
  /** A discount on a line or on the ticket (INV-04), granted in the terminal's discount dialog. */
  readonly discountRequested = output<DiscountTarget>();

  protected readonly MinusIcon = Minus;
  protected readonly PlusIcon = Plus;
  protected readonly TrashIcon = Trash2;
  protected readonly CartIcon = ShoppingCart;
  protected readonly CardIcon = CreditCard;
  protected readonly ParkIcon = PauseCircle;
  protected readonly RecallIcon = PlayCircle;
  protected readonly UserIcon = UserRound;
  protected readonly LockIcon = Lock;
  protected readonly ClearIcon = Eraser;
  protected readonly DiscountIcon = BadgePercent;

  protected openingFloat: number | null = 0;
  protected readonly opening = signal(false);
  /** The float counted note by note, when it was (V5). */
  protected readonly openingCount = signal<CashCountLine[]>([]);
  protected readonly countingFloat = signal(false);
  protected readonly countable = computed(() => cashDenominationsOf(this.till.currency()).length > 0);
  /** The company requires the float counted note by note; the server refuses a total alone. */
  protected readonly countRequired = computed(() => this.countable() && this.till.context()?.requireCashCountByDenomination === true);

  protected useOpeningCount(count: CashCount): void {
    this.openingCount.set(count.lines);
    this.openingFloat = count.total;
    this.countingFloat.set(false);
  }

  /** The line with its own discount; its share of the ticket's shows in the totals. */
  protected alone(line: CartLine): LineAmounts {
    return lineAlone(line, this.till.currency());
  }

  protected validFloat(): boolean {
    const value = Number(this.openingFloat);
    if (this.countRequired() && !this.openingCount().length) return false;
    return this.openingFloat !== null && Number.isFinite(value) && value >= 0;
  }

  protected openShift(): void {
    if (this.opening() || !this.validFloat()) return;
    this.opening.set(true);
    this.till
      .openShift(roundTyped(this.openingFloat), this.openingCount())
      .subscribe({
        next: () => {
          this.opening.set(false);
          this.openingCount.set([]);
        },
        error: () => this.opening.set(false),
      });
  }
}
