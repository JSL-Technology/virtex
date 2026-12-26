import { Injectable, Logger } from '@nestjs/common';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import ms from 'ms';
import { User } from '../../users/entities/user.entity/user.entity';
import { MailService } from '../../mail/mail.service';
import { UserCacheService } from '../modules/user-cache.service';
import { ForgotPasswordDto } from '../dto/forgot-password.dto';
import { ResetPasswordDto } from '../dto/reset-password.dto';
import { SetPasswordFromInvitationDto } from '../dto/set-password-from-invitation.dto';
import { AuthConfig } from '../auth.config';
import { PasswordService } from './password.service';
import { TwoFactorAuthService } from './two-factor-auth.service';
import { SessionInvalidatorPort } from '../ports/session-invalidator.port';
import { BadRequestError, NotFoundError, UnauthorizedError } from '../../i18n/localized.exception';
import { InjectTenantRepository, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { CredentialStore } from '../../users/persistence/credential-store';
import { PeopleDirectory, type AddressedPerson } from '../../users/persistence/people-directory';

/**
 * The stored form of a reset or invitation token.
 *
 * These tokens are 256 bits from `randomBytes`, not something a person chose: there is nothing to
 * brute-force, so a fast unsalted hash is the right lookup key — a slow KDF would only make the
 * lookup impossible (it needs a deterministic value to query by) without adding any strength.
 */
function hashOpaqueToken(token: string): string {
  // codeql[js/insufficient-password-hash] The input is a 256-bit random token, not a password (see above).
  return crypto.createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class PasswordRecoveryService {
  private readonly logger = new Logger(PasswordRecoveryService.name);

  constructor(
    @InjectTenantRepository(User) private readonly userRepository: Repository<User>,
    private readonly mailService: MailService,
    private readonly userCacheService: UserCacheService,
    private readonly passwordService: PasswordService,
    private readonly twoFactorAuthService: TwoFactorAuthService,
    // The narrow port rather than SessionService itself, so this file does not widen the
    // dependency graph for one method (see SessionInvalidatorPort).
    private readonly sessionInvalidator: SessionInvalidatorPort,
    // The reset link proves who the person is; their sessions are ended as them
    // (`RefreshTokenRowSecurity1790201500000`).
    private readonly db: TenantUnitOfWork,
    // Nobody is signed in to write a reset link, or to find whose a link is: two bounded functions
    // (`UserSecurityRowSecurity1790201800000`). What a link or an invitation then proves is done as
    // that person.
    private readonly credentials: CredentialStore,
    // Whom an address or an invitation link names, before anyone is signed in
    // (`UserRowSecurity1790201900000`).
    private readonly people: PeopleDirectory,
  ) {}

  public async sendPasswordResetLink(forgotPasswordDto: ForgotPasswordDto): Promise<{ message: string }> {
    const { email } = forgotPasswordDto;
    const genericMessage = 'Si existe una cuenta con ese correo, se ha enviado un enlace para restablecer la contraseña.';

    const normalizedEmail = email.trim().toLowerCase();
    // Nobody is signed in: whom the address names and what the email needs of them, and nothing
    // else (`user_mail_recipient`, `UserRowSecurity1790201900000`).
    const user = await this.people.addressedBy(normalizedEmail);
    if (!user) {
      await this.simulateDelay();
      return { message: genericMessage };
    }

    // Whatever happens from here on, the caller gets the same answer an unknown address gets.
    // A failure that surfaced as a 500 only for existing accounts was an account-enumeration
    // oracle (and made recovery unusable); it is logged for operators instead.
    try {
      await this.issueResetToken(user);
    } catch (error) {
      this.logger.error(
        { event: 'password_reset_issue_failed', userId: user.id, err: error instanceof Error ? error.message : String(error) },
        'Could not issue a password reset token.',
      );
    }
    return { message: genericMessage };
  }

  private async issueResetToken(user: AddressedPerson): Promise<void> {
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const expirationTime = AuthConfig.JWT_RESET_PASSWORD_EXPIRATION;
    const issued = await this.credentials.issuePasswordReset(
      user.id,
      hashOpaqueToken(rawToken),
      Math.round(this.convertToMs(expirationTime) / 1000),
    );
    if (!issued) throw new Error(`No credentials row for ${user.id}: every person has one (users_open_credential).`);

    await this.mailService.sendPasswordResetEmail(user, rawToken, expirationTime);
  }

  async resetPassword(resetPasswordDto: ResetPasswordDto): Promise<User> {
    const { token, password, twoFactorCode } = resetPasswordDto;

    const tokenHash = hashOpaqueToken(token);

    // Nobody is signed in: whose unexpired link this is, and nothing else
    // (`user_password_reset_holder`). From here on the link is the proof, and the reset is done as
    // the person it proves.
    const holder = await this.credentials.passwordResetHolder(tokenHash);
    if (!holder) {
      throw new UnauthorizedError('auth.verification_token_invalid_or_expired');
    }
    return this.db.withinPerson(holder, () => this.resetAs(holder, tokenHash, password, twoFactorCode));
  }

  private async resetAs(holder: string, tokenHash: string, password: string, twoFactorCode: string | undefined): Promise<User> {
    // tenant-scope-guard-allow: `users` is global; the person the reset link just proved, read as them.
    const user = await this.userRepository.findOne({ where: { id: holder }, relations: ['security'] });
    if (!user || !user.security) {
      throw new UnauthorizedError('auth.verification_token_invalid_or_expired');
    }

    if (!user.security.passwordHash) {
      throw new BadRequestError('auth.no_previous_password_found_user');
    }

    // The second factor still applies here.
    //
    // Recovery was the one flow that replaced a credential on the strength of mailbox access
    // alone: an attacker holding the inbox of an account with 2FA enabled could set a new
    // password without ever presenting the factor. That did not hand them a session — sign-in
    // still asks for the code — but it did let them lock the owner out of their own account, and
    // NIST SP 800-63B §6.1.2.3 asks the verifier to reconfirm the binding to the authenticator
    // during recovery rather than only at sign-in.
    //
    // A backup code satisfies this too (`verifyCode` routes on the shape), so losing the phone
    // does not mean losing the account.
    if (user.security.isTwoFactorEnabled) {
      if (!twoFactorCode) {
        throw new BadRequestError('auth.2_fa_verification_required');
      }
      const isValidSecondFactor = await this.twoFactorAuthService.verifyCode(user, twoFactorCode);
      if (!isValidSecondFactor) {
        throw new UnauthorizedError('auth.invalid_2_fa_code');
      }
    }

    // Through PasswordService, not `argon2.verify` directly.
    //
    // `argon2.verify` THROWS on a malformed or unsupported stored hash rather than returning
    // false — which is the entire reason `PasswordService.verify` exists and catches. Calling the
    // library here turned a data problem (a truncated column, a legacy bcrypt row) into a 500 on
    // the recovery path, i.e. into an outage for exactly the user who already cannot sign in.
    // Two lines below, this same method was already using `passwordService` for hashing.
    const isSamePassword = await this.passwordService.verify(user.security.passwordHash, password);
    if (isSamePassword) {
      throw new BadRequestError('auth.new_password_cannot_same_previous_one');
    }

    // Routed through PasswordService so the configured Argon2id parameters actually apply.
    // Calling argon2.hash() directly here silently ignored ARGON2_* config — the same class of
    // dead-configuration bug that was already fixed inside PasswordService.
    await this.passwordService.assertNotBreached(password);
    const passwordHash = await this.passwordService.hash(password);

    // The new hash written and the link spent in ONE statement, conditional on the link: of two
    // resets with the same link, exactly one writes (F-09). This used to find the person by the link
    // and save the whole row later, after hashing and the breach lookup: two requests with one link
    // both found it, both wrote, and the first was told its password was set when the second's won.
    if (!(await this.credentials.resetPassword(user.id, tokenHash, passwordHash))) {
      throw new UnauthorizedError('auth.verification_token_invalid_or_expired');
    }
    user.security.passwordHash = passwordHash;
    user.security.passwordResetToken = null;
    user.security.passwordResetExpires = null;
    user.security.tokenVersion = (user.security.tokenVersion || 0) + 1;

    await this.userCacheService.clearUserSession(user.id);

    // End every session, exactly as `AuthService.changePassword` does.
    //
    // This used to bump `tokenVersion` and stop there. The cryptographic effect is similar —
    // both the access path and the refresh path compare the version — but the refresh rows kept
    // `is_revoked = false` and a future `expires_at`, so `getUserSessions` went on listing dead
    // sessions as live. That is the opposite of what this flow is for: a reset requested after a
    // suspected compromise is followed by opening "Sesiones activas" to check nobody is left, and
    // the screen showed sessions the user could not tell apart from an intruder's.
    //
    // NIST SP 800-63B §7.1 — which `changePassword` already cites — does not distinguish between
    // the two ways of changing a password.
    await this.sessionInvalidator.terminateAllSessions(user.id);

    return user;
  }

  async getInvitationDetails(token: string) {
    // M-03 FIX: invitation tokens are stored hashed; look up by the SHA-256 of the raw token.
    // Nobody is signed in: whose pending, unexpired invitation this is and their first name, and
    // nothing else of them (`user_invitation_holder`, `UserRowSecurity1790201900000`).
    const holder = await this.people.invitationHolder(hashOpaqueToken(token));
    if (!holder) {
        throw new NotFoundError('auth.token_invalid_has_expired');
    }
    return { firstName: holder.firstName };
  }

  /**
   * The invitation redeemed with the password its holder chose; the id of the person it activated.
   *
   * Nobody is signed in to find whose link it is: `user_invitation_holder`. From there the link is
   * the proof, and the rest is done as the person it names, in ONE transaction: the invitation spent
   * (`user_invitation_redeem`: the account ACTIVE, the address verified — arriving here IS the proof
   * that it works, since only who reads it could present the token — the token cleared) and the
   * password written (their credentials are theirs, `UserSecurityRowSecurity1790201800000`). Of two
   * concurrent redemptions of the same link exactly one spends it, and a failure after that gives
   * the link back.
   */
  async setPasswordFromInvitation(setPasswordDto: SetPasswordFromInvitationDto): Promise<string> {
    const { token, password } = setPasswordDto;

    // M-03 FIX: match against the stored SHA-256 hash of the invitation token.
    const tokenHash = hashOpaqueToken(token);
    const holder = await this.people.invitationHolder(tokenHash);
    if (!holder) {
      throw new UnauthorizedError('auth.invitation_token_invalid_has_expired');
    }

    // Routed through PasswordService so the configured Argon2id parameters actually apply.
    // Calling argon2.hash() directly here silently ignored ARGON2_* config — the same class of
    // dead-configuration bug that was already fixed inside PasswordService.
    await this.passwordService.assertNotBreached(password);
    const passwordHash = await this.passwordService.hash(password);

    await this.db.withinPerson(holder.id, () =>
      this.db.transaction(async () => {
        if (!(await this.people.redeemInvitation(tokenHash))) {
          throw new UnauthorizedError('auth.invitation_token_invalid_has_expired');
        }
        await this.credentials.setPassword(holder.id, passwordHash);
      }),
    );
    await this.userCacheService.invalidate(holder.id);
    return holder.id;
  }

  private async simulateDelay() {
    return new Promise((resolve) => setTimeout(resolve, AuthConfig.SIMULATED_DELAY_MS));
  }

  private convertToMs(time: string): number {
    const value = ms(time as ms.StringValue);
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new Error(`Invalid duration: ${time}`);
    }
    return value;
  }
}
