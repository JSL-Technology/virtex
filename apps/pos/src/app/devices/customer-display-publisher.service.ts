import { DestroyRef, Injectable, effect, inject, untracked } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { FormatService } from '@virtex/shared/ui-i18n';
import { TillStore } from '../state/till.store';
import { DeviceSettingsService } from './device-settings.service';
import {
  customerDisplayChannelName,
  isCustomerDisplayMessage,
  type CustomerDisplayMessage,
} from './customer-display';

/**
 * Keeps the customer's screen in step with the till (doc 15, V6): the ticket as it is rung, the
 * payment and the change once it is charged, a welcome between customers. Publishes only while
 * the till's settings say it has a customer display.
 */
@Injectable({ providedIn: 'root' })
export class CustomerDisplayPublisher {
  private readonly till = inject(TillStore);
  private readonly settings = inject(DeviceSettingsService);
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);
  private channel: BroadcastChannel | null = null;
  private channelName: string | null = null;
  private current: CustomerDisplayMessage | null = null;

  constructor() {
    const stop = effect(() => {
      const enabled = this.settings.settings().customerDisplay;
      const terminal = this.till.terminalId();
      const message = this.compose();
      untracked(() => this.publish(enabled, terminal, message));
    });
    inject(DestroyRef).onDestroy(() => {
      stop.destroy();
      this.channel?.close();
    });
  }

  /** Starts publishing; called once by the terminal page. */
  start(): void {
    // The effect in the constructor does the work; injecting the service is what starts it.
  }

  private compose(): CustomerDisplayMessage {
    const lang = this.translate.getCurrentLang() || 'es';
    const org = this.till.context()?.organization;
    const shop = org?.commercialName || org?.legalName || null;
    const currency = this.till.currency();
    const money = (value: number) => this.format.money(value, currency);
    const sale = this.till.lastSale();
    if (sale) {
      const paid = (sale.payments ?? []).reduce((total, payment) => total + Number(payment.amount), 0);
      return {
        type: 'paid',
        lang,
        shop,
        total: money(Number(sale.total)),
        paid: money(paid),
        change: Number(sale.changeDue) > 0 ? money(Number(sale.changeDue)) : null,
      };
    }
    const lines = this.till.pricedLines();
    if (!lines.length) return { type: 'idle', lang, shop };
    const totals = this.till.totals();
    return {
      type: 'ticket',
      lang,
      shop,
      // As the paper prints them: quantity × price and the amount before discounts, the discounts below.
      lines: lines.map(({ line, gross }) => ({
        name: line.name,
        detail: `${this.format.number(line.quantity, '1.0-3')}${line.weighed && line.unit ? ' ' + line.unit : ''} × ${money(line.price)}`,
        amount: money(gross),
      })),
      discount: totals.discount > 0 ? money(-totals.discount) : null,
      tax: money(totals.tax),
      total: money(totals.total),
    };
  }

  private publish(enabled: boolean, terminal: string, message: CustomerDisplayMessage): void {
    if (typeof BroadcastChannel === 'undefined') return;
    if (!enabled) {
      this.channel?.close();
      this.channel = null;
      this.channelName = null;
      return;
    }
    const name = customerDisplayChannelName(terminal);
    if (this.channelName !== name) {
      this.channel?.close();
      this.channel = new BroadcastChannel(name);
      this.channelName = name;
      this.channel.onmessage = (event: MessageEvent) => {
        if (isCustomerDisplayMessage(event.data) && event.data.type === 'hello' && this.current) {
          this.channel?.postMessage(this.current);
        }
      };
    }
    this.current = message;
    this.channel?.postMessage(message);
  }
}
