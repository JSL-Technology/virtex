import { Controller, Post, Get, Patch, Delete, Param, Body, Headers, UseGuards, HttpCode, HttpStatus, Res } from '@nestjs/common';
import type { HttpResponse as Response } from '../common/http/http.types';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { plainToInstance } from 'class-transformer';
import { AuthService } from './auth.service';
import { AuthFacade } from './auth.facade';
import { WebAuthnService } from './services/webauthn.service';
import { SecurityAnalysisService } from './services/security-analysis.service';
import { CookieService } from './services/cookie.service';
import { StepUpGuard } from './guards/step-up.guard';
import { StepUp } from './decorators/step-up.decorator';
import { StepUpScope } from './enums/step-up-scope.enum';
import { Public } from '../security/decorators/public.decorator';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { AuthConfig } from './auth.config';
import { UserResponseDto } from './dto/user-response.dto';
import { VerifyWebAuthnAuthDto } from './dto/verify-webauthn-auth.dto';
import { VerifyWebAuthnRegistrationDto } from './dto/security-audit.dto';
import { RenamePasskeyDto } from './dto/manage-passkey.dto';
import { WebAuthnLoginOptionsDto } from './dto/auth-payloads.dto';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { AllowInactiveSubscription } from '../saas/decorators/allow-inactive-subscription.decorator';
import { AllowUnavailableCompany } from '../shared/tenancy/allow-unavailable-company.decorator';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * WebAuthn / passkeys (FIDO2). Split out of `AuthController`; every route keeps its exact guards.
 *
 * Registration is a critical MFA mutation (CSRF + step-up), while the login handshake is public and
 * rate-limited to blunt credential-enumeration and oracle abuse. `@AllowInactiveSubscription`
 * because authenticating is never gated on billing.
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
  'Registering a passkey against the caller\'s own account. The login half of WebAuthn is @Public()\n' +
  'because it runs before there is a session to check.',
)
export class AuthWebAuthnController {
  constructor(
    private readonly authService: AuthService,
    private readonly authFacade: AuthFacade,
    private readonly webAuthnService: WebAuthnService,
    private readonly securityAnalysis: SecurityAnalysisService,
    private readonly cookieService: CookieService,
  ) {}

  @Get('webauthn/register/options')
  @ApiOperation({ summary: 'Generate WebAuthn registration options' })
  async generateWebAuthnRegistrationOptions(@CurrentUser() user: AuthenticatedUser) {
    return this.webAuthnService.generateRegistrationOptions(user);
  }

  // H3 FIX: WebAuthn credential binding is a critical MFA mutation; requires CSRF + step-up 2FA.
  @Post('webauthn/register/verify')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.REGISTER_PASSKEY)
  @ApiOperation({ summary: 'Verify WebAuthn registration' })
  @Throttle({ default: { limit: AuthConfig.THROTTLE_LIMIT, ttl: AuthConfig.THROTTLE_TTL } })
  async verifyWebAuthnRegistration(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: VerifyWebAuthnRegistrationDto,
    @Headers('user-agent') userAgent?: string,
  ) {
    // The default label is the browser/OS that created it («Chrome · macOS»): an accurate, editable
    // starting point so a list of several passkeys is legible without asking the user to name each.
    const { browser, os } = this.securityAnalysis.parseUserAgent(userAgent ?? '');
    const label = [browser, os].filter((part) => part && part !== 'Unknown').join(' · ') || null;
    return this.webAuthnService.verifyRegistration(user, body, label);
  }

  @Get('webauthn/credentials')
  @ApiOperation({ summary: "List the current user's passkeys" })
  listWebAuthnCredentials(@CurrentUser() user: AuthenticatedUser) {
    return this.webAuthnService.listCredentials(user.id);
  }

  @Patch('webauthn/credentials/:id')
  @ApiOperation({ summary: 'Rename one of the current user\'s passkeys' })
  renameWebAuthnCredential(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
    @Body() body: RenamePasskeyDto,
  ) {
    return this.webAuthnService.renameCredential(user.id, id, body.name);
  }

  // Revoking a sign-in factor is as sensitive as disabling 2FA: fresh re-authentication (step-up),
  // single-use, so a live-session attacker cannot strip the owner's credentials to finish a takeover.
  @Delete('webauthn/credentials/:id')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.REMOVE_PASSKEY)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke one of the current user\'s passkeys' })
  async deleteWebAuthnCredential(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
  ) {
    await this.webAuthnService.deleteCredential(user.id, id);
  }

  // H10 FIX: WebAuthn challenge generation must be rate-limited to prevent oracle/enumeration abuse.
  @Public()
  @Post('webauthn/login/options')
  @ApiOperation({ summary: 'Generate WebAuthn authentication options' })
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async generateWebAuthnAuthenticationOptions(@Body() dto: WebAuthnLoginOptionsDto) {
    return this.webAuthnService.generateAuthenticationOptions(dto.email);
  }

  @Public()
  @Post('webauthn/login/verify')
  @ApiOperation({ summary: 'Verify WebAuthn authentication' })
  @Throttle({ default: { limit: AuthConfig.THROTTLE_LIMIT, ttl: AuthConfig.THROTTLE_TTL } })
  async verifyWebAuthnAuthentication(
    @Body() body: VerifyWebAuthnAuthDto,
    @Res({ passthrough: true }) res: Response
  ) {
    const result = await this.webAuthnService.verifyAuthentication(body);
    const user = result.user;

    // FIDO2/WebAuthn is inherently multi-factor (possession + biometric/PIN = NIST AAL2).
    // However, if the user has explicitly configured TOTP or SMS 2FA, we honour that
    // organisational policy by requiring the second factor before issuing session cookies.
    if (user.security?.isTwoFactorEnabled) {
      // H-03 FIX: Same cookie-based pending session as the password login flow.
      const pendingId = await this.authService.create2faPendingSession(user, undefined, undefined);
      this.cookieService.set2faPendingCookie(res, pendingId);
      return { require2fa: true, messageKey: 'auth.2_fa_verification_required' };
    }

    const { accessToken, refreshToken } = await this.authFacade.generateTokens(user);
    this.cookieService.setAuthCookies(res, accessToken, refreshToken, { userId: user.id });

    return {
      user: plainToInstance(UserResponseDto, user, { excludeExtraneousValues: true }),
      // accessToken OMITTED — available exclusively via the __Host-access_token cookie (CWE-200)
    };
  }
}
