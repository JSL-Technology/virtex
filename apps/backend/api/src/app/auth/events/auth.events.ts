import type { ActionType, AuditedRecord, ForcedSignOutCause, Place } from '@virtex/shared/types';
import type { User } from '../../users/entities/user.entity/user.entity';
import { domainEvent } from '../../common/events/domain-event';

export class AuthLoginSuccessEvent {
    constructor(
        public readonly userId: string,
        public readonly email: string,
        public readonly ipAddress?: string,
        public readonly userAgent?: string,
        public readonly correlationId?: string
    ) {}
}
export const LOGIN_SUCCESS = domainEvent<AuthLoginSuccessEvent>('auth.login.success');

export class AuthLoginFailedEvent {
    constructor(
        public readonly userId: string,
        public readonly email: string,
        public readonly reason: string,
        public readonly ipAddress?: string,
        public readonly userAgent?: string,
        public readonly correlationId?: string
    ) {}
}
export const LOGIN_FAILED = domainEvent<AuthLoginFailedEvent>('auth.login.failed');

/**
 * An attempt was refused because the account is locked out.
 *
 * `lockoutUntil` travels here and NOT in the HTTP reply: that is the whole point. Inside the
 * process it is what a notification needs in order to tell the owner when they may try again;
 * on the wire it was what told an attacker their guess had been correct.
 */
export class AuthAccountLockedEvent {
    constructor(
        public readonly userId: string,
        public readonly email: string,
        public readonly lockoutUntil: Date | null,
        /** Whether the refused attempt actually carried the right password. Never leaves the server. */
        public readonly credentialsWereValid: boolean,
        public readonly ipAddress?: string,
        public readonly userAgent?: string,
        public readonly correlationId?: string
    ) {}
}
/**
 * An authentication attempt was refused because the account is locked out.
 *
 * Exists because the HTTP reply can no longer say so. A locked account answers exactly as a wrong
 * password does — same code, same body, same latency — since the difference was an oracle telling an
 * attacker which guess was right (see `AuthService.login`). `AuthAuditListener` records every
 * occurrence where an operator can read it.
 */
export const ACCOUNT_LOCKED = domainEvent<AuthAccountLockedEvent>('auth.account.locked');

export class AuthImpersonateEvent {
    constructor(
        public readonly adminId: string,
        public readonly targetUserId: string,
        public readonly adminEmail: string,
        public readonly targetUserEmail: string
    ) {}
}
export const IMPERSONATED = domainEvent<AuthImpersonateEvent>('auth.impersonate');

export class AuthAuditActionEvent {
    constructor(
        public readonly userId: string,
        public readonly entityType: AuditedRecord,
        public readonly entityId: string,
        public readonly action: ActionType,
        public readonly details?: Record<string, any>,
        public readonly correlationId?: string
    ) {}
}
export const AUTH_ACTION_TO_AUDIT = domainEvent<AuthAuditActionEvent>('auth.audit.action');

/** The session families that were just revoked, and who they belonged to. */
export class AuthSessionsRevokedEvent {
    constructor(
        public readonly userId: string,
        public readonly sessionIds: readonly string[],
        /** Why, when somebody else ended them: the person's windows say it before they close. */
        public readonly cause?: ForcedSignOutCause,
    ) {}
}
/**
 * One or more session families have been revoked.
 *
 * Announced by `SessionService` on logout, "revoke device", "close other sessions", global logout
 * and refresh-token reuse. The HTTP path does not need it — `UserIdentityService` consults the
 * denylist on every request — but a WebSocket is already connected and will never make another
 * authenticated request, so nothing would ever re-check it. This is what lets the live channel hang
 * up the moment a session ends, instead of leaving it receiving the tenant's events until the access
 * token expires.
 */
export const SESSIONS_REVOKED = domainEvent<AuthSessionsRevokedEvent>('auth.sessions.revoked');

/**
 * Somebody signed in to an account from a place its previous use makes unlikely: too far, too soon.
 *
 * A notice and not a refusal, because a VPN or a change of network looks the same. The addresses
 * are deliberately not here: listeners e-mail and keep this, and the two places are what a person
 * needs to judge it.
 */
export interface SuspiciousSignInEvent {
  userId: string;
  person: Pick<User, 'email' | 'firstName' | 'preferredLanguage'>;
  place: Place;
  previousPlace: Place;
  at: Date;
}
export const SUSPICIOUS_SIGN_IN = domainEvent<SuspiciousSignInEvent>('auth.sign-in.suspicious');
