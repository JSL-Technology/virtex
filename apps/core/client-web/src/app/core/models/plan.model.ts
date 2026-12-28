import type { BillingPeriod, QuotaPeriodValue } from '@virtex/shared/types';

export interface PlanLimit {
  // No `id`: the catalogue endpoint (`PlanLimitResponseDto`) exposes only resource/limit/period,
  // so a limit has no identity of its own on the wire. Tracking a `@for` by it yielded empty keys
  // for every row (NG0955); the stable identity within a plan is resource + period.
  resource: string;
  limit: number;
  period: QuotaPeriodValue;
}

export interface Plan {
  id: string;
  slug: string;
  name: string;
  description: string;
  /**
   * Amount in the smallest unit of `currency` — and the amount that will actually be charged.
   * It used to be typed and treated as "USD cents" regardless of the market.
   */
  monthlyPrice: number;
  /** ISO 4217 the plan is quoted and billed in for the requested country. */
  currency: string;
  /** How many of the units the amounts are written in make one of `currency`: 1 in Chile, 100 for the dollar. */
  minorUnits: number;
  /**
   * The yearly amount in the same currency and units, or null when the plan has no annual price.
   *
   * Published by the server rather than derived here: an annual figure the checkout cannot charge
   * is the same defect as a local currency that is billed in dollars.
   */
  annualPrice: number | null;
  /** True only when both a Stripe annual Price and an amount for this currency exist. */
  annualBillingAvailable: boolean;
  trialPeriodDays: number | null;
  limits: PlanLimit[];
  features?: { featureKey: string; isEnabled: boolean }[];
}

/** Render an amount the way its own market writes it. */
export function formatPlanPrice(
  plan: Pick<Plan, 'monthlyPrice' | 'annualPrice' | 'currency' | 'minorUnits'>,
  locale: string,
  period: BillingPeriod = 'monthly',
): string {
  const amount = ((period === 'annual' ? plan.annualPrice : plan.monthlyPrice) ?? 0) / plan.minorUnits;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: plan.currency,
      // A round price without its cents; any other, with all of them: $29 and $29.50, never $29.5.
      ...(Number.isInteger(amount) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}),
    }).format(amount);
  } catch {
    // An unknown currency code must not blank the price card.
    return `${plan.currency} ${amount}`;
  }
}

/**
 * How much a year of the annual price saves against twelve monthly ones, as a whole percentage.
 * Returns null when the plan has no annual price, or when annual is not actually cheaper.
 */
export function annualSavingPercent(
  plan: Pick<Plan, 'monthlyPrice' | 'annualPrice'>,
): number | null {
  if (!plan.annualPrice || !plan.monthlyPrice) return null;
  const twelveMonths = plan.monthlyPrice * 12;
  if (plan.annualPrice >= twelveMonths) return null;
  return Math.round(((twelveMonths - plan.annualPrice) / twelveMonths) * 100);
}
