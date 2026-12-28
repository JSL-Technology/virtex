import { ChangeDetectionStrategy, Component, computed, effect, input, output, signal, untracked } from '@angular/core';
import { multiplyAmount } from '@virtex/shared/money';
import { CashCountLine, CashDenomination, cashDenominationsOf, tallyCashCount } from '@virtex/shared/types';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';

/** What the counter reports: the lines with a quantity, largest first, and what they add up to. */
export interface CashCount {
  lines: CashCountLine[];
  total: number;
}

/**
 * The drawer counted note by note and coin by coin (doc 15, V5).
 *
 * One row per note and coin of the company's currency, largest first: the cashier types how many
 * there are, the row shows what they are worth and the counter adds them up exactly (in cents, as
 * the server does). It reports every change, so the dialog around it shows the total, the expected
 * cash and the difference as the cashier counts.
 */
@Component({
  selector: 'pos-cash-count',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="count" data-testid="pos-cash-count">
      @for (group of groups(); track group.form) {
        <fieldset>
          <legend>{{ (group.form === 'NOTE' ? 'pos.cash_count.notes' : 'pos.cash_count.coins') | translate }}</legend>
          @for (d of group.items; track d.value) {
            <div class="row">
              <label class="denomination num" [for]="id(d)">{{ d.value | vxMoney: currency() }}</label>
              <span class="times" aria-hidden="true">×</span>
              <input
                class="qty num"
                [id]="id(d)"
                type="number"
                min="0"
                step="1"
                inputmode="numeric"
                [attr.aria-label]="'pos.cash_count.quantity_of' | translate: { value: (d.value | vxMoney: currency()) }"
                [value]="quantityOf(d) ?? ''"
                (input)="setQuantity(d, $event)"
                [attr.data-testid]="id(d)"
              />
              <span class="amount num">{{ amountOf(d) | vxMoney: currency() }}</span>
            </div>
          }
        </fieldset>
      }
      <p class="total" role="status" data-testid="pos-count-total">
        <span>{{ 'pos.cash_count.total' | translate }}</span>
        <strong class="num">{{ count().total | vxMoney: currency() }}</strong>
      </p>
    </div>
  `,
  styles: [
    `
      .count {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 12px 16px;
        min-width: 0;
      }
      fieldset {
        border: 1px solid var(--pos-border);
        border-radius: 12px;
        padding: 8px 12px 10px;
        margin: 0;
        min-inline-size: 0;
        display: grid;
        align-content: start;
        gap: 6px;
      }
      legend {
        padding: 0 4px;
        color: var(--pos-muted);
        font-size: 0.8rem;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto 5.5rem minmax(0, 1fr);
        align-items: center;
        gap: 8px;
      }
      .denomination {
        font-weight: 600;
      }
      .times {
        color: var(--pos-muted);
      }
      .qty {
        width: 100%;
        text-align: right;
      }
      .amount {
        text-align: right;
        color: var(--pos-muted);
      }
      .total {
        grid-column: 1 / -1;
        margin: 0;
        display: flex;
        justify-content: space-between;
        font-size: 1.1rem;
      }
      @media (max-width: 720px) {
        .count {
          grid-template-columns: 1fr;
        }
      }
    `,
  ],
})
export class CashCountComponent {
  /** The company's currency: which notes and coins there are (none until the till's context loads). */
  readonly currency = input.required<string | null>();
  /** A count to start from (a recount after a refusal); empty: all blank. */
  readonly initial = input<readonly CashCountLine[]>([]);
  readonly changed = output<CashCount>();

  protected readonly quantities = signal<Partial<Record<string, number>>>({});

  protected readonly groups = computed(() => {
    const all = cashDenominationsOf(this.currency());
    return (['NOTE', 'COIN'] as const)
      .map((form) => ({ form, items: all.filter((d) => d.form === form) }))
      .filter((group) => group.items.length > 0);
  });

  /** The count as the server will add it up; a quantity the input let through as invalid is left out. */
  readonly count = computed<CashCount>(() => {
    const lines = Object.entries(this.quantities()).flatMap(([key, quantity]) => {
      if (quantity === undefined) return [];
      const [form, value] = key.split(':');
      return [{ form: form as CashDenomination['form'], value: Number(value), quantity }];
    });
    const tally = tallyCashCount(this.currency() ?? '', lines);
    return 'problem' in tally ? { lines: [], total: 0 } : tally;
  });

  constructor() {
    effect(() => {
      const start = this.initial();
      untracked(() => this.quantities.set(Object.fromEntries(start.map((line) => [this.key(line), line.quantity]))));
    });
    effect(() => {
      const count = this.count();
      untracked(() => this.changed.emit(count));
    });
  }

  protected key(d: Pick<CashDenomination, 'form' | 'value'>): string {
    return `${d.form}:${d.value}`;
  }

  protected id(d: CashDenomination): string {
    return `pos-count-${d.form}-${String(d.value).replace('.', '_')}`;
  }

  /** How many of it were counted; null while the row is blank. */
  protected quantityOf(d: CashDenomination): number | null {
    return this.quantities()[this.key(d)] ?? null;
  }

  protected amountOf(d: CashDenomination): number {
    return multiplyAmount(d.value, this.quantityOf(d) ?? 0);
  }

  protected setQuantity(d: CashDenomination, event: Event): void {
    const raw = (event.target as HTMLInputElement).valueAsNumber;
    const quantity = Number.isInteger(raw) && raw >= 0 ? raw : 0;
    this.quantities.update((all) => {
      const next = { ...all };
      if (quantity > 0) next[this.key(d)] = quantity;
      else delete next[this.key(d)];
      return next;
    });
  }
}
