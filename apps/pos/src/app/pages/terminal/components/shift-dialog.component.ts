import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { LucideAngularModule, Printer } from 'lucide-angular';
import { ConsentDirective } from '@virtex/shared/ui-consent';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { AuthService } from '../../../core/auth.service';
import { DocumentsService } from '../../../core/documents.service';
import { ShiftReport } from '../../../core/pos-api.service';
import { ToastService } from '../../../core/toast.service';
import { TillStore } from '../../../state/till.store';
import { DevicesService } from '../../../devices/devices.service';
import { DialogComponent } from './dialog.component';
import { CashCount, CashCountComponent } from './cash-count.component';
import { CashCountLine, Consent, cashDenominationsOf, TENDER_METHODS } from '@virtex/shared/types';
import { roundToCurrency, sumInCurrency } from '@virtex/shared/money';

/**
 * The shift: its X report while open, the cash-up, and the Z report once closed.
 *
 * The cashier counts the drawer and types what is there; the till shows the expected amount and the
 * difference as they type, so a miscount is caught before it is recorded rather than explained after.
 */
@Component({
  selector: 'pos-shift-dialog',
  standalone: true,
  imports: [
    ConsentDirective,
    LucideAngularModule,
    TranslateModule,
    DialogComponent,
    CashCountComponent,
    ...FORMAT_PIPES,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pos-dialog
      [title]="closedReport() ? 'pos.report.z_title' : 'pos.report.x_title'"
      [wide]="true"
      (closed)="closed.emit()"
      [dismissible]="!closing()"
    >
      @if (loading()) {
        <p class="muted">{{ 'pos.report.loading' | translate }}</p>
      } @else if (unavailable(); as key) {
        <!-- Another cashier's shift, or a report that could not be read: said here, not an empty dialog (V5). -->
        <p class="alert alert-info" role="status" data-testid="pos-report-unavailable">{{ key | translate }}</p>
      } @else if (report(); as r) {
        <div class="stats">
          <div class="stat">
            <span>{{ 'pos.report.sales_count' | translate }}</span
            ><strong class="num">{{ r.salesCount }}</strong>
          </div>
          <div class="stat">
            <span>{{ 'pos.total' | translate }}</span
            ><strong class="num">{{
              r.total | vxMoney: till.currency()
            }}</strong>
          </div>
          <div class="stat">
            <span>{{ 'pos.report.average_ticket' | translate }}</span
            ><strong class="num">{{
              r.averageTicket | vxMoney: till.currency()
            }}</strong>
          </div>
          <div class="stat">
            <span>{{ 'pos.report.items_sold' | translate }}</span
            ><strong class="num">{{ r.itemsSold }}</strong>
          </div>
        </div>

        <div class="cols">
          <section>
            <h3>{{ 'pos.report.by_method' | translate }}</h3>
            <dl class="kv">
              @for (m of methods; track m) {
                <div>
                  <dt>{{ 'pos.pay.method.' + m | translate }}</dt>
                  <dd>{{ r.byMethod[m] | vxMoney: till.currency() }}</dd>
                </div>
              }
              <div>
                <dt>{{ 'pos.taxes' | translate }}</dt>
                <dd>{{ r.tax | vxMoney: till.currency() }}</dd>
              </div>
              <div>
                <dt>
                  {{
                    'pos.report.voided' | translate: { count: r.voidedCount }
                  }}
                </dt>
                <dd>{{ r.voidedTotal | vxMoney: till.currency() }}</dd>
              </div>
              @if (r.refundsCount) {
                <div>
                  <dt>
                    {{
                      'pos.report.refunds' | translate: { count: r.refundsCount }
                    }}
                  </dt>
                  <dd>{{ r.refundsTotal ?? 0 | vxMoney: till.currency() }}</dd>
                </div>
              }
              @if (r.discountsCount) {
                <!-- What the shift's standing sales were discounted, so the cash-up explains it (INV-04). -->
                <div data-testid="pos-report-discounts">
                  <dt>
                    {{
                      'pos.report.discounts' | translate: { count: r.discountsCount }
                    }}
                  </dt>
                  <dd>−{{ r.discountsTotal ?? 0 | vxMoney: till.currency() }}</dd>
                </div>
              }
            </dl>
          </section>
          <section>
            <h3>{{ 'pos.report.top_products' | translate }}</h3>
            @if (r.topProducts.length) {
              <ol class="top">
                @for (p of r.topProducts.slice(0, 5); track p.productId) {
                  <li>
                    <span>{{ p.quantity }} × {{ p.productName }}</span
                    ><span class="num">{{
                      p.total | vxMoney: till.currency()
                    }}</span>
                  </li>
                }
              </ol>
            } @else {
              <p class="muted">{{ 'pos.report.no_sales' | translate }}</p>
            }
          </section>
        </div>

        <section class="cashup">
          <h3>{{ 'pos.report.cash_up' | translate }}</h3>
          <dl class="kv">
            <div>
              <dt>{{ 'pos.report.opening_float' | translate }}</dt>
              <dd>{{ r.shift.openingBalance | vxMoney: till.currency() }}</dd>
            </div>
            <div>
              <dt>{{ 'pos.report.cash_sales' | translate }}</dt>
              <dd>{{ r.byMethod.cash | vxMoney: till.currency() }}</dd>
            </div>
            @if (r.cashRefunds) {
              <div>
                <dt>{{ 'pos.report.cash_refunds' | translate }}</dt>
                <dd>{{ -r.cashRefunds | vxMoney: till.currency() }}</dd>
              </div>
            }
            <div class="strong">
              <dt>{{ 'pos.report.expected_cash' | translate }}</dt>
              <dd>{{ expected() | vxMoney: till.currency() }}</dd>
            </div>
            @if (closedReport()) {
              <div>
                <dt>{{ 'pos.counted_cash' | translate }}</dt>
                <dd>{{ r.shift.closingBalance | vxMoney: till.currency() }}</dd>
              </div>
              <div
                class="strong"
                [class.bad]="(r.shift.closingVariance ?? 0) !== 0"
              >
                <dt>{{ 'pos.report.variance' | translate }}</dt>
                <dd>
                  {{ r.shift.closingVariance | vxMoney: till.currency() }}
                </dd>
              </div>
            }
          </dl>
          @for (stage of countStages(r); track stage.key) {
            <!-- The drawer as it was counted, note by note (V5). -->
            <section class="counted" [attr.data-testid]="'pos-report-count-' + stage.key">
              <h4>{{ stage.titleKey | translate }}</h4>
              <ul>
                @for (line of stage.lines; track line.form + line.value) {
                  <li>
                    <span class="num">{{ line.quantity }} × {{ line.value | vxMoney: till.currency() }}</span>
                    <span class="num">{{ line.quantity * line.value | vxMoney: till.currency() }}</span>
                  </li>
                }
              </ul>
            </section>
          }
          @if (r.drawerOpenings?.length) {
            <!-- Each time a supervisor opened the drawer with no sale (V6). -->
            <section class="counted" data-testid="pos-report-drawer-openings">
              <h4>{{ 'pos.report.drawer_openings' | translate: { count: r.drawerOpenings!.length } }}</h4>
              <ul>
                @for (opening of r.drawerOpenings; track opening.openedAt) {
                  <li><span>{{ opening.reason }}</span><span class="num">{{ opening.openedAt | vxDate: 'time' }}</span></li>
                }
              </ul>
            </section>
          }
          @if (!closedReport() && mayOpenDrawer()) {
            <!-- A supervisor opens the drawer with no sale, saying why; recorded before it opens (V6). -->
            <section class="drawer" data-testid="pos-drawer-open-section">
              <label class="field">
                {{ 'pos.drawer.reason' | translate }}
                <input type="text" maxlength="200" autocomplete="off" [value]="drawerReason()"
                  (input)="drawerReason.set($any($event.target).value)" data-testid="pos-drawer-reason" />
              </label>
              <button type="button" class="btn" [disabled]="drawerReason().trim().length < 3 || openingDrawer()"
                vxConsent="open_till_drawer" (given)="openDrawer($event)" data-testid="pos-drawer-open">
                {{ 'pos.drawer.open_without_sale' | translate }}
              </button>
            </section>
          }
          @if (!closedReport()) {
            @if (mayClose()) {
              @if (countable()) {
                <!-- The drawer counted note by note (V5): required by the company, or the cashier's choice. -->
                <div class="mode" role="group" [attr.aria-label]="'pos.cash_count.mode' | translate">
                  <button
                    type="button"
                    class="btn btn-sm"
                    [class.btn-primary]="byDenomination()"
                    [attr.aria-pressed]="byDenomination()"
                    (click)="setByDenomination(true)"
                    data-testid="pos-count-by-denomination"
                  >
                    {{ 'pos.cash_count.by_denomination' | translate }}
                  </button>
                  @if (!countRequired()) {
                    <button
                      type="button"
                      class="btn btn-sm"
                      [class.btn-primary]="!byDenomination()"
                      [attr.aria-pressed]="!byDenomination()"
                      (click)="setByDenomination(false)"
                      data-testid="pos-count-by-total"
                    >
                      {{ 'pos.cash_count.by_total' | translate }}
                    </button>
                  } @else {
                    <span class="field-hint">{{ 'pos.cash_count.required_hint' | translate }}</span>
                  }
                </div>
              }
              @if (byDenomination()) {
                <pos-cash-count [currency]="till.currency()" (changed)="setCount($event)" />
              } @else {
                <label class="field">
                  {{ 'pos.counted_cash' | translate }}
                  <input
                    class="count num"
                    cdkFocusInitial
                    type="number"
                    min="0"
                    step="0.01"
                    inputmode="decimal"
                    [value]="counted() ?? ''"
                    (input)="setCounted($event)"
                    (keydown.enter)="afterCounting()"
                    data-testid="pos-counted-cash"
                  />
                </label>
              }
              @if (variance() !== null) {
                <p
                  class="variance"
                  [class.bad]="variance() !== 0"
                  role="status"
                >
                  @if (variance() === 0) {
                    {{ 'pos.report.balanced' | translate }}
                  } @else if (variance()! > 0) {
                    {{
                      'pos.report.over'
                        | translate
                          : { amount: (variance() | vxMoney: till.currency()) }
                    }}
                  } @else {
                    {{
                      'pos.report.short'
                        | translate
                          : {
                              amount: (-variance()! | vxMoney: till.currency()),
                            }
                    }}
                  }
                </p>
                @if (variance() !== 0) {
                  <!-- Over or short is explained while the cashier still remembers why (QA R3-B09). -->
                  <label class="field">
                    {{ 'pos.variance_reason' | translate }}
                    <textarea
                      #varianceReason
                      rows="2"
                      maxlength="500"
                      required
                      [value]="notes()"
                      (input)="notes.set($any($event.target).value)"
                      data-testid="pos-variance-reason"
                    ></textarea>
                  </label>
                }
              }
            } @else {
              <p class="alert alert-info">
                {{ 'pos.shift_belongs_to_another_cashier' | translate }}
              </p>
            }
          }
        </section>
      }

      <ng-container dialog-actions>
        @if (report()) {
          <button type="button" class="btn" (click)="print()">
            <lucide-icon [img]="PrintIcon" size="16" aria-hidden="true" />
            {{ 'pos.report.print' | translate }}
          </button>
        }
        @if (closedReport()) {
          <button type="button" class="btn btn-primary" (click)="closed.emit()">
            {{ 'pos.report.done' | translate }}
          </button>
        } @else {
          <button
            type="button"
            class="btn"
            (click)="closed.emit()"
            [disabled]="closing()"
          >
            {{ 'pos.cancel' | translate }}
          </button>
          @if (mayClose()) {
            <button
              type="button"
              #closeShiftButton
              class="btn btn-danger"
              [disabled]="variance() === null || closing() || !explained()"
              vxConsent="close_till_shift"
              (given)="close($event)"
              data-testid="pos-confirm-close"
            >
              {{
                (closing() ? 'pos.closing_shift' : 'pos.confirm_close_shift')
                  | translate
              }}
            </button>
          }
        }
      </ng-container>
    </pos-dialog>
  `,
  styles: [
    `
      .muted {
        color: var(--pos-muted);
        margin: 0;
      }
      .stats {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 10px;
      }
      .stat {
        background: var(--pos-bg);
        border: 1px solid var(--pos-border);
        border-radius: 12px;
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .stat span {
        color: var(--pos-muted);
        font-size: 0.8rem;
      }
      .stat strong {
        font-size: 1.3rem;
      }
      .cols {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 16px;
      }
      h3 {
        margin: 0 0 8px;
        font-size: 0.95rem;
        color: var(--pos-muted);
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .top {
        margin: 0;
        padding: 0;
        list-style: none;
        display: grid;
        gap: 6px;
      }
      .top li {
        display: flex;
        justify-content: space-between;
        gap: 8px;
      }
      .cashup {
        border-top: 1px solid var(--pos-border);
        padding-top: 14px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .strong {
        font-size: 1.1rem;
      }
      .strong dt {
        color: var(--pos-text) !important;
        font-weight: 700;
      }
      .bad dd,
      .variance.bad {
        color: var(--pos-warning);
      }
      .count {
        font-size: 1.4rem !important;
        font-weight: 700;
      }
      .variance {
        margin: 0;
        font-weight: 700;
        color: var(--pos-success);
      }
      .mode {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .drawer { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
      .drawer .field { width: 100%; }
      .counted h4 {
        margin: 0 0 6px;
        font-size: 0.85rem;
        color: var(--pos-muted);
      }
      .counted ul {
        margin: 0;
        padding: 0;
        list-style: none;
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
        gap: 4px 16px;
      }
      .counted li {
        display: flex;
        justify-content: space-between;
        gap: 8px;
      }
      @media (max-width: 720px) {
        .stats {
          grid-template-columns: repeat(2, 1fr);
        }
        .cols {
          grid-template-columns: 1fr;
        }
      }
    `,
  ],
})
export class ShiftDialogComponent {
  protected readonly till = inject(TillStore);
  private readonly auth = inject(AuthService);
  private readonly documents = inject(DocumentsService);
  private readonly toast = inject(ToastService);
  private readonly devices = inject(DevicesService);
  readonly closed = output<void>();

  protected readonly PrintIcon = Printer;
  private readonly closeButton = viewChild<ElementRef<HTMLElement>>('closeShiftButton');
  private readonly whyVariance = viewChild<ElementRef<HTMLElement>>('varianceReason');
  protected readonly methods = TENDER_METHODS;

  protected readonly loading = signal(true);
  protected readonly report = signal<ShiftReport | null>(null);
  /** Why there is no report to show. */
  protected readonly unavailable = signal<string | null>(null);
  protected readonly counted = signal<number | null>(null);
  /** The count note by note, when the drawer is counted that way (V5). */
  protected readonly countLines = signal<CashCountLine[]>([]);
  /** The company's currency has notes and coins to count. */
  protected readonly countable = computed(() => cashDenominationsOf(this.till.currency()).length > 0);
  /** The company requires the count note by note; the server refuses a total alone. */
  protected readonly countRequired = computed(() => this.countable() && this.till.context()?.requireCashCountByDenomination === true);
  private readonly countChoice = signal<boolean | null>(null);
  protected readonly byDenomination = computed(() => this.countRequired() || (this.countable() && this.countChoice() === true));
  protected readonly notes = signal('');
  /** A supervisor, at this till's own open shift, with a drawer the till can open (V6). */
  protected readonly mayOpenDrawer = computed(() => this.auth.canSupervise() && this.till.shiftReady() && this.devices.canPulseDrawer());
  protected readonly drawerReason = signal('');
  protected readonly openingDrawer = signal(false);
  /** A matching count needs no words; a variance needs a reason, as the server requires. */
  protected readonly explained = computed(() => this.variance() === 0 || this.notes().trim().length >= 3);
  protected readonly closing = signal(false);
  protected readonly closedReport = computed(
    () => this.report()?.shift.status === 'CLOSED',
  );
  protected readonly expected = computed(() => {
    const r = this.report();
    if (!r) return 0;
    return this.closedReport() && r.shift.expectedBalance != null
      ? r.shift.expectedBalance
      : r.expectedCash;
  });
  protected readonly variance = computed(() => {
    const counted = this.counted();
    return counted === null ? null : sumInCurrency([counted, -this.expected()], this.till.currency());
  });
  /** The cashier who opened the shift, or a supervisor. The server checks the same thing. */
  protected readonly mayClose = computed(
    () => !this.till.shiftIsForeign() || this.auth.canSupervise(),
  );

  constructor() {
    const shift = this.till.shift();
    if (!shift) {
      this.loading.set(false);
      return;
    }
    // Another cashier's takings are a supervisor's to read; the server refuses them as well (V5).
    if (!this.till.shiftIsMine()) {
      this.loading.set(false);
      this.unavailable.set('pos.shift_belongs_to_another_cashier');
      return;
    }
    this.load(shift.id);
  }

  protected setByDenomination(on: boolean): void {
    this.countChoice.set(on);
    this.counted.set(null);
    this.countLines.set([]);
  }

  /** The counter's total is the counted cash; a count of nothing is no count yet. */
  protected setCount(count: CashCount): void {
    this.countLines.set(count.lines);
    this.counted.set(count.lines.length ? count.total : null);
  }

  /** The counts the report shows: the float handed over and the cash-up, those that were made. */
  protected countStages(report: ShiftReport): Array<{ key: string; titleKey: string; lines: CashCountLine[] }> {
    const counts = report.cashCounts;
    if (!counts) return [];
    return [
      { key: 'opening', titleKey: 'pos.report.count_opening', lines: counts.opening },
      { key: 'closing', titleKey: 'pos.report.count_closing', lines: counts.closing },
    ].filter((stage) => stage.lines.length > 0);
  }

  protected setCounted(event: Event): void {
    const value = (event.target as HTMLInputElement).valueAsNumber;
    this.counted.set(Number.isFinite(value) && value >= 0 ? value : null);
  }

  /**
   * Enter in the box says «counted», not «close»: it used to close the shift, which cannot be opened
   * again, with whatever had been typed so far. It goes to what comes next: why it does not match,
   * or the button that closes.
   */
  protected afterCounting(): void {
    (this.explained() ? this.closeButton() : this.whyVariance())?.nativeElement.focus();
  }

  protected close(consent: Consent<'close_till_shift'>): void {
    const counted = this.counted();
    const shiftId = this.report()?.shift.id;
    if (counted === null || this.closing() || !shiftId || !this.explained()) return;
    this.closing.set(true);
    const lines = this.byDenomination() ? this.countLines() : undefined;
    this.till.closeShift(roundToCurrency(counted, this.till.currency()), consent, this.variance() === 0 ? undefined : this.notes().trim(), lines).subscribe({
      next: () => {
        this.closing.set(false);
        // The Z report: the closed shift, with its counted cash and variance.
        this.load(shiftId);
      },
      error: () => this.closing.set(false),
    });
  }

  protected print(): void {
    const report = this.report();
    if (report) void this.documents.printReport(report);
  }

  private load(shiftId: string): void {
    this.loading.set(true);
    this.till.report(shiftId).subscribe({
      next: (report) => {
        this.report.set(report);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        const key = this.till.errorKey(err, 'pos.report.error');
        this.unavailable.set(key);
        this.toast.error(key);
      },
    });
  }

  /** Records the opening and its reason, then opens the drawer; the report shows it at once. */
  protected openDrawer(consent: Consent<'open_till_drawer'>): void {
    const reason = this.drawerReason().trim();
    if (reason.length < 3 || this.openingDrawer()) return;
    this.openingDrawer.set(true);
    this.till.openDrawerWithoutSale(reason, consent).subscribe({
      next: () => {
        this.openingDrawer.set(false);
        this.drawerReason.set('');
        const shiftId = this.report()?.shift.id;
        if (shiftId) this.load(shiftId);
      },
      error: () => this.openingDrawer.set(false),
    });
  }
}
