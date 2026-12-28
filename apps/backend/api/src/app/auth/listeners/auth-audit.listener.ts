
import { Injectable, Logger } from '@nestjs/common';
import { ActionType } from '@virtex/shared/types';
import { AuditTrailService } from '../../audit/audit.service';
import { OnDomainEvent } from '../../common/events/domain-event';
import {
  ACCOUNT_LOCKED,
  AUTH_ACTION_TO_AUDIT,
  IMPERSONATED,
  LOGIN_FAILED,
  LOGIN_SUCCESS,
  AuthAccountLockedEvent,
  AuthAuditActionEvent,
  AuthImpersonateEvent,
  AuthLoginFailedEvent,
  AuthLoginSuccessEvent,
} from '../events/auth.events';
import { fingerprint, maskedAddress, maskedEmail } from '../../common/security/personal-traces';

@Injectable()
export class AuthAuditListener {
  private readonly logger = new Logger(AuthAuditListener.name);

  constructor(private readonly auditService: AuditTrailService) {}

  @OnDomainEvent(LOGIN_SUCCESS)
  async handleLoginSuccess(event: AuthLoginSuccessEvent) {
    this.logger.log(
      `[${event.correlationId ?? 'NO-TRACE'}] Login success — user: ${event.userId}, ip: ${maskedAddress(event.ipAddress) ?? '***'}`,
    );
    await this.auditService.record(
      event.userId,
      'User',
      event.userId,
      ActionType.LOGIN,
      {
        emailHash: fingerprint(event.email),
        emailMasked: maskedEmail(event.email),
        ipAddressMasked: maskedAddress(event.ipAddress),
        userAgentTruncated: event.userAgent ? event.userAgent.substring(0, 100) : undefined,
      },
      undefined,
    );
  }

  @OnDomainEvent(LOGIN_FAILED)
  async handleLoginFailed(event: AuthLoginFailedEvent) {
    this.logger.warn(
      `[${event.correlationId ?? 'NO-TRACE'}] Login failed — email: ${maskedEmail(event.email)}, reason: ${event.reason}, ip: ${maskedAddress(event.ipAddress) ?? '***'}`,
    );
    await this.auditService.record(
      event.userId,
      'User',
      event.userId,
      ActionType.LOGIN_FAILED,
      {
        emailHash: fingerprint(event.email),
        emailMasked: maskedEmail(event.email),
        reason: event.reason,
        ipAddressMasked: maskedAddress(event.ipAddress),
      },
      undefined,
    );
  }

  /**
   * An attempt refused by the lockout, recorded where the HTTP reply can no longer say it.
   *
   * The reply to a locked account is now identical to the reply to a wrong password, because the
   * difference between them told an attacker which guess had worked. That uniformity is only
   * affordable if the distinction survives somewhere an operator can read it — otherwise closing
   * the oracle would have cost the ability to see a credential-stuffing run land on a real
   * password. `credentialsWereValid` is exactly that signal, and it never crosses the wire.
   */
  @OnDomainEvent(ACCOUNT_LOCKED)
  async handleAccountLocked(event: AuthAccountLockedEvent) {
    this.logger.warn(
      `[${event.correlationId ?? 'NO-TRACE'}] Attempt on locked account — email: ${maskedEmail(event.email)}, ` +
        `credentials ${event.credentialsWereValid ? 'VALID' : 'invalid'}, ip: ${maskedAddress(event.ipAddress) ?? '***'}`,
    );
    await this.auditService.record(
      event.userId,
      'User',
      event.userId,
      ActionType.LOGIN_FAILED,
      {
        emailHash: fingerprint(event.email),
        emailMasked: maskedEmail(event.email),
        reason: 'Account Locked',
        // The alarm worth waking someone for: the guessing has found the password and is only
        // being held off by the lockout window.
        credentialsWereValid: event.credentialsWereValid,
        lockoutUntil: event.lockoutUntil?.toISOString(),
        ipAddressMasked: maskedAddress(event.ipAddress),
      },
      undefined,
    );
  }

  @OnDomainEvent(IMPERSONATED)
  async handleImpersonated(event: AuthImpersonateEvent) {
    await this.auditService.record(
      event.adminId,
      'User',
      event.targetUserId,
      ActionType.IMPERSONATE,
      {
        targetEmailHash: fingerprint(event.targetUserEmail),
        adminEmailHash: fingerprint(event.adminEmail),
      },
      undefined,
    );
  }

  @OnDomainEvent(AUTH_ACTION_TO_AUDIT)
  async handleAction(event: AuthAuditActionEvent) {
    await this.auditService.record(
      event.userId,
      event.entityType,
      event.entityId,
      event.action,
      { ...event.details, correlationId: event.correlationId },
      undefined,
    );
  }
}
