import { Body, Controller, Get, HttpCode, HttpStatus, Param, PipeTransform, Post, Put, Query, UploadedFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequireStepUp, StepUpScope } from '../auth/contracts/step-up.contract';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ReceivesFile } from '../common/uploads/receives-upload.decorator';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { NotFoundError } from '../i18n/localized.exception';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { RequiresPlatformPermission } from '../security/decorators/platform-permission.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PLATFORM_PERMISSIONS } from '../security/platform-permissions';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';
import {
  ConfigureRegistrySourceDto,
  ConfigureTaxpayerRegistryDto,
  CorrectionsQueryDto,
  DecideNameDto,
  ProposeNameDto,
  ReceiveTaxpayerRegistryDto,
  RegistryDecisionDto,
} from './dto/taxpayer-registry.dto';
import { RegistryCollectorService } from './registry-collector.service';
import { RegistryLoadingService } from './registry-loading.service';
import { RegistryOperationsService } from './registry-operations.service';

/** A version's number. What cannot be one is no version, not a failure of the database. */
const VERSION_ID: PipeTransform<string, number> = {
  transform(value) {
    if (!/^[1-9]\d{0,8}$/.test(value)) throw new NotFoundError('taxpayer_registry.not_found');
    return Number(value);
  },
};

/**
 * The registries of taxpayers, for the platform's operators (ADR-0034).
 *
 * What a registry says reaches every company of its market, so running one is a platform right that
 * no company's role can hold. Sending a file and looking at what it says take one right; letting a
 * held load through, bringing a version back and turning the registry on take another, a fresh proof
 * of identity and —the database sees to it— somebody else than whoever sent the file.
 */
@ApiTags('Taxpayer registries')
@ApiBearerAuth()
@InModule('configuracion')
@Controller('taxpayer-registries')
export class TaxpayerRegistriesController {
  constructor(
    private readonly operations: RegistryOperationsService,
    private readonly loading: RegistryLoadingService,
    private readonly collector: RegistryCollectorService,
  ) {}

  @Get()
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  @ApiOperation({ summary: 'Cada padrón: qué versión rige, de cuándo es, qué se está cargando y qué espera una decisión.' })
  all() {
    return this.operations.all();
  }

  @Get(':country')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  one(@Param('country') country: string) {
    return this.operations.one(country);
  }

  @Put(':country/settings')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_APPROVE)
  @RequireStepUp(StepUpScope.DECIDE_REFERENCE_DATA)
  @ApiOperation({ summary: 'Pone el padrón a responder a las empresas, o en observación, y ajusta sus límites y plazos.' })
  configure(@Param('country') country: string, @Body() dto: ConfigureTaxpayerRegistryDto, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.configure(country, dto, user.id);
  }

  @Put(':country/sources/:source')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  @ApiOperation({ summary: 'Enciende o apaga la descarga automática de uno de los archivos que publica la autoridad.' })
  async configureSource(@Param('country') country: string, @Param('source') source: string, @Body() dto: ConfigureRegistrySourceDto, @CurrentUser() user: AuthenticatedUser) {
    await this.collector.configure(country, source, dto.enabled, user.id);
    return this.operations.one(country);
  }

  @Post(':country/collection')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  @Throttle({ default: { limit: 6, ttl: 3_600_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Busca ahora el archivo donde lo publica la autoridad.' })
  async collect(@Param('country') country: string) {
    await this.collector.collectNow(country);
    return this.operations.one(country);
  }

  @Get(':country/versions')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  versions(@Param('country') country: string, @Query() query: PaginationQueryDto) {
    return this.operations.versionsOf(country, query.page, query.pageSize);
  }

  @Post(':country/versions')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  @Throttle({ default: { limit: 10, ttl: 3_600_000 } })
  @ReceivesFile('file', 'taxpayerRegistry')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Recibe el archivo que publica la autoridad. Se lee y se compara en segundo plano.' })
  async receive(
    @Param('country') country: string,
    @UploadedFile() file: InspectedFile<'taxpayerRegistry'>,
    @Body() dto: ReceiveTaxpayerRegistryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.operations.version(country, await this.loading.receive(country, file, dto.publishedOn, user.id));
  }

  @Get(':country/versions/:id')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  version(@Param('country') country: string, @Param('id', VERSION_ID) id: number) {
    return this.operations.version(country, id);
  }

  @Post(':country/versions/:id/release')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_APPROVE)
  @RequireStepUp(StepUpScope.DECIDE_REFERENCE_DATA)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Deja entrar en vigor una versión retenida. No puede hacerlo quien la subió.' })
  async release(@Param('country') country: string, @Param('id', VERSION_ID) id: number, @Body() dto: RegistryDecisionDto, @CurrentUser() user: AuthenticatedUser) {
    await this.loading.release(country, id, dto.reason, user.id);
    return this.operations.version(country, id);
  }

  @Post(':country/versions/:id/discard')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Descarta una versión retenida: nunca rigió ni regirá.' })
  async discard(@Param('country') country: string, @Param('id', VERSION_ID) id: number, @Body() dto: RegistryDecisionDto, @CurrentUser() user: AuthenticatedUser) {
    await this.loading.discard(country, id, dto.reason, user.id);
    return this.operations.version(country, id);
  }

  @Post(':country/versions/:id/restore')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_APPROVE)
  @RequireStepUp(StepUpScope.DECIDE_REFERENCE_DATA)
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Trae de vuelta una versión que ya rigió, desde su archivo original.' })
  async restore(@Param('country') country: string, @Param('id', VERSION_ID) id: number, @Body() dto: RegistryDecisionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.version(country, await this.loading.restore(country, id, dto.reason, user.id));
  }

  @Get(':country/taxpayers/:taxId')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  @ApiOperation({ summary: 'Un contribuyente con todo lo que el padrón dijo antes de él. Consultar a una persona queda registrado.' })
  taxpayer(@Param('country') country: string, @Param('taxId') taxId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.taxpayer(country, taxId, user.id);
  }

  @Get(':country/doubtful-names')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  doubtful(@Param('country') country: string, @Query() query: PaginationQueryDto) {
    return this.operations.doubtful(country, query.page, query.pageSize);
  }

  @Get(':country/corrections')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  corrections(@Param('country') country: string, @Query() query: CorrectionsQueryDto) {
    return this.operations.correctionsOf(country, query.status, query.page, query.pageSize);
  }

  @Post(':country/corrections')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  @ApiOperation({ summary: 'Propone el nombre correcto de un contribuyente. No vale hasta que otra persona lo aprueba.' })
  propose(@Param('country') country: string, @Body() dto: ProposeNameDto, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.proposeName(country, dto.taxId, dto.name, dto.reason, user.id);
  }

  @Post(':country/corrections/:id/decision')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequiresPlatformPermission(PLATFORM_PERMISSIONS.REFERENCE_DATA_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Aprueba, rechaza o retira una corrección. Aprobarla no puede hacerlo quien la propuso.' })
  decide(@Param('country') country: string, @Param('id', UuidParamPipe) id: string, @Body() dto: DecideNameDto, @CurrentUser() user: AuthenticatedUser) {
    return this.operations.decideName(country, id, dto.decision, user.id);
  }
}
