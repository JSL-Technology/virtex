
import { Controller, Get, Post, Body, Patch, Param, Delete, Query, UseGuards, UploadedFile, HttpCode, HttpStatus, Ip } from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ReceivesFile } from '../common/uploads/receives-upload.decorator';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { ThrottlerGuard } from '@nestjs/throttler';
import { StorageService } from '../storage/storage.service';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';
import { StorageLinks } from '../storage/storage-links';
import { UsersService } from './users.service';
import { InviteUserDto } from './entities/user.entity/invite-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { RequestEmailChangeDto, ConfirmEmailChangeDto, AdminChangeEmailDto } from './dto/email-change.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { StepUp } from '../auth/decorators/step-up.decorator';
import { StepUpScope } from '../auth/enums/step-up-scope.enum';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { UserResponseDto } from '../auth/dto/user-response.dto';
import { plainToInstance } from 'class-transformer';
import { IsOrganizationOwner } from '../auth/policies/is-organization-owner.policy';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { ActionType, type ConnectedMembers, UserStatus } from '@virtex/shared/types';
import { JobTitle } from './enums/job-title.enum';
import { ListUsersQueryDto } from './dto/list-users-query.dto';
import { AuditTrailService } from '../audit/audit.service';
import { BadRequestError } from '../i18n/localized.exception';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { InModule } from '../shared/product-scope/product-scope';
import { EventsGateway } from '../websockets/events.gateway';

@ApiTags('Users')
@InModule('identidad')
@Controller('users')
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly storageService: StorageService,
    private readonly reclaimer: StorageReclaimer,
    private readonly storageLinks: StorageLinks,
    private readonly auditTrailService: AuditTrailService,
    private readonly eventsGateway: EventsGateway,
  ) {}

  @Get('job-titles')
  @AuthenticatedOnly(
    'Returns the fixed list of job titles the product defines (an enum in code): no tenant data and ' +
    'no other user is read, so any signed-in user filling in a profile may see it.',
  )
  @ApiOperation({ summary: 'Get list of available job titles' })
  getJobTitles() {
    return Object.values(JobTitle);
  }

  @Post('invite')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_USERS)
  @HasPermission(PERMISSIONS.USERS_CREATE)
  @ApiOperation({ summary: 'Invite a new user to the organization' })
  async inviteUser(
    @Body() inviteUserDto: InviteUserDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const newUser = await this.usersService.inviteUser(
      inviteUserDto,
      user.organizationId,
      user,
    );
    return plainToInstance(UserResponseDto, newUser, { excludeExtraneousValues: true });
  }

  @Post(':id/resend-invitation')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_USERS)
  @HasPermission(PERMISSIONS.USERS_CREATE)
  @ApiOperation({ summary: 'Send a pending member a new invitation link' })
  resendInvitation(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.usersService.resendInvitation(id, user.organizationId, user);
  }

  @Get()
  @HasPermission(PERMISSIONS.USERS_VIEW)
  @ApiOperation({ summary: 'List users in organization' })
  async findAll(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListUsersQueryDto,
  ) {
    const { page, pageSize, search, status, sortColumn, sortDirection } = query;
    const { data, total } = await this.usersService.findAllByOrg(
      user.organizationId,
      {
        page,
        pageSize,
        searchTerm: search,
        statusFilter: status,
        sortColumn,
        sortDirection,
      },
    );

    return {
      data: plainToInstance(UserResponseDto, data, { excludeExtraneousValues: true }),
      total,
      page,
      pageSize,
    };
  }

  @Get('presence')
  @HasPermission(PERMISSIONS.USERS_VIEW)
  @ApiOperation({ summary: 'Who of the company has a window open right now' })
  async getPresence(@CurrentUser() user: AuthenticatedUser): Promise<ConnectedMembers> {
    return { connected: await this.eventsGateway.connectedMembers(user.organizationId) };
  }

  @Get('profile')
  @AuthenticatedOnly(
    'Acts on the caller\'s own profile. Editing SOMEBODY ELSE\'s user record is PATCH /users/:id,\n' +
    'which declares USERS_EDIT.',
  )
  @ApiOperation({ summary: 'Get current user profile' })
  async getProfile(@CurrentUser() user: AuthenticatedUser) {
    // Scoped to the tenant the request is acting in: a person who works for two customers must
    // not see, in their own profile, the roles they hold at the other one.
    const fullUser = await this.usersService.findOne(user.id, user.organizationId);
    return plainToInstance(UserResponseDto, fullUser, { excludeExtraneousValues: true });
  }

  @Patch('profile')
  @AuthenticatedOnly(
    'Acts on the caller\'s own profile. Editing SOMEBODY ELSE\'s user record is PATCH /users/:id,\n' +
    'which declares USERS_EDIT.',
  )
  @ApiOperation({ summary: 'Update current user profile' })
  async updateProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() updateProfileDto: UpdateProfileDto,
  ) {
    const updatedUser = await this.usersService.updateProfile(
      user.id,
      updateProfileDto,
      user.organizationId,
    );
    return plainToInstance(UserResponseDto, updatedUser, { excludeExtraneousValues: true });
  }

  // ------------------------------------------------------------------
  // H-01 FIX: Secure email-change flow (step-up + confirmation token)
  // ------------------------------------------------------------------

  @Post('profile/email-change/request')
  @AuthenticatedOnly(
    'Acts on the caller\'s own profile. Editing SOMEBODY ELSE\'s user record is PATCH /users/:id,\n' +
    'which declares USERS_EDIT.',
  )
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.CHANGE_EMAIL)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Request an email change — requires current password as step-up' })
  async requestEmailChange(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestEmailChangeDto,
    @Ip() ip: string
  ) {
    try {
      // StepUpGuard has already re-verified this caller's identity with the strongest factor their
      // account holds, so the service does not demand a password as well. Passed as an explicit
      // argument; it used to be signalled by sending the literal string 'STEP_UP_VERIFIED' in the
      // password field, which is a backdoor for any caller that reaches the service without a guard.
      await this.usersService.requestEmailChange(user.id, dto, true);
      await this.auditTrailService.record(user.id, 'User', user.id, ActionType.UPDATE, { action: 'request-email-change', newEmail: dto.newEmail }, undefined, ip, user.organizationId);
      return { messageKey: 'users.if_details_correct_confirmation_link_has' };
    } catch (e) {
      await this.auditTrailService.record(user.id, 'User', user.id, ActionType.UPDATE, { action: 'request-email-change', newEmail: dto.newEmail, error: (e as Error).message }, undefined, ip, user.organizationId);
      throw e;
    }
  }

  @Post('profile/email-change/confirm')
  @AuthenticatedOnly(
    'Acts on the caller\'s own profile. Editing SOMEBODY ELSE\'s user record is PATCH /users/:id,\n' +
    'which declares USERS_EDIT.',
  )
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirm email change via token' })
  async confirmEmailChange(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmEmailChangeDto,
  ) {
    await this.usersService.confirmEmailChange(user.id, dto);
    return { messageKey: 'users.email_updated_your_session_has_invalidated' };
  }

  @Post('profile/avatar')
  @AuthenticatedOnly(
    'Acts on the caller\'s own profile. Editing SOMEBODY ELSE\'s user record is PATCH /users/:id,\n' +
    'which declares USERS_EDIT.',
  )
  @UseGuards(ThrottlerGuard)
  @ApiOperation({ summary: 'Upload avatar for current user' })
  // A photo, decoded and rewritten at 512 px before it is kept: no EXIF (a phone photo carries the
  // GPS position it was taken at), the rotation applied, and nothing that only claims to be an image.
  @ReceivesFile('file', 'avatar')
  async uploadAvatar(@CurrentUser() user: AuthenticatedUser, @UploadedFile() photo: InspectedFile<'avatar'>) {
    // Under the person's own prefix, and kept as a key: a URL stored here used to die with the
    // presigned signature, fifteen minutes after the upload.
    const stored = await this.storageService.upload(photo, user.id);
    let previousKey: string | null;
    try {
      ({ previousKey } = await this.usersService.replaceAvatar(user.id, stored.storageKey));
    } catch (error) {
      // Not recorded anywhere: nothing would ever delete it.
      await this.reclaimer.release([stored.storageKey], 'users.avatar_not_recorded');
      throw error;
    }
    // The photo it replaces is nobody's any more.
    if (previousKey) await this.reclaimer.release([previousKey], 'users.avatar_replaced');
    return { avatarUrl: this.storageLinks.objectUrl(stored.storageKey) };
  }

  @Delete('profile/avatar')
  @AuthenticatedOnly(
    'Acts on the caller\'s own profile only: it clears the avatar of the authenticated user and ' +
    'never of anyone else, exactly like uploading it above. Another user\'s record is PATCH /users/:id.',
  )
  @ApiOperation({ summary: 'Remove the current user\'s avatar' })
  async removeAvatar(@CurrentUser() user: AuthenticatedUser) {
    const updatedUser = await this.usersService.removeAvatar(user.id, user.organizationId);
    return { avatarUrl: updatedUser.avatarUrl ?? null };
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.USERS_VIEW)
  @ApiOperation({ summary: 'Get user by ID' })
  async findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    // H2 FIX: Scope query to current user's organization to prevent IDOR cross-tenant reads.
    const foundUser = await this.usersService.findOneByOrg(id, user.organizationId);
    return plainToInstance(UserResponseDto, foundUser, { excludeExtraneousValues: true });
  }

  @Patch(':id')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_USERS)
  @HasPermission(PERMISSIONS.USERS_EDIT)
  @ApiOperation({ summary: 'Update user (Admin)' })
  async update(
    @Param('id', UuidParamPipe) id: string,
    @Body() updateUserDto: UpdateUserDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const updatedUser = await this.usersService.updateUser(
      id,
      updateUserDto,
      user.organizationId,
      user as unknown as AuthenticatedUser,
    );
    return plainToInstance(UserResponseDto, updatedUser, { excludeExtraneousValues: true });
  }

  @Delete(':id')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.DELETE_ACCOUNT)
  // M-05 FIX: Permission + ABAC policy combined in a SINGLE metadata declaration so the
  // ownership policy is actually evaluated (previously @CheckPermissions was silently
  // overwritten by @HasPermission because both write the same 'permissions' metadata key).
  @HasPermission(PERMISSIONS.USERS_DELETE, IsOrganizationOwner)
  @ApiOperation({ summary: 'Remove user' })
  async remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser, @Ip() ip: string) {
    try {
      const result = await this.usersService.remove(id, user.organizationId, user);
      await this.auditTrailService.record(user.id, 'User', id, ActionType.DELETE, { action: 'delete-user' }, undefined, ip, user.organizationId);
      return result;
    } catch (e) {
      await this.auditTrailService.record(user.id, 'User', id, ActionType.DELETE, { action: 'delete-user', error: (e as Error).message }, undefined, ip, user.organizationId);
      throw e;
    }
  }

  @Patch(':id/status')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_USER_STATUS)
  @HasPermission(PERMISSIONS.USERS_MANAGE_STATUS)
  async updateStatus(
      @Param('id', UuidParamPipe) id: string,
      @Body() dto: UpdateUserStatusDto,
      @CurrentUser() user: AuthenticatedUser
  ) {
      // H-08 FIX: Prevent self-block to avoid accidental lock-out of the last admin.
      if (dto.status === UserStatus.BLOCKED && id === user.id) {
          throw new BadRequestError('users.you_cannot_block_your_own_account');
      }
      const updatedUser = await this.usersService.updateUserStatus(id, dto.status, user.organizationId, user);
      return plainToInstance(UserResponseDto, updatedUser, { excludeExtraneousValues: true });
  }

  @Post(':id/reset-password')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_USER_CREDENTIALS)
  @HasPermission(PERMISSIONS.USERS_PASSWORD_RESET)
  async resetPassword(
      @Param('id', UuidParamPipe) id: string,
      @CurrentUser() user: AuthenticatedUser
  ) {
      await this.usersService.resetPassword(id, user.organizationId, user);
      return { messageKey: 'users.password_reset_email_sent' };
  }

  // H5 FIX: Validate target user belongs to the requester's organization before returning
  // audit events, preventing cross-tenant IDOR.
  @Get(':id/activity')
  @HasPermission(PERMISSIONS.USERS_VIEW)
  // H-11 FIX: Scope the activity log query to the caller's organization to prevent a
  // privileged user from reading another tenant's activity via a cross-org userId
  // (OWASP API1 BOLA; CWE-639). findOneByOrg also verifies the target belongs to the org.
  async getActivityLog(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
      await this.usersService.findOneByOrg(id, user.organizationId);
      return this.usersService.getActivityLog(id, user.organizationId);
  }

  @Post(':id/force-logout')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_USER_CREDENTIALS)
  @HasPermission(PERMISSIONS.USERS_FORCE_LOGOUT)
  async forceLogout(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
      return this.usersService.forceLogout(id, user.organizationId, user);
  }

  @Post(':id/email-change')
  @HttpCode(HttpStatus.OK)
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_USER_CREDENTIALS)
  // L-08 FIX: use the catalog constant ('users:edit') — the previous 'users.edit' string
  // did not exist in PERMISSIONS and only ever passed for wildcard admins.
  @HasPermission(PERMISSIONS.USERS_EDIT)
  @ApiOperation({ summary: 'Admin: change user email with session invalidation' })
  async adminChangeEmail(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: AdminChangeEmailDto,
    @CurrentUser() user: AuthenticatedUser,
    @Ip() ip: string,
  ) {
    await this.usersService.adminChangeEmail(id, dto.email, user.organizationId, user);
    await this.auditTrailService.record(
      user.id, 'User', id, ActionType.UPDATE,
      { action: 'admin-change-email' }, undefined, ip, user.organizationId,
    );
    return { messageKey: 'users.email_updated_user_session_has_invalidated' };
  }

  @Post(':id/block-and-logout')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_USER_STATUS)
  @HasPermission(PERMISSIONS.USERS_MANAGE_STATUS)
  async blockAndLogout(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
      return this.usersService.blockAndLogout(id, user.organizationId, user);
  }
}
