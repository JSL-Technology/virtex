/**
 * What the customer's screen shows, and how the till tells it (doc 15, V6).
 *
 * The display is a page of the till's own origin (`/display`) on a second screen, opened by the
 * desktop shell or by the till's settings. The till publishes the ticket to it over a
 * `BroadcastChannel` — same browser, same origin, nothing over the network — so the display asks
 * the server nothing and holds no session: it shows only what the cashier's screen already shows.
 *
 * Amounts arrive formatted by the till, in the company's currency and the till's locale: the
 * display formats nothing and cannot disagree with the ticket.
 */
export interface CustomerDisplayLine {
  name: string;
  /** «1,235 kg × RD$120.00» or «2 × RD$50.00». */
  detail: string;
  amount: string;
}

export type CustomerDisplayMessage =
  | { type: 'idle'; lang: string; shop: string | null }
  | {
      type: 'ticket';
      lang: string;
      shop: string | null;
      lines: CustomerDisplayLine[];
      discount: string | null;
      tax: string;
      total: string;
    }
  | { type: 'paid'; lang: string; shop: string | null; total: string; paid: string; change: string | null }
  /** The display, opened, asks the till for what it shows now. */
  | { type: 'hello' };

export function customerDisplayChannelName(terminalId: string): string {
  return `virtex.pos.customer-display.${terminalId}`;
}

/** Whether a received message is one of ours: a channel carries only what the same origin posts, but a page may be older. */
export function isCustomerDisplayMessage(value: unknown): value is CustomerDisplayMessage {
  if (!value || typeof value !== 'object') return false;
  const type = (value as { type?: unknown }).type;
  return type === 'idle' || type === 'ticket' || type === 'paid' || type === 'hello';
}
