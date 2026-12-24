import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { TerminalConfigService } from '../../core/terminal-config.service';
import {
  customerDisplayChannelName,
  isCustomerDisplayMessage,
  type CustomerDisplayMessage,
} from '../../devices/customer-display';

/**
 * The customer's screen (doc 15, V6): the ticket as the cashier rings it, what they pay and their
 * change, a welcome between customers.
 *
 * It holds no session and asks the server nothing: the till on this device publishes to it over a
 * same-origin `BroadcastChannel` (`customer-display.ts`), with every amount already formatted. Its
 * route needs no sign-in for that reason — opened alone, it shows the welcome and nothing else.
 */
@Component({
  selector: 'pos-customer-display',
  standalone: true,
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="display" [attr.lang]="lang()">
      @switch (message().type) {
        @case ('ticket') {
          @if (ticket(); as t) {
            <header class="shop">{{ t.shop }}</header>
            <ol class="lines" data-testid="display-lines">
              @for (line of t.lines; track $index) {
                <li>
                  <span class="name">{{ line.name }}<small>{{ line.detail }}</small></span>
                  <span class="amount">{{ line.amount }}</span>
                </li>
              }
            </ol>
            <footer class="totals">
              @if (t.discount) {
                <p><span>{{ 'pos.display.discount' | translate }}</span><span>{{ t.discount }}</span></p>
              }
              <p><span>{{ 'pos.taxes' | translate }}</span><span>{{ t.tax }}</span></p>
              <p class="total" data-testid="display-total"><span>{{ 'pos.total' | translate }}</span><span>{{ t.total }}</span></p>
            </footer>
          }
        }
        @case ('paid') {
          @if (paid(); as p) {
            <section class="center" data-testid="display-paid">
              <p class="big">{{ 'pos.display.thanks' | translate }}</p>
              <p><span>{{ 'pos.total' | translate }}</span> <strong>{{ p.total }}</strong></p>
              <p><span>{{ 'pos.display.paid' | translate }}</span> <strong>{{ p.paid }}</strong></p>
              @if (p.change) {
                <p class="change" data-testid="display-change"><span>{{ 'pos.pay.change' | translate }}</span> <strong>{{ p.change }}</strong></p>
              }
            </section>
          }
        }
        @default {
          <section class="center" data-testid="display-idle">
            @if (shop()) {
              <p class="shop-name">{{ shop() }}</p>
            }
            <p class="big">{{ 'pos.display.welcome' | translate }}</p>
          </section>
        }
      }
    </main>
  `,
  styles: [
    `
      :host { display: block; height: 100vh; background: var(--pos-bg, #0f172a); color: var(--pos-fg, #f8fafc); }
      .display { height: 100%; display: flex; flex-direction: column; padding: 32px 40px; box-sizing: border-box;
        font-size: clamp(18px, 2.2vw, 30px); font-variant-numeric: tabular-nums; }
      .shop { font-weight: 600; opacity: 0.8; margin-bottom: 16px; }
      .lines { flex: 1; overflow: auto; list-style: none; margin: 0; padding: 0; }
      .lines li { display: flex; justify-content: space-between; gap: 16px; padding: 10px 0; border-bottom: 1px solid rgba(148, 163, 184, 0.25); }
      .name { display: flex; flex-direction: column; }
      .name small { opacity: 0.7; font-size: 0.7em; }
      .amount { white-space: nowrap; }
      .totals p { display: flex; justify-content: space-between; gap: 16px; margin: 6px 0; }
      .total { font-size: 1.6em; font-weight: 700; }
      .center { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; text-align: center; }
      /* Label and amount side by side, apart: the template's whitespace is not kept. */
      .center p { display: flex; justify-content: center; align-items: baseline; gap: 0.5em; margin: 0; }
      .big { font-size: 2em; font-weight: 700; margin: 0; }
      .shop-name { opacity: 0.8; margin: 0; }
      .change { font-size: 1.5em; }
    `,
  ],
})
export class CustomerDisplayComponent {
  private readonly translate = inject(TranslateService);
  private readonly terminal = inject(TerminalConfigService);

  protected readonly message = signal<CustomerDisplayMessage>({ type: 'idle', lang: 'es', shop: null });
  protected readonly lang = signal('es');
  protected readonly shop = signal<string | null>(null);

  protected ticket() {
    const m = this.message();
    return m.type === 'ticket' ? m : null;
  }

  protected paid() {
    const m = this.message();
    return m.type === 'paid' ? m : null;
  }

  constructor() {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(customerDisplayChannelName(this.terminal.terminalId()));
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data;
      if (!isCustomerDisplayMessage(data) || data.type === 'hello') return;
      if (data.lang !== this.lang()) {
        this.lang.set(data.lang);
        this.translate.use(data.lang);
      }
      this.shop.set(data.shop);
      this.message.set(data);
    };
    // Opened after the till: ask for what it shows now.
    channel.postMessage({ type: 'hello' } satisfies CustomerDisplayMessage);
    inject(DestroyRef).onDestroy(() => channel.close());
  }
}
