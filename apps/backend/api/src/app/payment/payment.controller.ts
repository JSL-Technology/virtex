import { Controller, Post, Get, Body, Headers, Req, UseGuards, Ip, HttpCode, HttpStatus } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { PaymentService } from './payment.service';
import type { HttpRequest as Request } from '../common/http/http.types';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { StepUp } from '../auth/decorators/step-up.decorator';
import { StepUpScope } from '../auth/enums/step-up-scope.enum';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { SaasService } from '../saas/saas.service';
import { AuditTrailService } from '../audit/audit.service';
import { ActionType } from '../audit/entities/audit-log.entity';
import { ConfigService } from '@nestjs/config';
import { AllowInactiveSubscription } from '../saas/decorators/allow-inactive-subscription.decorator';
import { Public } from '../security/decorators/public.decorator';
import { SkipCsrf } from '../auth/decorators/skip-csrf.decorator';
import { StartPlanChangeDto, ConfirmCheckoutDto } from './dto/payment.dto';
import { AuthenticatedUser } from '../security/principal';
import { BadRequestError } from '../i18n/localized.exception';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * Billing stays reachable when the subscription is not.
 *
 * The global `ProductAccessGuard` refuses work for a company whose subscription has lapsed.
 * Applying that to the pages where the customer would pay, read what they owe, or open the Stripe
 * portal would make a recoverable payment failure unrecoverable — the customer would be locked out
 * of the only door back in.
 */
@AllowInactiveSubscription()
@InModule('identidad')
@Controller('payment')
export class PaymentController {
  constructor(
    private readonly paymentService: PaymentService,
    private readonly saasService: SaasService,
    private readonly auditTrailService: AuditTrailService,
    private readonly configService: ConfigService
  ) {}

  /**
   * Change the caller's organization to a plan.
   *
   * One door, whatever the organization's billing state: a subscription in force has its price
   * changed on the provider's confirmation page, an organization with none is sent to buy one.
   * This used to be `POST /payment/checkout-session`, which always bought a NEW subscription — a
   * second one, billed beside the first, for every tenant that changed plan.
   *
   * The client names a PLAN, not a provider price, and does not choose where the browser lands
   * afterwards. Both used to come straight from the request body and into Stripe, which made this a
   * redirect the attacker controls but the victim's browser sees leaving `checkout.stripe.com` —
   * phishing with a genuine payment-processor origin (CWE-601) — and let a caller subscribe to any
   * price on the account, including internal or test prices.
   */
  @Post('plan-change')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_PAYMENT)
  @HasPermission(PERMISSIONS.BILLING_MANAGE)
  async startPlanChange(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: StartPlanChangeDto,
    @Ip() ip: string
  ) {
    const organizationId = user.organizationId;
    if (!organizationId) {
        throw new BadRequestError('payment.user_does_not_belong_organization');
    }

    const plan = (await this.saasService.getPlans()).find((p) => p.slug === dto.planSlug);
    if (!plan) {
      throw new BadRequestError('payment.plan_not_found');
    }
    const priceId = this.paymentService.priceIdFor(plan, dto.billingPeriod ?? 'monthly');
    if (!priceId) {
      throw new BadRequestError(
        dto.billingPeriod === 'annual'
          ? 'payment.plan_annual_billing_unavailable'
          : 'payment.plan_unavailable_for_purchase',
      );
    }

    const { successUrl, cancelUrl, planChangedUrl } = this.billingRedirectUrls();
    const audit = (details: Record<string, unknown>) =>
      this.auditTrailService.record(user.id, 'Organization', organizationId, ActionType.UPDATE, { action: 'start-plan-change', planSlug: plan.slug, ...details }, undefined, ip, organizationId);

    try {
      const started = await this.paymentService.startPlanChange({
        organizationId,
        actorUserId: user.id,
        userEmail: user.email,
        priceId,
        successUrl,
        cancelUrl,
        planChangedUrl,
      });
      await audit({ flow: started.flow });
      return { url: started.url };
    } catch (e) {
      await audit({ error: (e as Error).message });
      throw e;
    }
  }

  /**
   * Where Stripe sends the browser back to. Built from FRONTEND_URL so the destination is always
   * this application, never a value a caller supplied.
   */
  private billingRedirectUrls(): { successUrl: string; cancelUrl: string; planChangedUrl: string } {
    const frontendUrl = this.configService.getOrThrow<string>('FRONTEND_URL').replace(/\/$/, '');
    return {
      successUrl: `${frontendUrl}/settings/billing?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${frontendUrl}/settings/billing`,
      planChangedUrl: `${frontendUrl}/settings/billing?plan_change=confirmed`,
    };
  }

  /**
   * Commercial terms are not team-wide information.
   *
   * This, `invoices` and `checkout/confirm` carried authentication and nothing else, so the
   * plan, the subscription status, the card's last four digits and the whole invoice history
   * were readable by any member of the tenant — a Seller, a Member with two view permissions,
   * anyone. `PermissionsGuard` only applies where `@HasPermission` puts it.
   */
  @Get('overview')
  @HasPermission(PERMISSIONS.BILLING_VIEW)
  async getOverview(@CurrentUser() user: AuthenticatedUser) {
    if (!user.organizationId) {
      throw new BadRequestError('payment.user_does_not_belong_organization');
    }
    return this.paymentService.getBillingOverview(user.organizationId);
  }

  // step-up-exempt: reconciles a checkout Stripe already charged, for this tenant only (the
  // session's metadata must name it). It moves no money and grants nothing the payment did not.
  @Post('checkout/confirm')
  @HasPermission(PERMISSIONS.BILLING_MANAGE)
  async confirmCheckout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: ConfirmCheckoutDto
  ) {
    if (!user.organizationId) {
      throw new BadRequestError('payment.user_does_not_belong_organization');
    }
    return this.paymentService.confirmOrganizationCheckout(user.organizationId, body.sessionId);
  }

  // step-up-exempt: records the subscription exactly as the provider has it, for this tenant only.
  // It moves no money and grants nothing the provider did not.
  @Post('subscription/reconcile')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.BILLING_MANAGE)
  async reconcileSubscription(@CurrentUser() user: AuthenticatedUser) {
    if (!user.organizationId) {
      throw new BadRequestError('payment.user_does_not_belong_organization');
    }
    return this.paymentService.reconcileSubscription(user.organizationId);
  }

  @Get('invoices')
  @HasPermission(PERMISSIONS.BILLING_VIEW)
  async getInvoices(@CurrentUser() user: AuthenticatedUser) {
    if (!user.organizationId) {
      throw new BadRequestError('payment.user_does_not_belong_organization');
    }
    return this.paymentService.getInvoices(user.organizationId);
  }

  @Post('portal-session')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_PAYMENT)
  @HasPermission(PERMISSIONS.BILLING_MANAGE)
  async createPortalSession(
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string
  ) {
    if (!user.organizationId) {
      throw new BadRequestError('payment.user_does_not_belong_organization');
    }
    // Same reasoning as the checkout session: the return URL is ours to decide, not the caller's.
    const { cancelUrl: returnUrl } = this.billingRedirectUrls();
    try {
      const result = await this.paymentService.createBillingPortalSession(user.organizationId, returnUrl);
      await this.auditTrailService.record(user.id, 'Organization', user.organizationId, ActionType.UPDATE, { action: 'create-portal-session' }, undefined, ip, user.organizationId);
      return result;
    } catch (e) {
      await this.auditTrailService.record(user.id, 'Organization', user.organizationId, ActionType.UPDATE, { action: 'create-portal-session', error: (e as Error).message }, undefined, ip, user.organizationId);
      throw e;
    }
  }

  // -----------------------------------------------------------------------------------------
  // There is deliberately NO `GET /payment/config`.
  //
  // It returned `{ prices: { starter, pro, enterprise } }` — the raw Stripe Price identifiers —
  // plus every `Plan` entity unfiltered, to any authenticated member. That is the exact leak
  // `PlanResponseDto` was introduced to close on the public catalogue, reopened on an
  // authenticated route, and no screen in the application ever called it.
  //
  // The plan catalogue is `GET /saas/plans`, which serves an allow-listed DTO.
  // -----------------------------------------------------------------------------------------

  /**
   * Stripe webhook endpoint.
   *
   * `@Public()` is load-bearing. A global `JwtAuthGuard` is registered as an APP_GUARD, and this
   * route carried no exemption — so every delivery Stripe attempted was answered with 401. The
   * subscription lifecycle simply never reached the application: renewals, failed payments,
   * cancellations and plan changes were all invisible, and `handleSubscriptionUpdated` (which
   * sets the grace period) was unreachable code. Nothing about that failure was visible from
   * inside the product; it showed up only as subscriptions that never changed state.
   *
   * Authentication here is Stripe's signature over the raw body, verified in the adapter, which
   * is stronger than a session cookie would be: it proves the payload came from Stripe unmodified.
   */
  @Public()
  @SkipCsrf()
  @Post('webhook')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  async handleWebhook(@Headers('stripe-signature') signature: string, @Req() req: Request) {
    if (!signature) {
      throw new BadRequestError('payment.missing_stripe_signature_header');
    }

    // The signature is computed over the bytes Stripe sent. `rawBody` is populated because the
    // application is created with `rawBody: true`; falling back to the parsed body would mean
    // re-serialising it, which changes key order and whitespace and makes every signature fail.
    const rawBody = (req as unknown as { rawBody?: Buffer }).rawBody;
    if (!Buffer.isBuffer(rawBody)) {
      throw new BadRequestError('payment.raw_request_body_unavailable_webhook_signature_cannot');
    }

    return this.paymentService.handleWebhook(signature, rawBody);
  }
}
