import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import {
  DUPLICATE_DECISIONS,
  DUPLICATE_ENTITY_TYPES,
  DUPLICATE_STATUSES,
  DuplicateDecision,
  DuplicateEntityType,
  DuplicateStatus,
} from '@virtex/shared/types';
import { AuthenticatedOnly } from '../../security/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { UuidParamPipe } from '../../common/pipes/uuid-param.pipe';
import { ForbiddenError } from '../../i18n/localized.exception';
import { DataQualityService } from './data-quality.service';
import { InModule } from '../../shared/product-scope/product-scope';

export class DuplicateListQueryDto {
  @IsOptional()
  @IsIn(DUPLICATE_ENTITY_TYPES, { message: 'validation.constraints.is_in' })
  type?: DuplicateEntityType;

  @IsOptional()
  @IsIn(DUPLICATE_STATUSES, { message: 'validation.constraints.is_in' })
  status?: DuplicateStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'validation.constraints.is_int' })
  @Min(1, { message: 'validation.constraints.min|{"min":1}' })
  @Max(200, { message: 'validation.constraints.max|{"max":200}' })
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'validation.constraints.is_int' })
  @Min(0, { message: 'validation.constraints.min|{"min":0}' })
  offset?: number;
}

export class DuplicateDecisionDto {
  @IsIn(DUPLICATE_DECISIONS, { message: 'validation.constraints.is_in' })
  decision: DuplicateDecision;
}

/**
 * Master data › Data quality: probable duplicate customers, suppliers and products.
 *
 * One route for three record types, each guarded by its own permission: a person sees the types
 * they may read and decides on the types they may edit — checked in the service, per record type,
 * which a single route-level permission could not express.
 */
@ApiTags('AI')
@ApiBearerAuth()
@InModule('inteligencia')
@Controller('ai/data-quality')
@AuthenticatedOnly('Filtered per record type by that type’s own view and edit permissions, in DataQualityService.')
export class DataQualityController {
  constructor(private readonly quality: DataQualityService) {}

  @Get('duplicates')
  @ApiOperation({ summary: 'Probable duplicates of the record types this person may read.' })
  list(@CurrentUser() user: AuthenticatedUser, @Query() query: DuplicateListQueryDto) {
    return this.quality.list(user.organizationId, user, query);
  }

  @Post('duplicates/scan')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  @ApiOperation({ summary: 'Look for duplicates again now (also done every week).' })
  async scan(@CurrentUser() user: AuthenticatedUser) {
    // Looking again proposes pairs and retires others: it is for who decides on them, type by type.
    const types = this.quality.decidableTypes(user);
    if (!types.length) throw new ForbiddenError('ai.data_quality.cannot_decide');
    return this.quality.scan(user.organizationId, types);
  }

  @Post('duplicates/:id/decision')
  @HttpCode(HttpStatus.OK)
  decide(@Param('id', UuidParamPipe) id: string, @Body() dto: DuplicateDecisionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.quality.decide(user.organizationId, user, id, dto.decision);
  }
}
