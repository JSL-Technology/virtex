import type { BillingPeriod } from '../../../saas/enums/billing-period.enum';
import type {
  CheckoutSessionInfo,
  CheckoutSessionResult,
  CreateRegistrationCheckoutDto,
} from '../../../payment/payment-gateway.port';

/**
 * The payment surface registration needs during account signup.
 *
 * ## Why this exists
 *
 * Signup needs four things from the payment processor and nothing else. Onboarding declares them
 * here and `PaymentModule` binds them to `PaymentService`, so onboarding does not depend on the
 * processor's service, its adapters or its webhook handling.
 *
 * It was introduced when signup lived in `AuthModule`, to break an Auth ↔ Payment cycle (Payment
 * imports Auth for its guards). Signup now lives in `control-plane/onboarding` (ARQ-07), which
 * imports both; Auth no longer imports Payment at all, and Payment's `forwardRef` to Auth is gone.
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

  abstract voidOrphanedSubscription(subscriptionId: string, reason: string): Promise<void>;
}
