import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import { DataSource, EntityManager } from 'typeorm';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { EntitySettingsStore } from '../../shared/settings/entity-settings.store';
import { booleanField } from '../../contracts/settings/settings-field-rules';
import { BadRequestError } from '../../i18n/localized.exception';
import { MfaPolicyPort } from '../ports/mfa-policy.port';
import { SecurityPolicy } from './security-policy.entity';

/**
 * The company's sign-in policy, owned by the module that enforces it (ARQ-03, ADR-0038).
 *
 * Deliberately NOT registered with the settings registry: the «Configuración» sections are edited
 * by whoever holds `settings:edit_company`, and requiring a second factor of everyone is the
 * owner's decision alone. The only writer is {@link setRequireMfa}, behind the owner policy.
 */
@Injectable()
export class SecurityPolicyService extends MfaPolicyPort {
  private readonly logger = new Logger(SecurityPolicyService.name);
  private readonly store: EntitySettingsStore<SecurityPolicy>;

  /** How long a tenant's MFA policy is served from the cache. Changing it evicts the entry. */
  private static readonly MFA_POLICY_TTL_MS = 60_000;

  constructor(
    private readonly dataSource: DataSource,
    @Optional() @Inject(CACHE_MANAGER) private readonly cache?: Cache,
  ) {
    super();
    this.store = new EntitySettingsStore(dataSource, {
      owner: 'auth',
      entity: SecurityPolicy,
      fields: { requireMfa: booleanField() },
    });
  }

  static mfaPolicyKey(organizationId: string): string {
    return `mfa_policy:${organizationId}`;
  }

  /**
   * Whether this tenant requires a second factor of every member.
   *
   * Read AS the tenant: `MfaEnrolmentGuard` asks before the request's tenant connection exists —
   * and at sign-in, before there is a tenant at all. Without a context the policy would hide the
   * row, the answer would be "not required", and connected as `virtex_app` the requirement would
   * never be enforced. A database error propagates: the guard treats it as "required".
   */
  async requiresMfa(organizationId: string): Promise<boolean> {
    const key = SecurityPolicyService.mfaPolicyKey(organizationId);
    try {
      const cached = await this.cache?.get<boolean>(key);
      if (typeof cached === 'boolean') return cached;
    } catch (error) {
      this.logger.warn(`MFA policy cache read failed: ${(error as Error).message}`);
    }

    const policy = await runAsTenantJob(this.dataSource, organizationId, () =>
      this.store.load(this.store.contextManager(), organizationId),
    );
    const required = policy.requireMfa === true;

    try {
      await this.cache?.set(key, required, SecurityPolicyService.MFA_POLICY_TTL_MS);
    } catch (error) {
      this.logger.warn(`MFA policy cache write failed: ${(error as Error).message}`);
    }
    return required;
  }

  /** Turn the requirement on or off. The next request of every member sees the new policy. */
  async setRequireMfa(organizationId: string, requireMfa: boolean, manager?: EntityManager): Promise<boolean> {
    const verdict = this.store.fields['requireMfa'].validate(requireMfa);
    if (!verdict.ok) throw new BadRequestError(verdict.key, { field: 'requireMfa' });
    await this.store.write(manager ?? this.store.contextManager(), organizationId, { requireMfa: verdict.value });
    await this.cache?.del(SecurityPolicyService.mfaPolicyKey(organizationId)).catch(() => undefined);
    return requireMfa;
  }
}
