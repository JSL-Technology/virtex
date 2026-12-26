
import { MEMBER_JOINED, MemberJoinedEvent } from '../users/events/member-joined.event';
import { Injectable, NotFoundException } from '@nestjs/common';
import { SocialUser } from './interfaces/social-user.interface';
import { SetPasswordFromInvitationDto } from './dto/set-password-from-invitation.dto';
import { User } from '../users/entities/user.entity/user.entity';
import { AuthService } from './auth.service';
import { PasswordRecoveryService } from './services/password-recovery.service';
import { SocialAuthService } from './services/social-auth.service';
import { TokenService } from './services/token.service';
import { ImpersonationService } from './services/impersonation.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuthEvents, AuthImpersonateEvent } from './events/auth.events';
import { AuthenticatedUser } from '../security/principal';
import { UsersService } from '../users/users.service';
import { NotFoundError, UnauthorizedError } from '../i18n/localized.exception';

@Injectable()
export class AuthFacade {
  constructor(
    private readonly authService: AuthService,
    private readonly passwordRecoveryService: PasswordRecoveryService,
    private readonly socialAuthService: SocialAuthService,
    private readonly tokenService: TokenService,
    private readonly impersonationService: ImpersonationService,
    private readonly eventEmitter: EventEmitter2,
    private readonly usersService: UsersService,
  ) {}

  async socialLogin(socialUser: SocialUser, ip?: string, userAgent?: string) {
    return this.socialAuthService.validateOAuthLogin(socialUser, ip, userAgent);
  }

  async generateRegisterToken(socialUser: SocialUser): Promise<string> {
    return this.socialAuthService.generateRegisterToken(socialUser);
  }

  async getSocialRegisterInfo(token: string): Promise<SocialUser> {
    return this.socialAuthService.getSocialRegisterInfo(token);
  }

  async setPasswordFromInvitation(dto: SetPasswordFromInvitationDto) {
    const activated = await this.passwordRecoveryService.setPasswordFromInvitation(dto);
    // Loaded exactly as a sign-in loads it — with the companies the person may act in. The invited
    // user came back with `organizations: []`, so the company guard had nowhere to take them and
    // every new member's first screen was «Access denied» (QA R3-A09, M-02).
    const user = await this.usersService.findUserByIdForAuth(activated);
    // Deleted between the redemption and this read: there is nobody to open a session for.
    if (!user) throw new UnauthorizedError('auth.invitation_token_invalid_has_expired');
    // Whoever manages the company's people hears that the invitation was taken up (QA R3-M09).
    const companies = user.organizations?.map((o) => o.id) ?? (user.organizationId ? [user.organizationId] : []);
    for (const organizationId of companies) {
      const joined: MemberJoinedEvent = {
        organizationId,
        userId: user.id,
        name: [user.firstName, user.lastName].filter(Boolean).join(' '),
        email: user.email,
        invitedById: null,
      };
      this.eventEmitter.emit(MEMBER_JOINED, joined);
    }
    const { accessToken, refreshToken, user: safeUser } = await this.tokenService.generateAuthResponse(user);
    return { user: safeUser, accessToken, refreshToken };
  }

  async impersonate(adminUser: AuthenticatedUser, targetUserId: string) {
    const targetUser = await this.impersonationService.validateImpersonationRequest(adminUser, targetUserId);

    this.eventEmitter.emit(
        AuthEvents.IMPERSONATE,
        new AuthImpersonateEvent(adminUser.id, targetUserId, adminUser.email, targetUser.email)
    );

    // The operator's own session ends here. The browser's cookies are about to be replaced by
    // the impersonated ones, so the operator's session would otherwise live on server-side with
    // nothing holding it — an orphan in "active sessions" and a credential nobody is watching.
    // Ending the impersonation issues a fresh session for the operator.
    await this.endSessionQuietly(adminUser.id, adminUser.sessionId);

    // An impersonated session must not be a normal 7-30 day session. It is a short, deliberately
    // expiring window, pinned to the tenant it was authorised in. `TokenService` records both
    // facts on the session itself, so no rotation can drop them.
    return await this.tokenService.generateAuthResponse(
      targetUser,
      {
        isImpersonating: true,
        originalUserId: adminUser.id,
        organizationId: adminUser.organizationId,
      },
    );
  }

  async stopImpersonation(impersonatingUser: AuthenticatedUser) {
    const adminUser = await this.impersonationService.validateStopImpersonation(impersonatingUser);
    // The impersonated session is ended on the server, not just replaced in the browser: its
    // refresh token would otherwise stay valid until the window closed.
    await this.endSessionQuietly(impersonatingUser.id, impersonatingUser.sessionId);
    // The operator's principal, read as them, as every sign-in reads it: the impersonated request
    // reads their row as its company, without their credentials, and so without the token
    // version — a resumed session of version 0 for an operator whose version was higher was
    // refused on its first request.
    const principal = await this.usersService.findUserByIdForAuth(adminUser.id);
    if (!principal) throw new NotFoundError('auth.original_administrator_account_not_found');
    return await this.tokenService.generateAuthResponse(principal);
  }

  /**
   * Revoke one session family, tolerating that it is already gone. Never falls back to ending
   * every session of the user: without a session id there is nothing specific to end.
   */
  private async endSessionQuietly(userId: string, sessionId?: string): Promise<void> {
    if (!sessionId) return;
    try {
      await this.authService.revokeSession(userId, sessionId);
    } catch (error) {
      if (!(error instanceof NotFoundException)) throw error;
    }
  }

  async generateTokens(user: User, ip?: string, userAgent?: string) {
      return this.tokenService.generateAuthResponse(user, {}, ip, userAgent);
  }

  /**
   * The founder of a company just created, signed in to it.
   *
   * Their principal is read as them, as every sign-in reads it (`findUserByIdForAuth`): the
   * onboarding's transaction acted for the new company, which may read the person's row but not
   * their credentials, and so came back without the token version. An existing identity founding
   * a second company was then given a token of version 0 while theirs was higher, and the first
   * request it made was refused. What the onboarding decided stays: the company is the one active
   * in the session, with the roles held there.
   */
  async signInFounder(founder: User, ip?: string, userAgent?: string) {
    const principal = await this.usersService.findUserByIdForAuth(founder.id);
    if (!principal) throw new UnauthorizedError('auth.newly_created_user_could_not_loaded');
    principal.organization = founder.organization;
    principal.organizationId = founder.organizationId;
    return this.tokenService.generateAuthResponse(principal, {}, ip, userAgent);
  }
}
