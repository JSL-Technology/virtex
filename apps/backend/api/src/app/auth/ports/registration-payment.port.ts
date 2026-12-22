import type { BillingPeriod } from '../../saas/enums/billing-period.enum';
import type {
  CheckoutSessionInfo,
  CheckoutSessionResult,
  CreateRegistrationCheckoutDto,
} from '../../payment/payment-gateway.port';

/**
 * The payment surface registration needs during account signup.
 *
 * ## Why this exists
 *
 * `AuthModule` imported `PaymentModule` via `forwardRef` so `RegistrationService` could inject
 * `PaymentService`. `PaymentModule` in turn imports `AuthModule` for JWT guards on its
 * controller, creating a bidirectional cycle that prevents either from being extracted.
 *
 * Extracting this narrow contract into a port breaks the cycle:
 * - `AuthModule` provides `RegistrationPaymentPort` and expects `PaymentModule` to bind it.
 * - `PaymentService` implements the port and is bound by `PaymentModule`.
 * - The forwardRef in `AuthModule` is replaced by a token import (no cycle).
 *
 * `PaymentModule` still imports `AuthModule` (for guards on its controller); that direction is
 * unchanged. The reverse is eliminated.
 */
export abstract class RegistrationPaymentPort {
  /** The configured processor's price id for a plan, or null when it cannot be bought that way. */
  abstract priceIdFor(
    plan: { slug: string; monthlyPriceId?: string | null; annualPriceId?: string | null },
    period: BillingPeriod,
  ): string | null;

  abstract createRegistrationCheckoutSession(
    dto: CreateRegistrationCheckoutDto,
  ): Promise<CheckoutSessionResult>;

  abstract getCheckoutSession(sessionId: string): Promise<CheckoutSessionInfo>;

  /**
   * Cancel and refund a subscription that bills nobody. Answers whether nothing is left to undo; while
   * something is, it can be asked again. Never throws, and never touches one that bills one of ours.
   */
  abstract voidOrphanedSubscription(subscriptionId: string, reason: string): Promise<boolean>;
}
