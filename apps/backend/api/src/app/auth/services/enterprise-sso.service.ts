import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import { IdentityProvider } from '../entities/identity-provider.entity';
import { OrganizationDomain } from '../../organizations/entities/organization-domain.entity';
import { User, UserStatus } from '../../users/entities/user.entity/user.entity';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { Role } from '../../roles/entities/role.entity';
import { SocialUser } from '../interfaces/social-user.interface';
import { OidcClientConfig, OidcProviderService } from './oidc-provider.service';
import { SecretEncryptionService } from './secret-encryption.service';
import { isPlatformPermission } from '../../security/platform-permissions';
import { TokenService } from './token.service';
import { UsersService } from '../../users/users.service';
import { AuditTrailService } from '../../audit/audit.service';
import { ActionType } from '../../audit/entities/audit-log.entity';
import { BadRequestError, NotFoundError, UnauthorizedError } from '../../i18n/localized.exception';
import { InjectTenantRepository, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Enterprise SSO (Phase 2): vendor-neutral, per-tenant OIDC. The flow mirrors the social
 * login handshake (same OauthStateService + OidcProviderService) but the client config comes
 * from a per-organization IdentityProvider record instead of environment variables.
 *
 * The app's IAM stays the source of truth: the IdP verifies the email once, then this
 * service maps/provisions the user inside the resolved organization and issues the app's own
 * JWT session via TokenService.
 */
@Injectable()
export class EnterpriseSsoService {
  private readonly logger = new Logger(EnterpriseSsoService.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    @InjectTenantRepository(IdentityProvider)
    private readonly idpRepository: Repository<IdentityProvider>,
    @InjectTenantRepository(OrganizationDomain)
    private readonly domainRepository: Repository<OrganizationDomain>,
    @InjectTenantRepository(Role)
    private readonly roleRepository: Repository<Role>,
    private readonly oidcProviderService: OidcProviderService,
    private readonly secretEncryption: SecretEncryptionService,
    private readonly tokenService: TokenService,
    private readonly usersService: UsersService,
    private readonly auditService: AuditTrailService,
    private readonly configService: ConfigService,
  ) {}

  private hashPii(value: string): string {
    return crypto.createHash('sha256').update((value || '').toLowerCase().trim()).digest('hex').slice(0, 12);
  }

  /** Extract and normalize the domain part of an email address. */
  getDomainFromEmail(email: string): string | null {
    const at = email.lastIndexOf('@');
    if (at < 0) return null;
    const domain = email.slice(at + 1).trim().toLowerCase();
    return domain || null;
  }

  /**
   * Home Realm Discovery: given an email, find the enabled enterprise IdP whose organization
   * owns the (verified) email domain. Returns null when there is no SSO connection — the
   * caller then falls back to normal login. Intentionally does not reveal whether the domain
   * exists to avoid tenant enumeration.
   */
  /**
   * Home Realm Discovery: the enabled IdP of the organization that has VERIFIED this address's
   * domain, if any.
   *
   * Runs before sign-in, with no tenant. The verified claim is visible through the read-only
   * `sso_routing` policy (see migration `SsoDomainClaims1789007500000`); the IdP itself stays
   * under tenant isolation and is read in its organization's context. Both used to be read with
   * no context at all, which under the production role found nothing: enterprise SSO could not
   * be discovered.
   */
  async discoverByEmail(
    email: string,
  ): Promise<{ idpId: string; idpName: string; organizationId: string } | null> {
    const domain = this.getDomainFromEmail(email);
    if (!domain) return null;

    // tenant-scope-guard-allow: Home Realm Discovery is BY domain, across tenants, before sign-in;
    // only verified claims are visible to it (`sso_routing`).
    const orgDomain = await this.domainRepository.findOne({
      where: { domain, verified: true },
    });
    if (!orgDomain) return null;

    const idp = await this.db.run(orgDomain.organizationId, () =>
      this.idpRepository.findOne({
        where: { organizationId: orgDomain.organizationId, enabled: true },
      }),
    );
    if (!idp) return null;

    return { idpId: idp.id, idpName: idp.name, organizationId: idp.organizationId };
  }

  /**
   * An enabled IdP of a given organization. The organization comes from a verified domain, the
   * discovery start URL, or the signed OAuth transaction — never from the IdP id alone, which is
   * not enough to read a tenant-isolated row.
   */
  async getEnabledIdpOrThrow(idpId: string, organizationId: string): Promise<IdentityProvider> {
    const idp = organizationId
      ? await this.db.run(organizationId, () =>
          this.idpRepository.findOne({ where: { id: idpId, organizationId, enabled: true } }),
        )
      : null;
    if (!idp) {
      throw new NotFoundError('auth.sso_connection_not_found_or_disabled');
    }
    return idp;
  }

  /** Build the shared OIDC client config from a stored IdP record (decrypting the secret). */
  buildConfig(idp: IdentityProvider): OidcClientConfig {
    const apiBase = this.configService.get<string>('API_PUBLIC_URL', 'http://localhost:3000/api/v1');
    return {
      key: `sso:${idp.id}`,
      issuerUrl: idp.issuerUrl,
      clientId: idp.clientId,
      clientSecret: this.secretEncryption.decrypt(idp.clientSecretEncrypted),
      redirectUri: `${apiBase.replace(/\/$/, '')}/auth/sso/${idp.id}/callback`,
      scope: (idp.scopes?.length ? idp.scopes : ['openid', 'email', 'profile']).join(' '),
      issuerValidation: 'exact',
    };
  }

  /**
   * Complete an SSO callback: validate the IdP assertion, enforce that the email domain
   * belongs to the IdP's organization, then log in an existing user or JIT-provision a new
   * one inside that organization, and issue the app's own session tokens.
   */
  async loginOrProvision(
    idp: IdentityProvider,
    socialUser: SocialUser,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<{ user: User; tokens?: any; secondFactorRequired?: boolean }> {
    // The IdP must assert a verified email; otherwise account takeover is possible.
    if (!socialUser.emailVerified) {
      throw new UnauthorizedError('auth.identity_provider_did_not_verify_email_address');
    }

    // Defense in depth: the email domain must be a verified domain of the IdP's organization.
    const domain = this.getDomainFromEmail(socialUser.email);
    const orgDomain = domain
      ? await this.domainRepository.findOne({
          where: { domain, organizationId: idp.organizationId, verified: true },
        })
      : null;
    if (!orgDomain) {
      throw new UnauthorizedError('auth.email_domain_not_authorized_for_this_sso');
    }

    let user = await this.usersService.findUserForAuth(socialUser.email);

    if (user) {
      // Never let an SSO login cross tenant boundaries.
      if (user.organizationId !== idp.organizationId) {
        throw new UnauthorizedError('auth.this_account_belongs_different_organization');
      }
      if (user.status !== UserStatus.ACTIVE) {
        throw new UnauthorizedError('auth.user_inactive_or_blocked');
      }
    } else {
      user = await this.provisionUser(idp, socialUser);
    }

    await this.auditService.record(
      user.id,
      'User',
      user.id,
      ActionType.LOGIN,
      {
        emailHash: this.hashPii(user.email),
        provider: 'sso',
        idpId: idp.id,
        ipHash: ipAddress ? this.hashPii(ipAddress) : undefined,
        uaHash: userAgent ? this.hashPii(userAgent) : undefined,
      },
      undefined,
    );

    // The account's own second factor is owed on top of the IdP's, exactly as for a password.
    if (user.security?.isTwoFactorEnabled) {
      return { user, secondFactorRequired: true };
    }
    const tokens = await this.tokenService.generateAuthResponse(user, {}, ipAddress, userAgent);
    return { user, tokens };
  }

  /** JIT provisioning: create the user inside the IdP's organization with a default role. */
  private async provisionUser(idp: IdentityProvider, socialUser: SocialUser): Promise<User> {
    // One transaction in the IdP's company: the user, its security row and its role either all
    // exist or none do, and the policies see the company the account is being created in — the
    // default role among them: a company's roles are read in the company (AUDIT-008), and outside
    // it this found none and refused every provisioning.
    await this.db.within(idp.organizationId, () =>
      this.db.transaction(async (manager) => {
        const role = await this.resolveDefaultRole(idp);
        const security = manager.create(UserSecurity, {
          passwordHash: null, // SSO users have no local password.
          failedLoginAttempts: 0,
          lockoutUntil: null,
        });

        const user = manager.create(User, {
          firstName: socialUser.firstName || socialUser.email.split('@')[0],
          lastName: socialUser.lastName || '',
          email: socialUser.email,
          authProvider: 'sso',
          authProviderId: socialUser.providerId,
          avatarUrl: socialUser.picture,
          isEmailVerified: true,
          organizationId: idp.organizationId,
          // role-assignment-allow: there is no actor here — the IdP is provisioning an account, not
          // a person delegating rights. The equivalent control is `resolveDefaultRole`, which
          // refuses any role carrying a wildcard or a platform permission and fails rather than
          // falling back to whatever is first; and `defaultRoleId`, when configured, went through
          // `assertCanAssignRoleById` at the moment it was set.
          roles: [role],
          status: UserStatus.ACTIVE,
          security,
        });
        // identity-writes-allow: JIT provisioning creates the identity; it has no roles anywhere else.
        await manager.save(user);
      }),
    );

    // Reload through the auth path so org/roles/security relations are populated for token issuance.
    const fullUser = await this.usersService.findUserForAuth(socialUser.email);
    if (!fullUser) {
      throw new BadRequestError('auth.newly_created_user_could_not_loaded');
    }
    this.logger.log(`JIT-provisioned SSO user ${this.hashPii(socialUser.email)} in org ${idp.organizationId}`);
    return fullUser;
  }

  /**
   * The role a JIT-provisioned SSO user is created with.
   *
   * ## What this used to be, and why it was an escalation
   *
   * ```ts
   * const nonAdmin = roles.find((r) => !/admin/i.test(r.name));
   * return nonAdmin ?? roles[0];
   * ```
   *
   * Two separate defects, and the second is worse than the first.
   *
   * The comment above it said "preferring the least-privileged one" and the code compared no
   * privileges at all: it took the FIRST row of a query with no `ORDER BY` whose NAME did not
   * contain "admin". Tenants name roles whatever they like — `RolesService` allows it, and this
   * very module's `ImpersonationService` documents the same anti-pattern being removed from there
   * after it produced "a full privilege escalation". A role called "Dirección General" or
   * "Gerente" carrying `'*'` passes that regular expression.
   *
   * And `?? roles[0]`: when every role in the tenant happened to match `/admin/i`, the fallback
   * for "I could not find a safe role" was "use whichever came back first" — which may be the
   * ADMINISTRATOR role itself. The failure mode of the safety check was to hand out the thing it
   * was checking for.
   *
   * ## What it is now
   *
   * Privileges decide, names are irrelevant, and there is no fallback. Any role carrying `'*'`, a
   * prefix wildcard, or a platform permission is excluded outright; among what remains the one
   * with the fewest permissions wins, with the name as a tie-break only so the choice is stable
   * across boots. If nothing qualifies, provisioning FAILS: refusing to create an account is a
   * recoverable inconvenience, creating it with the wrong rights is not.
   */
  private async resolveDefaultRole(idp: IdentityProvider): Promise<Role> {
    if (idp.defaultRoleId) {
      const role = await this.roleRepository.findOne({
        where: { id: idp.defaultRoleId, organizationId: idp.organizationId },
      });
      // A configured role is still checked: it was validated when it was set, but the role's
      // permissions can have been edited since, and this is the moment it is actually used.
      if (role && EnterpriseSsoService.isSafeDefaultRole(role)) return role;
      this.logger.warn(
        { event: 'sso_default_role_unusable', idpId: idp.id, roleId: idp.defaultRoleId },
        `IdP ${idp.id} defaultRoleId is missing or too privileged to auto-assign; selecting by permissions.`,
      );
    }

    const roles = await this.roleRepository.find({ where: { organizationId: idp.organizationId } });
    if (!roles.length) {
      throw new BadRequestError('auth.organization_has_no_roles_assign_sso_users');
    }

    const candidates = roles.filter((role) => EnterpriseSsoService.isSafeDefaultRole(role));
    if (!candidates.length) {
      // No `?? roles[0]`. Every role in this tenant is privileged enough that handing it to an
      // account created automatically, from an email domain, would be an escalation.
      this.logger.error(
        { event: 'sso_no_safe_default_role', idpId: idp.id, organizationId: idp.organizationId },
        '[SECURITY] Refusing to JIT-provision: no sufficiently unprivileged role exists in this organization',
      );
      throw new BadRequestError('auth.organization_has_no_safe_default_role_sso');
    }

    // Fewest permissions wins; name breaks ties so the selection does not depend on row order.
    return candidates.sort(
      (a, b) =>
        (a.permissions?.length ?? 0) - (b.permissions?.length ?? 0) ||
        a.name.localeCompare(b.name),
    )[0];
  }

  /**
   * Whether a role may be handed to an account created automatically.
   *
   * By permissions only. A wildcard of any kind is refused — `'*'` grants everything, and a prefix
   * wildcard such as `users:*` grants an open-ended set that can grow when a permission is added
   * to that namespace later. A platform permission is refused because it reaches outside the
   * tenant entirely.
   */
  private static isSafeDefaultRole(role: Role): boolean {
    const permissions = role.permissions ?? [];
    return !permissions.some(
      (permission) => permission.endsWith('*') || isPlatformPermission(permission),
    );
  }
}
