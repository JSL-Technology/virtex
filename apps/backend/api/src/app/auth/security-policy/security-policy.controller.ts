import { Body, Controller, Get, Patch } from '@nestjs/common';
import { CheckPermissions } from '../../security/decorators/check-permissions.decorator';
import { AuthenticatedOnly } from '../../security/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { InModule } from '../../shared/product-scope/product-scope';
import { IsOrganizationOwnerPolicy } from '../policies/is-organization-owner.policy';
import { SecurityPolicyService } from './security-policy.service';
import { UpdateSecuritySettingsDto } from './update-security-settings.dto';

/**
 * The organization's sign-in policy. Same routes as before (`/organizations/security-settings`);
 * the owner is now `auth`, which enforces it, and the data its own table (ARQ-03).
 */
@InModule('identidad')
@Controller('organizations/security-settings')
export class SecurityPolicyController {
  constructor(private readonly policy: SecurityPolicyService) {}

  /** Whether this tenant requires every member to hold a second factor. */
  @Get()
  @AuthenticatedOnly(
    'Any member may read whether their organization requires a second factor — it explains why ' +
    'they are being asked to enrol one, and it is not sensitive on its own.',
  )
  async get(@CurrentUser() user: AuthenticatedUser) {
    return { requireMfa: await this.policy.requiresMfa(user.organizationId) };
  }

  /**
   * Turn the organization-wide MFA requirement on or off. Ownership-gated: it is a tenant-wide
   * security decision, and turning it on interrupts the next sign-in of every member who has not
   * enrolled a second factor — `MfaEnrolmentGuard` holds their session to the enrolment path.
   */
  @Patch()
  @CheckPermissions(IsOrganizationOwnerPolicy)
  async update(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpdateSecuritySettingsDto) {
    return { requireMfa: await this.policy.setRequireMfa(user.organizationId, dto.requireMfa) };
  }
}
