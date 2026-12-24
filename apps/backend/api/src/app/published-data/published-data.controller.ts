import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequireStepUp, StepUpScope } from '../auth/contracts/step-up.contract';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ConflictError } from '../i18n/localized.exception';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { RequiresPlatformPermission } from '../security/decorators/platform-permission.decorator';
import { PLATFORM_PERMISSIONS } from '../security/platform-permissions';
import type { AuthenticatedUser } from '../security/principal';
import { InModule } from '../shared/product-scope/product-scope';
import { AdoptPublishedDataDto, CheckPublishedContentDto, ConfirmPublishedDataDto, ProposePublishedDataDto, PublishedDataDecisionDto } from './dto/published-data.dto';
import { PublicationWatchService } from './publication-watch.service';
import { PublishedDataOperations } from './published-data.operations';

/**
 * The facts authorities publish, for the platform's team (ADR-0035). Looking at them and proposing
 * takes one right; deciding takes another, a fresh proof of identity and —the database sees to it—
 * somebody else than whoever proposed.
 */
@ApiTags('Published data')
@ApiBearerAuth()
@InModule('configuracion')
@AuthenticatedOnly('The platform tier decides: these facts belong to no company, so no company permission describes them.')
@RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
@Controller('platform/published-data')
export class PublishedDataController {
  constructor(
    private readonly operations: PublishedDataOperations,
    private readonly watch: PublicationWatchService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Cada conjunto de datos legales: qué rige, hasta cuándo alcanza y qué espera una decisión.' })
  all() {
    return this.operations.all();
  }

  @Get(':dataset')
  one(@Param('dataset') dataset: string) {
    return this.operations.one(dataset);
  }

  @Get(':dataset/versions')
  versions(@Param('dataset') dataset: string, @Query() query: PaginationQueryDto) {
    return this.operations.versionsOf(dataset, query.page, query.pageSize);
  }

  @Get(':dataset/versions/:id')
  @ApiOperation({ summary: 'Una versión con lo que cambia respecto a la que regía cuando se propuso.' })
  version(@Param('dataset') dataset: string, @Param('id', UuidParamPipe) id: string) {
    return this.operations.version(dataset, id);
  }

  @Post(':dataset/check')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revisa un contenido sin guardarlo: qué está mal y qué cambiaría.' })
  check(@Param('dataset') dataset: string, @Body() dto: CheckPublishedContentDto) {
    return this.operations.check(dataset, dto.content);
  }

  @Post(':dataset/versions')
  @ApiOperation({ summary: 'Propone una versión. Rige cuando otra persona la aprueba.' })
  propose(@Param('dataset') dataset: string, @Body() dto: ProposePublishedDataDto, @CurrentUser() user: AuthenticatedUser) {
    const { title, url, legalBasis, publishedOn } = dto.source;
    return this.operations.propose(
      dataset,
      { content: dto.content, source: { title, url: url ?? null, legalBasis: legalBasis ?? null, publishedOn: publishedOn ?? null }, note: dto.note ?? null },
      user.id,
    );
  }

  @Post(':dataset/versions/:id/adopt')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hace suya una lectura automática: pasa a ser propuesta de quien la toma.' })
  adopt(@Param('dataset') dataset: string, @Param('id', UuidParamPipe) id: string, @Body() dto: AdoptPublishedDataDto, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.adopt(dataset, id, dto.note ?? null, user.id);
  }

  @Post(':dataset/versions/:id/withdraw')
  @HttpCode(HttpStatus.OK)
  withdraw(@Param('dataset') dataset: string, @Param('id', UuidParamPipe) id: string, @Body() dto: PublishedDataDecisionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.withdraw(dataset, id, dto.reason, user.id);
  }

  @Post(':dataset/versions/:id/approve')
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_APPROVE)
  @RequireStepUp(StepUpScope.DECIDE_REFERENCE_DATA)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Pone una versión en vigor para todas las empresas. No puede hacerlo quien la propuso.' })
  approve(@Param('dataset') dataset: string, @Param('id', UuidParamPipe) id: string, @Body() dto: PublishedDataDecisionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.approve(dataset, id, dto.reason, user.id);
  }

  @Post(':dataset/versions/:id/reject')
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_APPROVE)
  @RequireStepUp(StepUpScope.DECIDE_REFERENCE_DATA)
  @HttpCode(HttpStatus.OK)
  reject(@Param('dataset') dataset: string, @Param('id', UuidParamPipe) id: string, @Body() dto: PublishedDataDecisionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.reject(dataset, id, dto.reason, user.id);
  }

  @Post(':dataset/confirm')
  @RequireStepUp(StepUpScope.DECIDE_REFERENCE_DATA)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deja constancia de que lo que rige sigue vigente en su fuente, y hasta cuándo vale esa revisión.' })
  confirm(@Param('dataset') dataset: string, @Body() dto: ConfirmPublishedDataDto, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.confirm(dataset, { versionId: dto.versionId ?? null, until: dto.until, sourceUrl: dto.sourceUrl ?? null, note: dto.note }, user.id);
  }

  @Post(':dataset/watch')
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mira ahora las publicaciones oficiales del conjunto.' })
  async lookNow(@Param('dataset') dataset: string) {
    if (!this.watch.mayLook) throw new ConflictError('published_data.reading_disabled_here');
    await this.watch.lookAt(dataset);
    return this.operations.one(dataset);
  }

  @Post(':dataset/watch/:source/seen')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Deja constancia de que alguien revisó lo nuevo de una publicación.' })
  seen(@Param('dataset') dataset: string, @Param('source') source: string, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.seen(dataset, source, user.id);
  }
}
