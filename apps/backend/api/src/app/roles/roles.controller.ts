import { Controller, Get, Post, Body, Patch, Param, Delete, UseGuards } from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { RolesService } from './roles.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { CsrfGuard } from '../auth/guards/csrf.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { StepUp } from '../auth/decorators/step-up.decorator';
import { StepUpScope } from '../auth/enums/step-up-scope.enum';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { buildPermissionCatalogue } from './permission-catalogue';
import { InModule } from '../shared/product-scope/product-scope';

// Every role mutation rewrites the authorization graph, so all of them require
// PermissionsGuard + CsrfGuard + a fresh step-up proof scoped to MANAGE_ROLES.
// Without this, any authenticated user could escalate privileges by creating/editing roles.
@InModule('identidad')
@Controller('roles')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  /**
   * The permission list, grouped and named.
   *
   * This returned the raw slugs and the roles screen built its own labels by splitting on the
   * colon — so an administrator deciding who may reverse a journal entry saw a group called
   * "Journal_entries" and a checkbox called "view". The catalogue names both, through keys the
   * client translates, and keeps the slug as the value it stores.
   */
  @Get('available-permissions')
  @HasPermission(PERMISSIONS.ROLES_VIEW)
  getAvailablePermissions() {
    return buildPermissionCatalogue();
  }

  @Post()
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_ROLES)
  @HasPermission(PERMISSIONS.ROLES_CREATE)
  create(@Body() createRoleDto: CreateRoleDto, @CurrentUser() user: AuthenticatedUser) {
    return this.rolesService.create(createRoleDto, user.organizationId, user);
  }

  // H2 FIX: Pass actor so assertAssignablePermissions validates the cloner cannot escalate
  // by copying permissions they don't hold.
  @Post('clone/:id')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_ROLES)
  @HasPermission(PERMISSIONS.ROLES_CREATE)
  clone(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.rolesService.cloneRole(id, user.organizationId, user);
  }

  @Get()
  @HasPermission(PERMISSIONS.ROLES_VIEW)
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.rolesService.findAllByOrg(user.organizationId);
  }

  @Patch(':id')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_ROLES)
  @HasPermission(PERMISSIONS.ROLES_EDIT)
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() updateRoleDto: UpdateRoleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.rolesService.update(id, updateRoleDto, user.organizationId, user);
  }

  @Delete(':id')
  @UseGuards(StepUpGuard)
  @StepUp(StepUpScope.MANAGE_ROLES)
  @HasPermission(PERMISSIONS.ROLES_DELETE)
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.rolesService.remove(id, user.organizationId);
  }
}
