
import { Injectable, Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { User } from '../../users/entities/user.entity/user.entity';
import { UsersService } from '../../users/users.service';
import { Passkey } from '../../users/entities/passkey.entity';
import * as crypto from 'crypto';
import { UserStatus } from '@virtex/shared/types';
import { UserIdentity } from '../interfaces/authenticated-user.interface';
import { BadRequestError, NotFoundError, UnauthorizedError } from '../../i18n/localized.exception';

/**
 * The WebAuthn transport hints ('usb', 'nfc', 'internal', …), which are stored as text. The library
 * types them as a closed union it does not export from its entry point.
 */
type PasskeyTransports = Parameters<typeof verifyAuthenticationResponse>[0]['credential']['transports'];

/** One passkey as the account-security screen lists it. No key material — only what the owner reads. */
export interface PasskeySummary {
  id: string;
  name: string | null;
  /** `singleDevice` | `multiDevice`; a multi-device credential is a synced passkey. */
  deviceType: string | null;
  /** True when the credential syncs across the owner's devices (iCloud/Google), not device-bound. */
  synced: boolean;
  /** Authenticator model GUID, for attributing the credential to a provider on the client. */
  aaguid: string | null;
  transports: string[] | null;
  lastUsedAt: string | null;
  createdAt: string;
}

/** Map a stored credential to what the owner is allowed to see — never the public key or counter. */
function toPasskeySummary(passkey: Passkey): PasskeySummary {
  return {
    id: passkey.id,
    name: passkey.name ?? null,
    deviceType: passkey.deviceType ?? null,
    synced: passkey.deviceType === 'multiDevice' || Boolean(passkey.backedUp),
    aaguid: passkey.aaguid ?? null,
    transports: passkey.transports ?? null,
    lastUsedAt: passkey.lastUsedAt ? passkey.lastUsedAt.toISOString() : null,
    createdAt: passkey.createdAt.toISOString(),
  };
}

@Injectable()
export class WebAuthnService {
  private readonly logger = new Logger(WebAuthnService.name);
  private rpName: string;
  private rpID: string;
  private origin: string;

  constructor(
    @InjectRepository(Passkey)
    private readonly passkeyRepository: Repository<Passkey>,
    // A passkey sign-in must produce the SAME principal as the password sign-in — tenant and the
    // accessible-organizations list included — so the user is loaded through `UsersService`, not a
    // bare repository read. (`UsersModule` is a forwardRef import of this module, as it is for the
    // other auth services that depend on it.)
    private readonly usersService: UsersService,
    private readonly configService: ConfigService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache
  ) {
    this.rpID = this.configService.get<string>('WEBAUTHN_RP_ID') || 'localhost';
    this.origin = this.configService.get<string>('FRONTEND_URL') || 'http://localhost:4200';
    this.rpName = this.configService.get<string>('APP_NAME') || 'Virtex';
  }

  async generateRegistrationOptions(user: UserIdentity) {
    const registered = await this.passkeyRepository.find({ where: { userId: user.id }, select: { id: true, credentialID: true, transports: true } });

    const options = await generateRegistrationOptions({
      rpName: this.rpName,
      rpID: this.rpID,
      // v13 takes the user handle as bytes, not as a string.
      userID: Uint8Array.from(Buffer.from(user.id, 'utf8')),
      userName: user.email,
      // The device refuses to make a second passkey for an account it already holds one of
      // (WebAuthn §5.4.3). They were read and never sent, so one phone could be listed twice.
      excludeCredentials: registered.map((passkey) => ({ id: passkey.credentialID, transports: passkey.transports as PasskeyTransports })),
      authenticatorSelection: {
        residentKey: 'preferred',
        // H13 FIX: 'required' enforces local device PIN/biometric verification (phishing-resistant).
        userVerification: 'required',
        authenticatorAttachment: 'platform',
      },
    });

    // Store the challenge for the verify step. 5 minutes, not 1: `register/verify` is behind
    // `@StepUp(REGISTER_PASSKEY)`, so an interactive re-authentication (a password or TOTP prompt)
    // sits between this call and the verify that consumes the challenge. A 1-minute window expired
    // while the user answered that prompt, and verify then came back 400 `challenge_expired`. The
    // challenge is single-use (deleted on success) and high-entropy, so a longer window is safe.
    await this.cacheManager.set(`webauthn_challenge_${user.id}`, options.challenge, 300000);

    return options;
  }

  async verifyRegistration(user: UserIdentity, body: any, deviceLabel?: string | null) {
    const challenge = await this.cacheManager.get<string>(`webauthn_challenge_${user.id}`);
    if (!challenge) {
      throw new BadRequestError('auth.challenge_expired_or_not_found');
    }

    // The client wraps the ceremony result as `{ credential }` (see `VerifyWebAuthnRegistrationDto`);
    // older callers sent it flat, so fall back to `body` to stay compatible.
    const credential = body?.credential ?? body;

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: credential,
        expectedChallenge: challenge,
        expectedOrigin: this.origin,
        expectedRPID: this.rpID,
      });
    } catch (error) {
      this.logger.warn({ event: 'webauthn_registration_failed', reason: (error as Error).message }, 'WebAuthn registration error');
      throw new BadRequestError('auth.webauthn_registration_failed');
    }

    if (verification.verified && verification.registrationInfo) {
      // @simplewebauthn/server v13 groups these under `registrationInfo.credential`; the previous
      // shape (`credentialPublicKey` / `credentialID` / `counter` at the top level) is from v10 and
      // is `undefined` against the installed version — so every passkey was stored with a null
      // credential id and could never be used to sign in again.
      const { id, publicKey, counter } = verification.registrationInfo.credential;
      // L3 metadata the account-security screen needs to make a credential recognisable: the model
      // (AAGUID), whether it is a synced (multi-device) passkey, and whether its backup actually
      // exists. All returned by the ceremony — nothing extra is asked of the user.
      const { aaguid, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;

      const newPasskey = this.passkeyRepository.create({
        user: user as User,
        credentialID: id,
        publicKey: Buffer.from(publicKey).toString('base64'),
        counter,
        transports: credential.response?.transports || [],
        webAuthnUserID: user.id,
        name: (deviceLabel ?? '').trim().slice(0, 100) || null,
        aaguid: aaguid || null,
        deviceType: credentialDeviceType ?? null,
        backedUp: Boolean(credentialBackedUp),
      });

      await this.passkeyRepository.save(newPasskey);
      await this.cacheManager.del(`webauthn_challenge_${user.id}`);

      return { verified: true };
    }

    throw new BadRequestError('auth.verification_failed');
  }

  async generateAuthenticationOptions(_email?: string) {
    const options = await generateAuthenticationOptions({
      rpID: this.rpID,
      allowCredentials: [],
      userVerification: 'required',
    });

    const challengeId = `auth_challenge_${Date.now()}_${crypto.randomBytes(16).toString('hex')}`;
    await this.cacheManager.set(challengeId, { challenge: options.challenge }, 60000);

    return { ...options, challengeId };
  }

  async verifyAuthentication(body: any) {
    const { challengeId, credential } = body;
    const storedData = await this.cacheManager.get<{ challenge: string, userId?: string }>(challengeId);

    if (!storedData) {
      throw new BadRequestError('auth.challenge_expired_or_invalid');
    }

    const passkey = await this.passkeyRepository.findOne({
        where: { credentialID: credential.id },
        relations: ['user']
    });

    if (!passkey) {
      throw new UnauthorizedError('auth.passkey_not_found');
    }

    if (storedData.userId && storedData.userId !== passkey.userId) {
        throw new UnauthorizedError('auth.invalid_user_for_this_passkey');
    }

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: credential,
        expectedChallenge: storedData.challenge,
        expectedOrigin: this.origin,
        expectedRPID: this.rpID,
        // v13 renamed this parameter from `authenticator` to `credential` and renamed its fields.
        // Passing the old shape means the library receives no credential at all.
        credential: {
          id: passkey.credentialID,
          publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64')),
          counter: passkey.counter,
          transports: passkey.transports as PasskeyTransports,
        },
      });
    } catch (error) {
      this.logger.warn({ event: 'webauthn_verification_failed', reason: (error as Error).message }, 'WebAuthn authentication error');
      throw new BadRequestError('auth.webauthn_verification_failed');
    }

    if (verification.verified) {
      const { authenticationInfo } = verification;
      const { newCounter, credentialDeviceType, credentialBackedUp } = authenticationInfo;

      // Loaded exactly as the password sign-in loads it (`findUserByIdForAuth`): roles + security
      // for the token, and — crucially — `organization` and the accessible-`organizations` list.
      // The previous bare `findOne({ relations: ['roles','security'] })` left both empty, so the
      // passkey sign-in returned `organizations: []` and no tenant context; the app then denied
      // access to every screen with «No tienes los permisos necesarios».
      const freshUser = await this.usersService.findUserByIdForAuth(passkey.userId);

      if (!freshUser || freshUser.status !== UserStatus.ACTIVE) {
        throw new UnauthorizedError('auth.user_inactive_blocked');
      }

      passkey.counter = newCounter;
      // The clone-detection counter aside, record what the owner sees: when it was last used, and
      // the current sync/backup state (a passkey can become backed up after the fact).
      passkey.lastUsedAt = new Date();
      if (credentialDeviceType) passkey.deviceType = credentialDeviceType;
      passkey.backedUp = Boolean(credentialBackedUp);
      await this.passkeyRepository.save(passkey);
      await this.cacheManager.del(challengeId);

      return { verified: true, user: freshUser };
    }

    throw new UnauthorizedError('auth.verification_failed');
  }

  // ── Management ────────────────────────────────────────────────────────────────

  /** The caller's own passkeys, newest first, as the account-security screen shows them. */
  async listCredentials(userId: string): Promise<PasskeySummary[]> {
    const passkeys = await this.passkeyRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });
    return passkeys.map(toPasskeySummary);
  }

  /**
   * Rename one of the caller's passkeys. Scoped to `userId` so a guessed id cannot touch another
   * account's credential — the query matches nothing and answers 404, never somebody else's row.
   */
  async renameCredential(userId: string, id: string, name: string): Promise<PasskeySummary> {
    const passkey = await this.passkeyRepository.findOne({ where: { id, userId } });
    if (!passkey) throw new NotFoundError('auth.passkey_not_found');
    const trimmed = name.trim().slice(0, 100);
    passkey.name = trimmed.length > 0 ? trimmed : null;
    await this.passkeyRepository.save(passkey);
    return toPasskeySummary(passkey);
  }

  /**
   * Revoke one of the caller's passkeys. Scoped to `userId` (see `renameCredential`). Behind
   * `@StepUp(REMOVE_PASSKEY)` at the route: removing a sign-in factor is as sensitive as disabling
   * 2FA. The account keeps its password, so the last passkey may be removed.
   */
  async deleteCredential(userId: string, id: string): Promise<void> {
    const result = await this.passkeyRepository.delete({ id, userId });
    if (!result.affected) throw new NotFoundError('auth.passkey_not_found');
  }
}
