import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { TranslateModule, FORMAT_PIPES, FormatService } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/auth.service';
import {
  type Discount,
  type LineAmounts,
  discountOff,
  documentAmounts,
  grantedDiscount,
  roundToCurrency,
  sumInCurrency,
} from '@virtex/shared/money';
import { type CartLine, firstPastDiscountLimit, lineAlone, priceLines } from '../../../domain/cart';
import { TillStore } from '../../../state/till.store';
import { DialogComponent } from './dialog.component';

/** What a discount is granted on: one line of the ticket, or the whole of it. */
export type DiscountTarget = { kind: 'line'; productId: string } | { kind: 'ticket' };

/** The percentages a cashier taps most; any other is typed. */
const QUICK_PERCENTS = [5, 10, 15, 20] as const;

/**
 * Grant a discount on a line or on the whole ticket (audit 2026-11-07, INV-04): a percentage or an
 * amount, what it takes off and what is left, before it is applied.
 *
 * A cashier grants up to the company's limit on each line (`pos_cashier_discount_limit_bps`); past
 * it, the dialog says a supervisor grants it and does not apply it — the server would refuse the
 * sale anyway. A supervisor signed in at the till grants any, and the server records that they did.
 */
@Component({
  selector: 'pos-discount-dialog',
  standalone: true,
  imports: [TranslateModule, DialogComponent, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pos-dialog [title]="'pos.discount.title'" (closed)="closed.emit()">
      <div class="target" data-testid="pos-discount-target">
        <span>{{
          (line() ? 'pos.discount.on_line' : 'pos.discount.on_ticket')
            | translate: { name: line()?.name ?? '' }
        }}</span>
        <strong class="num">{{ base() | vxMoney: till.currency() }}</strong>
      </div>

      <div
        class="kinds"
        role="radiogroup"
        [attr.aria-label]="'pos.discount.kind_label' | translate"
      >
        @for (k of kinds; track k) {
          <button
            type="button"
            role="radio"
            class="kind"
            [class.active]="kind() === k"
            [attr.aria-checked]="kind() === k"
            (click)="choose(k)"
            [attr.data-testid]="'pos-discount-kind-' + k"
          >
            {{ 'pos.discount.kind.' + k | translate }}
          </button>
        }
      </div>

      <label class="field">
        {{
          (kind() === 'percent' ? 'pos.discount.percent' : 'pos.discount.amount')
            | translate
        }}
        <input
          class="value-input num"
          cdkFocusInitial
          type="number"
          min="0"
          step="0.01"
          inputmode="decimal"
          [attr.max]="kind() === 'percent' ? 100 : base()"
          [value]="value() ?? ''"
          (input)="value.set(num($event))"
          (keydown.enter)="apply()"
          data-testid="pos-discount-value"
        />
      </label>
      @if (kind() === 'percent') {
        <div
          class="quick"
          role="group"
          [attr.aria-label]="'pos.discount.quick' | translate"
        >
          @for (p of quickPercents; track p) {
            <button
              type="button"
              class="btn btn-sm"
              [class.btn-primary]="value() === p"
              (click)="value.set(p)"
            >
              {{ p / 100 | vxPercent }}
            </button>
          }
        </div>
      }

      <dl class="kv summary">
        <div>
          <dt>{{ 'pos.discount.off' | translate }}</dt>
          <dd data-testid="pos-discount-off">
            −{{ off() | vxMoney: till.currency() }}
          </dd>
        </div>
        <div>
          <dt>{{ 'pos.discount.leaves' | translate }}</dt>
          <dd>{{ leaves() | vxMoney: till.currency() }}</dd>
        </div>
      </dl>

      @if (hint(); as h) {
        <p class="field-hint" data-testid="pos-discount-hint">
          {{ h.key | translate: h.params }}
        </p>
      }
      @if (problem(); as p) {
        <p class="alert alert-error" role="alert" data-testid="pos-discount-refused">
          {{ p.key | translate: p.params }}
        </p>
      }

      <ng-container dialog-actions>
        @if (current()) {
          <button
            type="button"
            class="btn btn-ghost"
            (click)="remove()"
            data-testid="pos-discount-remove"
          >
            {{ 'pos.discount.remove' | translate }}
          </button>
        }
        <button type="button" class="btn" (click)="closed.emit()">
          {{ 'pos.cancel' | translate }}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          [disabled]="!!problem() || !candidate()"
          (click)="apply()"
          data-testid="pos-discount-apply"
        >
          {{ 'pos.discount.apply' | translate }}
        </button>
      </ng-container>
    </pos-dialog>
  `,
  styles: [
    `
      .target {
        display: flex;
        justify-content: space-between;
        align-items: baseline;
        gap: 12px;
        padding: 12px 14px;
        border-radius: 12px;
        background: var(--pos-bg);
        border: 1px solid var(--pos-border);
      }
      .target span {
        color: var(--pos-muted);
        min-width: 0;
        overflow-wrap: anywhere;
      }
      .target strong {
        font-size: 1.3rem;
        white-space: nowrap;
      }
      .kinds {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 8px;
      }
      .kind {
        min-height: 48px;
        border-radius: 12px;
        border: 1px solid var(--pos-border-strong);
        background: var(--pos-surface-2);
        font-weight: 600;
        color: var(--pos-muted);
      }
      .kind.active {
        border-color: var(--pos-primary);
        background: color-mix(in srgb, var(--pos-primary) 18%, transparent);
        color: var(--pos-text);
      }
      .value-input {
        font-size: 1.4rem !important;
        font-weight: 700;
      }
      .quick {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .summary {
        padding: 12px 14px;
        border-radius: 12px;
        background: var(--pos-bg);
        font-size: 1.05rem;
      }
    `,
  ],
})
export class DiscountDialogComponent implements OnInit {
  readonly target = input.required<DiscountTarget>();
  readonly closed = output<void>();

  protected readonly till = inject(TillStore);
  private readonly auth = inject(AuthService);
  private readonly format = inject(FormatService);

  protected readonly kinds: ReadonlyArray<Discount['kind']> = ['percent', 'amount'];
  protected readonly quickPercents = QUICK_PERCENTS;
  protected readonly kind = signal<Discount['kind']>('percent');
  protected readonly value = signal<number | null>(null);

  /** The line the discount is for; null for the whole ticket. */
  protected readonly line = computed<CartLine | null>(() => {
    const target = this.target();
    return target.kind === 'line'
      ? (this.till.lines().find((line) => line.productId === target.productId) ?? null)
      : null;
  });
  /** The discount already granted on the target, if any. */
  protected readonly current = computed<Discount | null>(() =>
    this.target().kind === 'ticket' ? this.till.ticketDiscount() : (this.line()?.discount ?? null),
  );
  private readonly beforeTicketDiscount = computed(() => this.totalsWith(null));
  /**
   * What the discount comes off: the line's amount before tax, or what the lines come to after
   * their own discounts, before tax.
   */
  protected readonly base = computed(() => {
    const line = this.line();
    if (line) return lineAlone(line, this.till.currency()).gross;
    return this.beforeTicketDiscount().subtotal;
  });
  /** The discount as typed, when it is one. */
  protected readonly candidate = computed<Discount | null>(() => {
    const value = this.value();
    return value === null ? null : grantedDiscount({ kind: this.kind(), value }, this.till.currency());
  });
  /** The ticket's lines and its discount, as they would be with the candidate applied. */
  private readonly preview = computed(() => {
    const candidate = this.candidate();
    const target = this.target();
    if (target.kind === 'ticket') return { lines: this.till.lines(), ticket: candidate };
    return {
      lines: this.till.lines().map((line) =>
        line.productId === target.productId ? { ...line, discount: candidate } : line,
      ),
      ticket: this.till.ticketDiscount(),
    };
  });
  /** What the candidate takes off: the line's own discount, or the ticket's shares added up. */
  protected readonly off = computed(() => {
    const candidate = this.candidate();
    if (this.line()) return discountOff(candidate, this.base(), this.till.currency());
    return sumInCurrency([this.totalsWith(candidate).discount, -this.beforeTicketDiscount().discount], this.till.currency());
  });
  protected readonly leaves = computed(() => sumInCurrency([this.base(), -this.off()], this.till.currency()));

  /** Why the candidate cannot be applied: not a valid discount, or more than the user grants. */
  protected readonly problem = computed<{ key: string; params: Record<string, unknown> } | null>(() => {
    const value = this.value();
    if (value === null) return null;
    if (!Number.isFinite(value) || value < 0) return { key: 'pos.discount.invalid', params: {} };
    if (this.kind() === 'percent' && value > 100) return { key: 'pos.discount.percent_too_high', params: {} };
    if (this.kind() === 'amount' && roundToCurrency(value, this.till.currency()) > this.base())
      return {
        key: 'pos.discount.amount_too_high',
        params: { amount: this.format.money(this.base(), this.till.currency()) },
      };
    if (!this.candidate()) return null;
    const { lines, ticket } = this.preview();
    return this.till.discountRefusal(lines, ticket);
  });

  /**
   * What the company lets a cashier grant, said before they type; to a supervisor, that what they
   * grant is past it — the server records the sale as discounted by them.
   */
  protected readonly hint = computed<{ key: string; params: Record<string, unknown> } | null>(() => {
    const limit = this.till.discountLimitBps();
    if (limit === null) return null;
    const params = this.format.localizeParams({ limit: limit / 100 });
    if (!this.auth.canSupervise()) {
      return limit > 0
        ? { key: 'pos.discount.cashier_limit', params }
        : { key: 'pos.discount.supervisor_only_hint', params: {} };
    }
    const { lines, ticket } = this.preview();
    const past = firstPastDiscountLimit(priceLines(lines, ticket, this.till.currency()), limit, this.till.currency());
    return past && this.candidate() ? { key: 'pos.discount.supervisor_grants', params } : null;
  });

  ngOnInit(): void {
    const current = this.current();
    if (current) {
      this.kind.set(current.kind);
      this.value.set(current.value);
    }
  }

  /** What the ticket would come to with this discount on the whole of it. */
  private totalsWith(ticket: Discount | null): LineAmounts {
    return documentAmounts(priceLines(this.till.lines(), ticket, this.till.currency()), this.till.currency());
  }

  protected choose(kind: Discount['kind']): void {
    if (kind === this.kind()) return;
    this.kind.set(kind);
    // A percentage is not an amount: what was typed for one is not kept for the other.
    const current = this.current();
    this.value.set(current?.kind === kind ? current.value : null);
  }

  protected num(event: Event): number | null {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    return Number.isFinite(value) ? value : null;
  }

  protected apply(): void {
    const candidate = this.candidate();
    if (!candidate || this.problem()) return;
    const target = this.target();
    const applied =
      target.kind === 'ticket'
        ? this.till.setTicketDiscount(candidate)
        : this.till.setLineDiscount(target.productId, candidate);
    if (applied) this.closed.emit();
  }

  protected remove(): void {
    const target = this.target();
    if (target.kind === 'ticket') this.till.setTicketDiscount(null);
    else this.till.setLineDiscount(target.productId, null);
    this.closed.emit();
  }
}
