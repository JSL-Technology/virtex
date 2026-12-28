import {
  Controller,
  Post,
  Get,
  Body,
  Query,
  Req,
  Res,
  UseGuards,
  Header,
  HttpCode,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { HttpResponse as Response, HttpRequest as Request } from '../common/http/http.types';
import { Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';
import { AuthService } from './auth.service';
import { AuthFacade } from './auth.facade';
import { CookieService, STEP_UP_COOKIE_NAMES } from './services/cookie.service';
import { OauthStateService } from './services/oauth-state.service';
import { OidcProviderService, type OidcClientConfig } from './services/oidc-provider.service';
import { EnterpriseSsoService } from './services/enterprise-sso.service';
import { StepUpGuard } from './guards/step-up.guard';
import { StepUp } from './decorators/step-up.decorator';
import { StepUpScope } from './enums/step-up-scope.enum';
import { AllowWithoutMfaEnrolment } from './decorators/allow-without-mfa-enrolment.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { StepUpDto } from './dto/step-up.dto';
import { UserResponseDto } from './dto/user-response.dto';
import { ImpersonateDto } from './dto/auth-payloads.dto';
import { FrontendUrlService } from '../mail/frontend-url.service';
import { PERMISSIONS } from '../shared/permissions';
import { AllowInactiveSubscription } from '../saas/decorators/allow-inactive-subscription.decorator';
import { AllowUnavailableCompany } from '../shared/tenancy/allow-unavailable-company.decorator';
import { BadRequestError, UnauthorizedError } from '../i18n/localized.exception';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { InModule } from '../shared/product-scope/product-scope';
import { pkceChallenge } from '../common/security/tokens';

/**
 * Step-up re-authentication and impersonation.
 *
 * Step-up is the single entry point for re-authenticating one sensitive action across the product:
 * the server decides which factor to demand (TOTP when 2FA is on, the password otherwise, the IdP
 * for a federated account) and delivers the proof as an httpOnly cookie that never enters
 * JavaScript. Impersonation carries the strongest protections available (permission + fresh,
 * single-use step-up). Split out of `AuthController`; every route keeps its exact guards and
 * scopes. `@AllowInactiveSubscription` because these are security controls, not paid features.
 */
@ApiTags('Auth')
@AllowInactiveSubscription()
@AllowUnavailableCompany(
  "Identity is the person's, not the company's: signing in and out, the session that says why a company is " +
    'unavailable, and one\'s own factors and devices must work whatever state the company is in.',
)
@InModule('identidad')
@Controller('auth')
@AuthenticatedOnly(
  'Step-up re-verifies the identity the session already carries, so it cannot itself require a\n' +
  'permission: it is the mechanism a later permission check depends on. Impersonation is the one\n' +
  'route here that grants power over someone else, and it declares USERS_IMPERSONATE.',
)
export class AuthStepUpController {
  private readonly logger = new Logger(AuthStepUpController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly authFacade: AuthFacade,
    private readonly cookieService: CookieService,
    private readonly oauthStateService: OauthStateService,
    private readonly oidcProviderService: OidcProviderService,
    private readonly enterpriseSsoService: EnterpriseSsoService,
    private readonly links: FrontendUrlService,
  ) {}

  /**
   * Re-authenticate for one sensitive action and receive the proof as an httpOnly cookie.
   *
   * This is the single entry point for step-up across the product. The server decides which factor
   * to demand — see `AuthService.createStepUpToken`.
   */
  @Post('step-up')
  @HttpCode(HttpStatus.OK)
  // Flood control only. The brute-force control is the per-user FAILURE budget in
  // `AuthService.createStepUpToken` (5 wrong answers in 5 minutes, cleared by a right one). This
  // limit used to be 5 per 15 minutes and counted SUCCESSFUL step-ups too, so an administrator
  // doing ordinary work — a bank account, a payment, an employee, a salary — was told their
  // account was "temporarily locked" without ever typing a wrong password (QA A-02).
  @Throttle({ default: { limit: 30, ttl: 900000 } })
  @ApiOperation({ summary: 'Re-authenticate to authorise a sensitive action' })
  @AllowWithoutMfaEnrolment(
    'Enrolling a second factor is gated by @StepUp(ENABLE_2FA), and the token for it is minted\n' +
    'here. A held session that could not reach this route could never satisfy the challenge that\n' +
    'lets it stop being held.',
  )
  async stepUp(
      @CurrentUser() user: AuthenticatedUser,
      @Body() dto: StepUpDto,
      @Req() req: Request,
      @Res({ passthrough: true }) res: Response,
  ) {
      const cookies = req.cookies as Record<string, string | undefined> | undefined;
      const { stepUpToken, maxAgeMs } = await this.authService.createStepUpToken(
          user.id,
          { password: dto.password, otpCode: dto.otpCode },
          dto.scope,
          // The proof already held, so its still-valid reusable grants carry into the new one.
          STEP_UP_COOKIE_NAMES.map((name) => cookies?.[name]).find(Boolean),
      );

      // The token is delivered as an httpOnly cookie and never enters the response body, so a
      // successful XSS cannot lift a credential that authorises 2FA changes, impersonation,
      // account deletion or session revocation. The client simply calls the sensitive endpoint
      // afterwards; the browser attaches the cookie.
      this.cookieService.setStepUpCookie(res, stepUpToken, maxAgeMs);
      return { success: true, expiresInMs: maxAgeMs };
  }

  /**
   * Begin re-authentication against the account's identity provider.
   *
   * The step-up equivalent of signing in again, for accounts that have no local password and no
   * TOTP secret because their identity lives at an IdP. `prompt=login` and `max_age=0` tell the
   * provider to challenge the user afresh. The requested scope travels inside the sealed, httpOnly
   * transaction cookie, not in the query string, so the caller cannot widen it between start and
   * callback.
   */
  @Get('step-up/sso')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Re-authenticate with the identity provider to authorise a sensitive action' })
  @AllowWithoutMfaEnrolment(
    'The federated-account equivalent of @Post("step-up"): a held session with no local password ' +
    'or TOTP secret can only reach the enrolment challenge through its IdP, and this begins that ' +
    'round trip.',
  )
  async stepUpSsoStart(
    @CurrentUser() user: AuthenticatedUser,
    @Query('scope') scope: string,
    @Query('returnTo') returnTo: string | undefined,
    @Res() res: Response,
  ) {
    if (!Object.values(StepUpScope).includes(scope as StepUpScope)) {
      throw new BadRequestError('auth.invalid_verification_scope');
    }

    const federated = await this.resolveFederatedProvider(user);
    if (!federated) {
      throw new BadRequestError('auth.account_not_linked_identity_provider');
    }

    // Where to put the user back afterwards. It is sealed into the transaction cookie rather
    // than echoed through the IdP, so the caller cannot swap it for somebody else's origin
    // between start and callback (CWE-601).
    const tx = this.oauthStateService.createTransaction(
      `stepup:${federated.flow}:${scope}`,
      user.organizationId,
      returnTo,
    );
    const codeChallenge = pkceChallenge(tx.codeVerifier);
    const authorizationUrl = await this.oidcProviderService.buildAuthorizationUrl(
      {
        ...federated.config,
        extraAuthParams: {
          ...(federated.config.extraAuthParams ?? {}),
          // Force a fresh authentication at the provider. Both are sent: `prompt=login` is the
          // OIDC-standard instruction, `max_age=0` is what providers that ignore prompt honour.
          prompt: 'login',
          max_age: '0',
          login_hint: user.email,
        },
      },
      { state: tx.state, nonce: tx.nonce, codeChallenge },
    );
    this.oauthStateService.setTransactionCookie(res, tx);
    return res.redirect(authorizationUrl);
  }

  /**
   * Finish IdP re-authentication and deliver the step-up proof as an httpOnly cookie.
   *
   * The identity the provider returns must be the identity already signed in here. Without that
   * check, a user could authenticate as somebody else at the IdP and receive a step-up token for
   * their own session.
   */
  @Get('step-up/sso/callback')
  @AllowWithoutMfaEnrolment(
    'Completes the round trip @Get("step-up/sso") begins; a held session that could reach the ' +
    'start of the IdP challenge but not its callback could never actually finish it.',
  )
  async stepUpSsoCallback(
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    try {
      const query = (req.query ?? {}) as Record<string, string>;
      if (query.error) {
        // The provider's own text is NOT forwarded: it is written by a third party, in a language
        // nobody chose, and it lands in a browser. It goes to the log; the reader gets a sentence
        // of ours, with the provider's machine code as the one piece worth showing.
        this.logger.warn(`Verificación: el proveedor rechazó la autenticación (${query.error}): ${query.error_description ?? '—'}`);
        throw new UnauthorizedError('auth.verification_provider_refused', { reason: String(query.error) });
      }

      const tx = this.oauthStateService.readTransaction(req);
      const [marker, provider, scope] = tx.flow.split(':');
      if (marker !== 'stepup' || !provider || !scope) {
        throw new BadRequestError('auth.invalid_verification_flow');
      }
      this.oauthStateService.verifyState(tx.state, query.state);
      if (!query.code) {
        throw new BadRequestError('auth.authorization_code_missing');
      }

      const federated = await this.resolveFederatedProvider(user);
      if (!federated || federated.flow !== provider) {
        throw new UnauthorizedError('auth.identity_provider_does_not_match');
      }

      const { claims } = await this.oidcProviderService.exchangeAndValidate(federated.config, {
        code: query.code,
        codeVerifier: tx.codeVerifier,
        expectedNonce: tx.nonce,
      });

      // The provider must have re-authenticated the SAME person:
      //  - an account bound to a subject at this provider must present that subject. The subject
      //    IS the identity there; an email match alone used to be enough, and the same address
      //    can belong to a different account at the provider;
      //  - an account with no bound subject (an enterprise IdP, found by domain) must present an
      //    address the provider VERIFIED — by the same rules as sign-in, so a Microsoft account
      //    whose tenant merely set an `email` attribute cannot stand in — and it must be theirs.
      // Email is compared case-insensitively because providers differ on the casing they return.
      const asserted = this.oidcProviderService.mapClaimsToSocialUser(
        federated.flow.startsWith('sso-') ? 'sso' : federated.flow,
        claims,
      );
      const fullUser = await this.authService.findUserForStepUp(user.id);
      const boundSubject =
        fullUser?.authProvider === federated.flow ? fullUser.authProviderId ?? null : null;
      const sameAddress = asserted.email === user.email.toLowerCase();
      const sameSubject = boundSubject !== null && boundSubject === asserted.providerId;
      const sameIdentity =
        boundSubject !== null ? sameSubject : Boolean(asserted.emailVerified) && sameAddress;
      if (!sameIdentity) {
        this.logger.warn(
          {
            event: 'step_up_sso_subject_mismatch',
            userId: user.id,
            emailVerified: asserted.emailVerified,
            sameAddress,
            sameSubject,
          },
          '[SECURITY] IdP re-authentication returned a different identity than the signed-in user',
        );
        throw new UnauthorizedError('auth.verified_identity_does_not_match_your');
      }

      this.oauthStateService.clearTransactionCookie(res);

      const { stepUpToken, maxAgeMs } = this.authService.issueStepUpTokenAfterFederatedReauth(
        user.id,
        scope as StepUpScope,
        STEP_UP_COOKIE_NAMES.map((name) => (req.cookies as Record<string, string | undefined> | undefined)?.[name]).find(Boolean),
      );
      this.cookieService.setStepUpCookie(res, stepUpToken, maxAgeMs);
      return res.redirect(this.links.stepUpComplete(scope, tx.returnTo));
    } catch (err) {
      this.oauthStateService.clearTransactionCookie(res);
      this.logger.warn(
        { event: 'step_up_sso_failed', reason: (err as Error).message },
        '[SECURITY] IdP re-authentication for step-up failed',
      );
      // `tx` may not have been read yet, so the return path is recovered defensively.
      let failedReturnTo: string | undefined;
      try {
        failedReturnTo = this.oauthStateService.readTransaction(req).returnTo;
      } catch {
        failedReturnTo = undefined;
      }
      return res.redirect(this.links.stepUpFailed(failedReturnTo));
    }
  }

  /**
   * The OIDC client configuration to re-authenticate this user against.
   *
   * The organization's enterprise IdP takes precedence over a social provider: an account that
   * belongs to a tenant with SSO configured must re-authenticate there, not against whichever
   * consumer provider it happened to sign up with.
   */
  private async resolveFederatedProvider(
    user: AuthenticatedUser,
  ): Promise<{ flow: string; config: OidcClientConfig } | null> {
    const discovered = await this.enterpriseSsoService.discoverByEmail(user.email);
    if (discovered) {
      const idp = await this.enterpriseSsoService.getEnabledIdpOrThrow(
        discovered.idpId,
        discovered.organizationId,
      );
      return {
        flow: `sso-${discovered.idpId}`,
        // The step-up flow has its own callback, so the config's sign-in redirect URI is
        // replaced. It must match on both the authorization request and the token exchange.
        config: {
          ...this.enterpriseSsoService.buildConfig(idp),
          redirectUri: this.oidcProviderService.stepUpRedirectUri(),
        },
      };
    }

    const fullUser = await this.authService.findUserForStepUp(user.id);
    const provider = fullUser?.authProvider;
    if (provider && this.oidcProviderService.isProviderConfigured(provider)) {
      return {
        flow: provider,
        config: {
          ...this.oidcProviderService.getProviderConfig(provider),
          redirectUri: this.oidcProviderService.stepUpRedirectUri(),
        },
      };
    }
    return null;
  }

  /**
   * Which factor the client must collect before calling `POST /auth/step-up`.
   */
  @Get('step-up/challenge')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Ask which factor step-up will require for this account' })
  @AllowWithoutMfaEnrolment(
    'Read-only and required to drive the enrolment UI: a held session has to know which factor ' +
    '@Post("step-up") will demand before it can call it.',
  )
  async stepUpChallenge(@CurrentUser() user: AuthenticatedUser) {
      return this.authService.describeStepUpChallenge(user.id);
  }

  /**
   * Whether a usable step-up proof for this scope is already held.
   *
   * Reading a token is not spending it: single-use scopes are burned by `StepUpGuard` on the
   * guarded route, never here.
   */
  @Get('step-up/status')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Is a step-up proof for this scope already held?' })
  @AllowWithoutMfaEnrolment(
    'Read-only, and the enrolment UI polls it to learn whether the proof it just collected via ' +
    '@Post("step-up") is already usable.',
  )
  stepUpStatus(
      @CurrentUser() user: AuthenticatedUser,
      @Query('scope') scope: string,
      @Req() req: Request,
  ) {
      if (!Object.values(StepUpScope).includes(scope as StepUpScope)) {
          throw new BadRequestError('auth.invalid_verification_scope');
      }
      const cookies = req.cookies as Record<string, string | undefined> | undefined;
      const token = STEP_UP_COOKIE_NAMES.map((name) => cookies?.[name]).find(Boolean);
      return this.authService.verifyStepUpToken(token, user.id, scope as StepUpScope);
  }

  // Impersonation grants complete access to another person's data and attributes the resulting
  // actions to them, so it carries the strongest protections available:
  //   - PermissionsGuard        the operator must hold users:impersonate
  //   - StepUpGuard             a fresh, single-use proof of the operator's own identity
  // ImpersonationService additionally refuses any target whose permissions the operator does
  // not already hold, so the feature cannot be used to gain privileges.
  @Post('impersonate')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.IMPERSONATE)
  @HasPermission(PERMISSIONS.USERS_IMPERSONATE)
  async impersonate(
    @CurrentUser() adminUser: AuthenticatedUser,
    @Body() dto: ImpersonateDto,
    @Res({ passthrough: true }) res: Response
  ) {
    const { user, accessToken, refreshToken } =
      await this.authFacade.impersonate(adminUser, dto.userId);

    this.cookieService.setAuthCookies(res, accessToken, refreshToken, { userId: user?.id });

    // H-06 FIX: Never expose access_token in the response body, and sanitize the user via DTO.
    // All token delivery is cookie-only to prevent XSS token exfiltration (OWASP ASVS 3.4.3; CWE-200).
    return { user: plainToInstance(UserResponseDto, user, { excludeExtraneousValues: true }) };
  }

  @Post('stop-impersonation')
  async stopImpersonation(
    @CurrentUser() impersonatingUser: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response
  ) {
    const { user, accessToken, refreshToken } =
      await this.authFacade.stopImpersonation(impersonatingUser);

    this.cookieService.setAuthCookies(res, accessToken, refreshToken, { userId: user?.id });

    // H-06 FIX: Never expose access_token in the response body (OWASP ASVS 3.4.3; CWE-200).
    return { user: plainToInstance(UserResponseDto, user, { excludeExtraneousValues: true }) };
  }
}
