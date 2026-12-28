import {
  Controller,
  Get,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Req,
  Res,
  Param,
  Query,
  Ip,
  Headers,
  UseGuards,
  Logger,
} from '@nestjs/common';
import type { HttpResponse as Response, HttpRequest as Request } from '../common/http/http.types';
import { ThrottlerGuard, Throttle } from '@nestjs/throttler';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { AuthFacade } from './auth.facade';
import { User } from '../users/entities/user.entity/user.entity';
import { AuthService } from './auth.service';
import { SocialUser } from './interfaces/social-user.interface';
import { CookieService } from './services/cookie.service';
import { OauthStateService } from './services/oauth-state.service';
import { OidcProviderService } from './services/oidc-provider.service';
import { EnterpriseSsoService } from './services/enterprise-sso.service';
import { Public } from '../security/decorators/public.decorator';
import { SsoDiscoverDto } from './dto/sso-discover.dto';
import { FrontendUrlService } from '../mail/frontend-url.service';
import { AllowInactiveSubscription } from '../saas/decorators/allow-inactive-subscription.decorator';
import { AllowUnavailableCompany } from '../shared/tenancy/allow-unavailable-company.decorator';
import { BadRequestError, UnauthorizedError } from '../i18n/localized.exception';
import { InModule } from '../shared/product-scope/product-scope';
import { signInRefusalOf } from './services/sign-in-refusal';
import { pkceChallenge } from '../common/security/tokens';

/**
 * Federated sign-in: consumer social login (Google / Microsoft) and per-tenant enterprise SSO.
 *
 * Both are OIDC with a signed/encrypted transaction cookie (state + nonce + PKCE) rather than
 * Passport sessions — the app runs on Fastify with no server session. They live together because
 * they share the same handshake and the same safe error-code mapper. Split out of `AuthController`;
 * every route keeps its exact guards and throttles. `@AllowInactiveSubscription` because signing in
 * is never gated on billing.
 */
@ApiTags('Auth')
@AllowInactiveSubscription()
@AllowUnavailableCompany(
  "Identity is the person's, not the company's: signing in and out, the session that says why a company is " +
    'unavailable, and one\'s own factors and devices must work whatever state the company is in.',
)
@InModule('identidad')
@Controller('auth')
export class AuthSocialController {
  private readonly logger = new Logger(AuthSocialController.name);

  constructor(
    private readonly authFacade: AuthFacade,
    private readonly cookieService: CookieService,
    private readonly oauthStateService: OauthStateService,
    private readonly oidcProviderService: OidcProviderService,
    private readonly enterpriseSsoService: EnterpriseSsoService,
    private readonly links: FrontendUrlService,
    private readonly authService: AuthService,
  ) {}

  /**
   * The provider vouched for the person; their own second factor is still owed. Open the same
   * pending-2FA session a password sign-in opens, and send them to the code step.
   */
  private async redirectToSecondFactor(
    user: User,
    res: Response,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const pendingId = await this.authService.create2faPendingSession(user, ipAddress, userAgent);
    this.cookieService.set2faPendingCookie(res, pendingId);
    this.cookieService.setCsrfCookie(res);
    return res.redirect(this.links.loginSecondFactor());
  }

  // ------------------------------------------------------------------
  // Social login (Google / Microsoft) — OIDC, stateless handshake.
  //
  // The flow is implemented directly with openid-client + a signed/encrypted
  // transaction cookie (state + nonce + PKCE), NOT Passport. The app runs on Fastify
  // with no server session, so Passport's session-backed `state` cannot work here.
  // Each provider verifies the email once; the existing IAM then issues its own tokens.
  // ------------------------------------------------------------------

  @Public()
  @Get('google')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async googleAuth(@Res() res: Response) {
    return this.startSocialLogin('google', res);
  }

  @Public()
  @Get('google/callback')
  async googleAuthRedirect(@Req() req: Request, @Res() res: Response) {
    return this.handleSocialLoginCallback('google', req, res);
  }

  @Public()
  @Get('microsoft')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async microsoftAuth(@Res() res: Response) {
    return this.startSocialLogin('microsoft', res);
  }

  @Public()
  @Get('microsoft/callback')
  async microsoftAuthRedirect(@Req() req: Request, @Res() res: Response) {
    return this.handleSocialLoginCallback('microsoft', req, res);
  }

  /** Begin a social login: build the IdP authorization URL and set the transaction cookie. */
  private async startSocialLogin(provider: string, res: Response) {
    if (!this.oidcProviderService.isProviderConfigured(provider)) {
      return res.redirect(this.links.login('unavailable'));
    }
    const config = this.oidcProviderService.getProviderConfig(provider);
    const tx = this.oauthStateService.createTransaction(provider);
    const codeChallenge = pkceChallenge(tx.codeVerifier);
    const authorizationUrl = await this.oidcProviderService.buildAuthorizationUrl(config, {
      state: tx.state,
      nonce: tx.nonce,
      codeChallenge,
    });
    this.oauthStateService.setTransactionCookie(res, tx);
    return res.redirect(authorizationUrl);
  }

  /** Handle the IdP redirect: validate state, exchange code, validate id_token, sign in. */
  private async handleSocialLoginCallback(provider: string, req: Request, res: Response) {
    try {
      const query = (req.query ?? {}) as Record<string, string>;
      if (query.error) {
        // The provider's own text is NOT forwarded: it is written by a third party, in a language
        // nobody chose, and it lands in a browser. It goes to the log; the reader gets a sentence
        // of ours, with the provider's machine code as the one piece worth showing.
        this.logger.warn(`${provider}: el proveedor rechazó la autenticación (${query.error}): ${query.error_description ?? '—'}`);
        throw new UnauthorizedError('auth.identity_provider_refused', { provider, reason: String(query.error) });
      }

      const tx = this.oauthStateService.readTransaction(req);
      if (tx.flow !== provider) {
        throw new BadRequestError('auth.oauth_flow_mismatch');
      }
      this.oauthStateService.verifyState(tx.state, query.state);

      if (!query.code) {
        throw new BadRequestError('auth.missing_authorization_code');
      }

      const config = this.oidcProviderService.getProviderConfig(provider);
      const { claims, accessToken } = await this.oidcProviderService.exchangeAndValidate(config, {
        code: query.code,
        codeVerifier: tx.codeVerifier,
        expectedNonce: tx.nonce,
      });

      const socialUser = this.oidcProviderService.mapClaimsToSocialUser(provider, claims, accessToken);
      this.oauthStateService.clearTransactionCookie(res);
      const userAgent = (req.headers?.['user-agent'] as string | undefined) ?? undefined;
      return await this.handleSocialCallback(socialUser, res, req.ip, userAgent);
    } catch (err) {
      return this.backToSignIn(provider, err, res);
    }
  }

  /**
   * Back to the sign-in screen with the reason, and nothing else: what went wrong inside stays in the
   * log, which is the only place it can be looked up — the person's address says just the reason.
   */
  private backToSignIn(flow: string, error: unknown, res: Response) {
    const reason = signInRefusalOf(error);
    const why = error instanceof Error ? error.message : String(error);
    if (reason === 'failed') this.logger.error(`${flow}: no se completó el acceso (${why})`, error instanceof Error ? error.stack : undefined);
    else this.logger.warn(`${flow}: acceso rechazado, ${reason} (${why})`);
    this.oauthStateService.clearTransactionCookie(res);
    return res.redirect(this.links.login(reason));
  }

  private async handleSocialCallback(
    socialUser: SocialUser,
    res: Response,
    ipAddress?: string,
    userAgent?: string,
  ) {
    const { user, tokens, secondFactorRequired } = await this.authFacade.socialLogin(
      socialUser,
      ipAddress,
      userAgent,
    );

    if (user && secondFactorRequired) {
      return this.redirectToSecondFactor(user, res, ipAddress, userAgent);
    }

    if (!user) {
        // Generate a secure, short-lived token to transfer PII safely
        const registerToken = await this.authFacade.generateRegisterToken(socialUser);

        // Use centralised CookieService to avoid inline options drifting out of sync.
        this.cookieService.setSocialRegisterTokenCookie(res, registerToken);

        // Redirect without token in URL
        return res.redirect(this.links.socialRegistration());
    }

    // Login successful
    this.cookieService.setAuthCookies(res, tokens.accessToken, tokens.refreshToken, { userId: user.id });
    return res.redirect(this.links.workspaceHome());
  }

  @Public()
  @Get('social-register-info')
  @ApiOperation({ summary: 'Decode social register token to pre-fill form' })
  async getSocialRegisterInfo(@Req() req: Request) {
      // H12 FIX: Read token only from httpOnly cookie; never accept it as a query parameter.
      // Tokens in query strings leak into browser history, server logs, and Referer headers.
      // Accept both the dev (social_register_token) and prod-prefixed (__Host-) cookie names.
      const token = req.cookies['social_register_token'] || req.cookies['__Host-social_register_token'];
      if (!token) {
          throw new BadRequestError('auth.registration_token_not_found_cookie_required');
      }
      return this.authFacade.getSocialRegisterInfo(token);
  }

  // ------------------------------------------------------------------
  // Enterprise SSO (per-tenant OIDC) — Home Realm Discovery + handshake.
  //
  // Each customer organization configures its own IdP (Okta, Entra, Ping, ...). The user
  // enters their work email; the server resolves the org by verified domain and routes them
  // to that org's IdP. The app's IAM remains the source of truth (JIT provisioning + own JWT).
  // ------------------------------------------------------------------

  @Public()
  @Post('sso/discover')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Home Realm Discovery: does an SSO connection exist for this email domain?' })
  async ssoDiscover(@Body() dto: SsoDiscoverDto) {
    const result = await this.enterpriseSsoService.discoverByEmail(dto.email);
    if (!result) {
      // Do not reveal domain/tenant existence — just "no SSO here, use normal login".
      return { ssoAvailable: false };
    }
    return {
      ssoAvailable: true,
      idpName: result.idpName,
      // The organization travels with the start URL: the IdP is tenant-isolated, and its id alone
      // is not enough to read it. A tampered value finds no IdP and falls back to password sign-in.
      startUrl: `/api/v1/auth/sso/${result.idpId}?org=${encodeURIComponent(result.organizationId)}`,
    };
  }

  @Public()
  @Get('sso/:idpId')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async ssoStart(
    @Param('idpId') idpId: string,
    @Query('org') organizationId: string | undefined,
    @Res() res: Response,
  ) {
    try {
      const idp = await this.enterpriseSsoService.getEnabledIdpOrThrow(idpId, organizationId ?? '');
      const config = this.enterpriseSsoService.buildConfig(idp);
      const tx = this.oauthStateService.createTransaction(`sso:${idpId}`, idp.organizationId);
      const codeChallenge = pkceChallenge(tx.codeVerifier);
      const authorizationUrl = await this.oidcProviderService.buildAuthorizationUrl(config, {
        state: tx.state,
        nonce: tx.nonce,
        codeChallenge,
      });
      this.oauthStateService.setTransactionCookie(res, tx);
      return res.redirect(authorizationUrl);
    } catch (err) {
      return this.backToSignIn(`SSO ${idpId}`, err, res);
    }
  }

  @Public()
  @Get('sso/:idpId/callback')
  async ssoCallback(
    @Param('idpId') idpId: string,
    @Req() req: Request,
    @Res() res: Response,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string,
  ) {
    try {
      const query = (req.query ?? {}) as Record<string, string>;
      if (query.error) {
        // The provider's own text is NOT forwarded: it is written by a third party, in a language
        // nobody chose, and it lands in a browser. It goes to the log; the reader gets a sentence
        // of ours, with the provider's machine code as the one piece worth showing.
        this.logger.warn(`SSO ${idpId}: el proveedor rechazó la autenticación (${query.error}): ${query.error_description ?? '—'}`);
        throw new UnauthorizedError('auth.identity_provider_refused', { provider: idpId, reason: String(query.error) });
      }
      const tx = this.oauthStateService.readTransaction(req);
      if (tx.flow !== `sso:${idpId}`) {
        throw new BadRequestError('auth.sso_flow_mismatch');
      }
      this.oauthStateService.verifyState(tx.state, query.state);
      if (!query.code) {
        throw new BadRequestError('auth.missing_authorization_code');
      }

      // The organization recorded in the signed transaction when the flow began.
      const idp = await this.enterpriseSsoService.getEnabledIdpOrThrow(idpId, tx.orgId ?? '');
      const config = this.enterpriseSsoService.buildConfig(idp);
      const { claims, accessToken } = await this.oidcProviderService.exchangeAndValidate(config, {
        code: query.code,
        codeVerifier: tx.codeVerifier,
        expectedNonce: tx.nonce,
      });
      const socialUser = this.oidcProviderService.mapClaimsToSocialUser('sso', claims, accessToken);
      this.oauthStateService.clearTransactionCookie(res);

      const { user: ssoUser, tokens, secondFactorRequired } =
        await this.enterpriseSsoService.loginOrProvision(idp, socialUser, ip, userAgent);
      if (secondFactorRequired) {
        return this.redirectToSecondFactor(ssoUser, res, ip, userAgent);
      }
      this.cookieService.setAuthCookies(res, tokens.accessToken, tokens.refreshToken, { userId: ssoUser?.id });
      return res.redirect(this.links.workspaceHome());
    } catch (err) {
      return this.backToSignIn(`SSO ${idpId}`, err, res);
    }
  }
}
