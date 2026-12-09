import { Controller, Post, Body, HttpCode, HttpStatus, Res, UseGuards } from '@nestjs/common';
import type { HttpResponse as Response } from '../common/http/http.types';
import { Throttle } from '@nestjs/throttler';
import { HumanVerificationGuard } from './captcha/human-verification';
import { ApiTags } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';
import { AuthFacade } from './auth.facade';
import { PasswordRecoveryService } from './services/password-recovery.service';
import { CookieService } from './services/cookie.service';
import { Public } from '../security/decorators/public.decorator';
import { AuthConfig } from './auth.config';
import { SetPasswordFromInvitationDto } from './dto/set-password-from-invitation.dto';
import { InvitationDetailsDto } from './dto/security-audit.dto';
import { UserResponseDto } from './dto/user-response.dto';
import { AllowInactiveSubscription } from '../saas/decorators/allow-inactive-subscription.decorator';
import { AllowUnavailableCompany } from '../shared/tenancy/allow-unavailable-company.decorator';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * Taking up an invitation: reading what it is for and choosing the password it asks for.
 *
 * Signup and checkout used to be here too; they are onboarding's and moved with it
 * (`control-plane/onboarding/signup.controller.ts`, ARQ-07), on the same paths.
 */
@ApiTags('Auth')
@AllowInactiveSubscription()
@AllowUnavailableCompany(
  "Identity is the person's, not the company's: signing in and out, the session that says why a company is " +
    'unavailable, and one\'s own factors and devices must work whatever state the company is in.',
)
@InModule('identidad')
@Controller('auth')
export class AuthInvitationController {
  constructor(
    private readonly authFacade: AuthFacade,
    private readonly passwordRecoveryService: PasswordRecoveryService,
    private readonly cookieService: CookieService,
  ) {}

  @Public()
  @Post('set-password-from-invitation')
  @HttpCode(HttpStatus.OK)
  // No CsrfGuard — the invitationToken is proof-of-possession (SHA-256, 32 bytes).
  // New users have never logged in and therefore have no XSRF-TOKEN cookie.
  //
  // The bot check IS applied, and was not: the page obtained a reCAPTCHA token and sent the
  // request without it, so an endpoint that is public, unauthenticated and issues auth cookies had
  // no rate-limiting protection beyond the invitation token itself. `GoogleRecaptchaGuard` honours
  // `RECAPTCHA_DISABLED`, so local checkouts are unaffected.
  @UseGuards(HumanVerificationGuard)
  @Throttle({ default: { limit: AuthConfig.THROTTLE_LIMIT, ttl: AuthConfig.THROTTLE_TTL } })
  async setPasswordFromInvitation(
    @Body() setPasswordDto: SetPasswordFromInvitationDto,
    @Res({ passthrough: true }) res: Response
  ) {
    const { user, accessToken, refreshToken } =
      await this.authFacade.setPasswordFromInvitation(setPasswordDto);

    this.cookieService.setAuthCookies(res, accessToken, refreshToken, { userId: user.id });

    return {
      user: plainToInstance(UserResponseDto, user, { excludeExtraneousValues: true }),
      // accessToken OMITTED — available exclusively via the __Host-access_token cookie (CWE-200)
    };
  }

  // H4/H-02 FIX: Token moved from URL path (:token) to POST body — path/query params are
  // logged by reverse proxies, CDNs, and browsers, exposing the secret (CWE-598; OWASP ASVS 2.1.7).
  @Public()
  @Post('invitation/details')
  @HttpCode(HttpStatus.OK)
  async getInvitationDetails(@Body() dto: InvitationDetailsDto) {
    return this.passwordRecoveryService.getInvitationDetails(dto.token);
  }

  // `POST /auth/create-checkout-session` lived here: a second implementation of
  // `POST /payment/checkout-session`, without the MANAGE_PAYMENT step-up the canonical one
  // requires, and with no caller. Two routes to the same payment, one of them weaker, is the
  // weaker one's level of protection for both. It was removed rather than hardened.
}
