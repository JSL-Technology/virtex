import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { FixedAssetCategoriesService } from './fixed-asset-categories.service';
import { CreateFixedAssetCategoryDto, UpdateFixedAssetCategoryDto } from './dto/fixed-asset-category.dto';
import { ClassRevaluationDto, FixedAssetCategoriesQueryDto } from './dto/fixed-asset.dto';
import { FixedAssetEventsService } from './fixed-asset-events.service';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { AuthenticatedUser } from '../security/principal';
import { Idempotent } from '../shared/idempotency/idempotent.decorator';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * The company's categories of fixed assets (audit 2026-11-07, FINB-16): what an asset of each starts
 * with, and the tax category its tax book follows. Reading them is for whoever sees the register;
 * changing them, for whoever manages it.
 */
@InModule('contabilidad')
@Controller('fixed-assets/categories')
export class FixedAssetCategoriesController {
  constructor(
    private readonly categories: FixedAssetCategoriesService,
    private readonly events: FixedAssetEventsService,
  ) {}

  @Get()
  @HasPermission(PERMISSIONS.FIXED_ASSETS_VIEW)
  findAll(@Query() query: FixedAssetCategoriesQueryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.categories.findAll(user.organizationId, query.includeInactive === true);
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.FIXED_ASSETS_VIEW)
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.categories.findOne(id, user.organizationId);
  }

  @Post()
  @Idempotent()
  @HasPermission(PERMISSIONS.FIXED_ASSETS_MANAGE)
  create(@Body() dto: CreateFixedAssetCategoryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.categories.create(dto, user.organizationId);
  }

  @Patch(':id')
  @HasPermission(PERMISSIONS.FIXED_ASSETS_MANAGE)
  update(@Param('id', UuidParamPipe) id: string, @Body() dto: UpdateFixedAssetCategoryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.categories.update(id, dto, user.organizationId);
  }

  @Delete(':id')
  @HasPermission(PERMISSIONS.FIXED_ASSETS_MANAGE)
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.categories.remove(id, user.organizationId);
  }

  /** The class's assets in use, as its revaluation lists them: the whole class is revalued (IAS 16.36). */
  @Get(':id/revaluation')
  @HasPermission(PERMISSIONS.FIXED_ASSETS_VIEW)
  revaluationMembers(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.events.classMembers(id, user.organizationId);
  }

  /** What revaluing the class would record, asset by asset, without recording it. */
  @Post(':id/revaluation/preview')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.FIXED_ASSETS_MANAGE)
  previewRevaluation(@Param('id', UuidParamPipe) id: string, @Body() dto: ClassRevaluationDto, @CurrentUser() user: AuthenticatedUser) {
    return this.events.previewClass(id, dto, user.organizationId);
  }

  /** Revalue every asset of the class in use at its fair value, on one day: all of them or none. */
  @Post(':id/revaluation')
  @Idempotent()
  @HasPermission(PERMISSIONS.FIXED_ASSETS_MANAGE)
  revalue(@Param('id', UuidParamPipe) id: string, @Body() dto: ClassRevaluationDto, @CurrentUser() user: AuthenticatedUser) {
    return this.events.revalueClass(id, dto, user.organizationId, user.id);
  }
}
