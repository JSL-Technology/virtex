import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { BILLING_PERIODS, BillingPeriod } from '@virtex/shared/types';
import { IsCheckoutSessionId } from '../../common/validators/is-checkout-session-id.validator';
import { IsSlug } from '../../common/validators/formats';

/**
 * Change an existing organization's plan.
 *
 * The client names a plan; it does not name a provider price and it does not choose the redirect
 * targets. Both used to be free-form strings on the request body that went straight to Stripe,
 * which turned this endpoint into an attacker-controlled redirect issued from a real payment
 * processor's origin, and let any caller subscribe to any price on the account. The server
 * resolves the price from the plan and builds the URLs from FRONTEND_URL.
 */
export class StartPlanChangeDto {
  @ApiProperty({ example: 'pro', description: 'Slug of the plan to subscribe to' })
  @IsString({ message: 'validation.payment.selected_plan_not_valid' })
  @IsNotEmpty({ message: 'validation.payment.you_must_select_plan' })
  @MaxLength(64, { message: 'validation.constraints.max_length|{"max":64}' })
  // Slugs are internal identifiers: lowercase, digits and hyphens. Constraining the shape keeps
  // anything that is not a plan slug from reaching the lookup at all.
  @IsSlug({ message: 'validation.payment.selected_plan_not_valid' })
  planSlug!: string;

  /** Monthly or annual. Defaults to monthly. */
  @ApiProperty({ enum: BILLING_PERIODS, required: false, default: 'monthly' })
  @IsOptional()
  @IsIn(BILLING_PERIODS, { message: 'validation.payment.billing_period_not_valid' })
  billingPeriod?: BillingPeriod;
}

/** Reconcile an organization's subscription after the browser returns from Checkout. */
export class ConfirmCheckoutDto {
  @ApiProperty({ example: 'cs_test_a1B2c3', description: 'The checkout session the payment provider sent the browser back with' })
  @IsString({ message: 'validation.payment.payment_session_not_valid' })
  @IsNotEmpty({ message: 'validation.payment.payment_session_not_valid' })
  @IsCheckoutSessionId('validation.payment.payment_session_not_valid')
  sessionId!: string;
}
