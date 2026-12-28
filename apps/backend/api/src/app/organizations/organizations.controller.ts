
import { Controller, Get, Body, Patch, UseGuards, Param, Post, Ip, Headers, Res, HttpCode, HttpStatus } from '@nestjs/common';
import { OrganizationsService } from './organizations.service';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CheckPermissions } from '../security/decorators/check-permissions.decorator';
import { IsOrganizationOwnerPolicy } from '../auth/policies/is-organization-owner.policy';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { OrganizationProfileResponseDto } from './dto/organization-profile-response.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';
import { UpdateSecuritySettingsDto } from './dto/update-security-settings.dto';
import { OrgSettingsService } from './services/org-settings.service';
import { CreateSubsidiaryDto, LinkSubsidiaryDto, UpdateSubsidiaryDto } from './dto/create-subsidiary.dto';
import { SubsidiaryResponseDto } from './dto/subsidiary-response.dto';
import type { OrganizationSubsidiary } from './entities/organization-subsidiary.entity';
import { plainToInstance } from 'class-transformer';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { StepUp } from '../auth/decorators/step-up.decorator';
import { StepUpScope } from '../auth/enums/step-up-scope.enum';
import type { HttpResponse as Response } from '../common/http/http.types';
import { MembershipService } from './services/membership.service';
import { SwitchOrganizationDto } from './dto/switch-organization.dto';
import { TokenService } from '../auth/services/token.service';
import { SessionSwitchPort } from '../auth/ports/session-switch.port';
import { CookieService } from '../auth/services/cookie.service';
import { UserProfilePort } from '../users/ports/user-profile.port';
import { UserResponseDto } from '../auth/dto/user-response.dto';
import { AllowInactiveSubscription } from '../saas/decorators/allow-inactive-subscription.decorator';
import { AllowUnavailableCompany } from '../shared/tenancy/allow-unavailable-company.decorator';
import { AuthenticatedUser } from '../security/principal';
import { ForbiddenError } from '../i18n/localized.exception';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';

@InModule('identidad')
@Controller('organizations')
export class OrganizationsController {
  constructor(
    private readonly organizationsService: OrganizationsService,
    private readonly membershipService: MembershipService,
    private readonly usersService: UserProfilePort,
    private readonly tokenService: TokenService,
    private readonly authService: SessionSwitchPort,
    private readonly cookieService: CookieService,
    private readonly orgSettingsService: OrgSettingsService,
  ) {}

  /**
   * The tenants the signed-in person can act in.
   *
   * `user_organizations` has existed since a migration long before this endpoint, holding whatever
   * a one-off backfill put there and read by exactly one query. Nothing wrote it, and nothing let
   * a user move between the rows it held — so a person working with two customers had to hold two
   * accounts, with two passwords and two sets of MFA factors.
   */
  // A person whose current tenant is suspended must still be able to see their other tenants and
  // move to one that is in good standing. Gating this on the suspended tenant's own subscription
  // would trap them there.
  @AllowInactiveSubscription()
  @AllowUnavailableCompany('The list of the person\'s companies is how they leave one that cannot be served for another.')
  @Get('memberships')
  @AuthenticatedOnly(
    'The tenants this person belongs to. It is the list they choose from before any tenant context\n' +
    'exists, so it cannot be gated by a permission granted inside one.',
  )
  async getMemberships(@CurrentUser() user: AuthenticatedUser) {
    return this.membershipService.listFor(user.id, user.organizationId);
  }

  /**
   * Switch the active tenant, re-issuing the session for it.
   *
   * The tenant lives in the access token, so switching means new tokens — it cannot be a client-
   * side preference, or the server would keep enforcing the old one. New tokens are issued in a
   * NEW session family rather than by mutating the current one, so revoking a session revokes what
   * it actually granted.
   *
   * Membership is re-checked here against the database, not against the token's claims: the token
   * was minted before this request and a membership can have been revoked since.
   */
  @AllowInactiveSubscription()
  @AllowUnavailableCompany('Switching is how a person leaves a company that cannot be served for one that can.')
  @Post('switch')
  @AuthenticatedOnly(
    'Moves the session to another tenant this person is already a member of. Membership is re-checked\n' +
    'against the database inside the handler; a permission would have to be granted per tenant to say\n' +
    'the same thing twice.',
  )
  @HttpCode(HttpStatus.OK)
  async switchOrganization(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SwitchOrganizationDto,
    @Res({ passthrough: true }) res: Response,
    @Ip() ip: string,
    @Headers('user-agent') userAgent: string,
  ) {
    // An impersonated session stays in the tenant it was authorised for; see ActiveTenantGuard.
    if (user.isImpersonating) {
      throw new ForbiddenError('organizations.you_do_not_have_access_organization');
    }

    if (!(await this.membershipService.isMember(user.id, dto.organizationId))) {
      // Same message whether the organization does not exist or the user is simply not a member,
      // so the endpoint cannot be used to enumerate tenants by id.
      throw new ForbiddenError('organizations.you_do_not_have_access_organization');
    }

    const fullUser = await this.usersService.findUserByIdForAuth(user.id);
    if (!fullUser) {
      throw new ForbiddenError('organizations.you_do_not_have_access_organization');
    }

    // The session being replaced. Switching tenant issues a NEW session family, so without
    // ending the old one every switch left an orphan row in "Active sessions" — a list the user
    // reads to spot intruders, filling up with their own abandoned sessions.
    const previousSessionId = user.sessionId;

    // "Remember me" is a property of the session, and it was dropped here: a thirty-day session
    // came back as a seven-day one, in the cookie and in the database row, every time somebody
    // changed organization. The refresh path goes to some length to preserve it across rotation;
    // this path threw it away.
    const rememberMe = await this.authService.isRememberedSession(previousSessionId);

    const { accessToken, refreshToken, user: safeUser } =
      await this.tokenService.generateAuthResponse(
        fullUser,
        { organizationId: dto.organizationId },
        ip,
        userAgent,
        rememberMe,
        { replaces: previousSessionId },
      );

    if (previousSessionId) {
      await this.authService.revokeSession(user.id, previousSessionId);
    }

    this.cookieService.setAuthCookies(res, accessToken, refreshToken, { userId: user.id, rememberMe });

    return {
      user: plainToInstance(UserResponseDto, safeUser, { excludeExtraneousValues: true }),
    };
  }

  @Get('profile')
  @AuthenticatedOnly(
    'The company header every screen renders — name, tax id, logo, base currency. Withholding it from\n' +
    'a member would leave the shell unable to draw itself. Editing it is PATCH /profile, which\n' +
    'requires organization ownership.',
  )
  async getProfile(@CurrentUser() user: AuthenticatedUser) {
    // Serialised, not returned raw. The entity carries the payment provider's customer and
    // subscription ids, which OrganizationResponseDto excludes on purpose — this endpoint handed
    // both to any authenticated member of the organization.
    const organization = await this.organizationsService.findOne(user.organizationId);
    // The profile shape, not the header: it carries the address and the rest of what signup
    // collected, which the header deliberately leaves out (QA A-02).
    return plainToInstance(OrganizationProfileResponseDto, organization, {
      excludeExtraneousValues: true,
    });
  }

  @Patch('profile')
  @CheckPermissions(IsOrganizationOwnerPolicy)
  async updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() updateOrganizationDto: UpdateOrganizationDto,
  ) {
    const updated = await this.organizationsService.update(user.organizationId, updateOrganizationDto);
    return plainToInstance(OrganizationProfileResponseDto, updated, { excludeExtraneousValues: true });
  }

  /**
   * Whether this tenant currently requires every member to hold a second factor.
   *
   * `OrganizationSettings.requireMfa` had no reader and no writer reachable through the API:
   * a security audit found the enforcement (`MfaEnrolmentGuard`) fully wired but the setting
   * itself permanently stuck at its `false` default, since nothing in the product could ever
   * turn it on. This and the PATCH below are that missing surface.
   */
  @Get('security-settings')
  @AuthenticatedOnly(
    'Any member may read whether their organization requires a second factor — it explains why ' +
    'they are being asked to enrol one, and it is not sensitive on its own.',
  )
  async getSecuritySettings(@CurrentUser() user: AuthenticatedUser) {
    return { requireMfa: await this.orgSettingsService.requiresMfa(user.organizationId) };
  }

  /**
   * Turn the organization-wide MFA requirement on or off.
   *
   * Ownership-gated, the same policy as `PATCH /profile`: this is a tenant-wide security
   * decision, not a per-user preference, and turning it on interrupts the next sign-in of every
   * member who has not already enrolled a second factor — deliberately, since `MfaEnrolmentGuard`
   * holds their session to the enrolment path rather than refusing it outright.
   */
  @Patch('security-settings')
  @CheckPermissions(IsOrganizationOwnerPolicy)
  async updateSecuritySettings(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateSecuritySettingsDto,
  ) {
    const settings = await this.orgSettingsService.update(user.organizationId, {
      requireMfa: dto.requireMfa,
    });
    return { requireMfa: settings.requireMfa };
  }

  @Get('subsidiaries')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  async getSubsidiaries(@CurrentUser() user: AuthenticatedUser): Promise<SubsidiaryResponseDto[]> {
    return subsidiaryResponse(await this.organizationsService.getSubsidiaries(user.organizationId));
  }

  /**
   * Create a subsidiary organization.
   *
   * This carried no authorization at all: any authenticated user could create organizations,
   * including a Member whose only permissions are `invoices:view` and `products:view`. Creating
   * legal entities under the tenant is an owner-level act, and it changes the consolidation
   * structure, so it takes the same ownership policy as editing the organization itself plus a
   * fresh proof of identity.
   */
  @Post('subsidiaries')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_ROLES)
  @CheckPermissions(IsOrganizationOwnerPolicy)
  async createSubsidiary(
    @CurrentUser() user: AuthenticatedUser,
    @Body() createSubsidiaryDto: CreateSubsidiaryDto,
  ): Promise<SubsidiaryResponseDto> {
    return subsidiaryResponse(
      await this.organizationsService.createSubsidiary(user.organizationId, createSubsidiaryDto, user.id),
    );
  }

  /**
   * Bring an existing organization under this one — an acquisition (FINB-35). Same guards as
   * creating one, and the service also requires that the caller administers the company linked.
   */
  @Post('subsidiaries/link')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_ROLES)
  @CheckPermissions(IsOrganizationOwnerPolicy)
  async linkSubsidiary(@CurrentUser() user: AuthenticatedUser, @Body() dto: LinkSubsidiaryDto): Promise<SubsidiaryResponseDto> {
    return subsidiaryResponse(await this.organizationsService.linkSubsidiary(user.organizationId, dto, user.id));
  }

  /** The same ownership policy and step-up as creating one: it changes the consolidation. */
  @Patch('subsidiaries/:subsidiaryId')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_ROLES)
  @CheckPermissions(IsOrganizationOwnerPolicy)
  async updateSubsidiary(
    @CurrentUser() user: AuthenticatedUser,
    @Param('subsidiaryId', UuidParamPipe) subsidiaryId: string,
    @Body() dto: UpdateSubsidiaryDto,
  ): Promise<SubsidiaryResponseDto> {
    return subsidiaryResponse(await this.organizationsService.updateSubsidiary(user.organizationId, subsidiaryId, dto));
  }
}

/** What is sent about the group's structure: the link and who the company is (`SubsidiaryResponseDto`). */
function subsidiaryResponse(links: OrganizationSubsidiary[]): SubsidiaryResponseDto[];
function subsidiaryResponse(link: OrganizationSubsidiary): SubsidiaryResponseDto;
function subsidiaryResponse(value: OrganizationSubsidiary | OrganizationSubsidiary[]): SubsidiaryResponseDto | SubsidiaryResponseDto[] {
  return plainToInstance(SubsidiaryResponseDto, value, { excludeExtraneousValues: true });
}
