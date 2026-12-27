/**
 * How a market's companies are paid, and who owns the list of payment forms.
 */

import type { PaymentMethodCatalogue, PaymentSettlementKind } from '@virtex/shared/types';

/** A payment method a company starts with. */
export interface PaymentMethodSeed {
  /** The code documents record. Unique per company; the authority's own where it has one. */
  code: string;
  /** Catalogue key of its name, resolved into the books language when seeded. */
  nameKey: string;
  kind: PaymentSettlementKind;
  /**
   * The code the authority's documents carry for it, or null where the market has no such
   * catalogue or the method has no code in it.
   */
  fiscalCode: string | null;
}

/** The payment providers a market can say something to. */
export type SubscriptionPaymentProvider = 'stripe';

export interface MarketPayments {
  catalogue: PaymentMethodCatalogue;
  /** Whose catalogue the codes are, where the authority publishes one. */
  authority: string | null;
  defaults: readonly PaymentMethodSeed[];
  /**
   * How a company in this market pays for ITS OWN subscription to the product: per provider, the
   * method identifiers its subscription checkout offers.
   *
   * Empty where the provider's default for the currency and the country is right. A market lists
   * methods only where the one its companies pay with must be asked for by name — a bank slip, a
   * cash voucher, a bank debit — or the checkout is a card-only funnel in a market that does not
   * pay by card. This used to be a table of country codes inside the payment adapter.
   */
  subscriptionCheckout: Readonly<Partial<Record<SubscriptionPaymentProvider, readonly string[]>>>;
}
