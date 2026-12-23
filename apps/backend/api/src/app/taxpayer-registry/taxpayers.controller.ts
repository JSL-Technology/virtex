import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseEnumPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { hasPermission } from '@virtex/shared/util-auth';
import { RequireStepUp, StepUpScope } from '../auth/contracts/step-up.contract';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { TAXPAYER_SUBJECT_TYPES, TaxpayerSubjectRegistry, TaxpayerSubjectType } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { ForbiddenError, NotFoundError } from '../i18n/localized.exception';
import { taxpayerRegistryOf } from '../markets';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';
import { FindCompaniesQueryDto, LookUpTaxpayersDto, RegistryDecisionDto } from './dto/taxpayer-registry.dto';
import { CounterpartReviewService } from './counterpart-review.service';
import { IssuerStandingService } from './issuer-standing.service';
import { TaxpayerChecksService } from './taxpayer-checks.service';
import { TaxpayerRegistryService } from './taxpayer-registry.service';

const SUBJECT_TYPES = Object.fromEntries(TAXPAYER_SUBJECT_TYPES.map((type) => [type, type]));

/** Who may read what was answered about a document; for every other record, who may see the record. */
const DOCUMENT_PERMISSIONS: Partial<Record<TaxpayerSubjectType, string>> = {
  SALES_DOCUMENT: PERMISSIONS.INVOICES_VIEW,
  PURCHASE_DOCUMENT: PERMISSIONS.BILLS_VIEW,
};

/**
 * The registry of taxpayers as the companies ask it (ADR-0034): whoever types a number on a customer,
 * a bill or a sale learns whose it is and in what state.
 */
@ApiTags('Taxpayers')
@ApiBearerAuth()
@InModule('configuracion')
@Controller('taxpayers')
export class TaxpayersController {
  constructor(
    private readonly registry: TaxpayerRegistryService,
    private readonly checks: TaxpayerChecksService,
    private readonly subjects: TaxpayerSubjectRegistry,
    private readonly reviews: CounterpartReviewService,
  ) {}

  @Get('checks/:subjectType/:subjectId')
  @AuthenticatedOnly('The permission depends on the record asked about, and is checked against it in the handler.')
  @ApiOperation({ summary: 'Lo que el padrón respondió sobre un registro de la empresa, y cuándo.' })
  history(
    @Param('subjectType', new ParseEnumPipe(SUBJECT_TYPES)) subjectType: TaxpayerSubjectType,
    @Param('subjectId', UuidParamPipe) subjectId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const permission = DOCUMENT_PERMISSIONS[subjectType] ?? this.subjects.get(subjectType)?.permission;
    if (!permission || !hasPermission(user.permissions, [permission])) throw new ForbiddenError('taxpayer_registry.checks_not_yours');
    return this.checks.history(user.organizationId, subjectType, subjectId);
  }

  @Get('review/:subjectType')
  @AuthenticatedOnly('The permission depends on the kind of record asked about, and is checked against it in the handler.')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Los clientes o proveedores de la empresa que el padrón no da por activos, para revisarlos de una vez.' })
  review(@Param('subjectType', new ParseEnumPipe(SUBJECT_TYPES)) subjectType: TaxpayerSubjectType, @CurrentUser() user: AuthenticatedUser) {
    const subject = this.subjects.get(subjectType);
    if (!subject || !hasPermission(user.permissions, [subject.permission])) throw new ForbiddenError('taxpayer_registry.checks_not_yours');
    return this.reviews.review(user.organizationId, subject);
  }

  @Get(':country')
  @AuthenticatedOnly('The authority publishes this registry, the same for every company, and it holds none of their data; people’s names are withheld.')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Empresas del padrón por su nombre. Nunca personas.' })
  find(@Param('country') country: string, @Query() query: FindCompaniesQueryDto) {
    return this.registry.findCompanies(known(country), query.name);
  }

  @Get(':country/:taxId')
  @AuthenticatedOnly('The authority publishes this registry, the same for every company, and it holds none of their data; people’s names are withheld.')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Qué dice el padrón de un número: registrado, no aparece, no es válido o no hay padrón que consultar.' })
  lookup(@Param('country') country: string, @Param('taxId') taxId: string) {
    return this.registry.lookup(known(country), taxId.slice(0, 40));
  }

  /** The state of each number of a page of customers or bills, in one question. */
  @Post(':country/lookup')
  @AuthenticatedOnly('The authority publishes this registry, the same for every company, and it holds none of their data; people’s names are withheld.')
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  async lookupMany(@Param('country') country: string, @Body() dto: LookUpTaxpayersDto) {
    return Object.fromEntries(await this.registry.lookupMany(known(country), dto.taxIds));
  }
}

/** The company's own number, and what its state means for sending electronic documents. */
@ApiTags('Taxpayers')
@ApiBearerAuth()
@InModule('configuracion')
@Controller('issuer-standing')
export class IssuerStandingController {
  constructor(private readonly standing: IssuerStandingService) {}

  @Get()
  @AuthenticatedOnly('Whether the company may issue is what everyone who issues needs to know; it holds no figure of the company.')
  @ApiOperation({ summary: 'Si la empresa puede enviar comprobantes, según el estado de su propio número.' })
  read(@CurrentUser() user: AuthenticatedUser) {
    return this.standing.standingOf(user.organizationId);
  }

  @Post('override')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  @RequireStepUp(StepUpScope.OVERRIDE_ISSUER_STANDING)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Responde por enviar pese al estado del número propio: con motivo, por treinta días y solo mientras no cambie.' })
  override(@Body() dto: RegistryDecisionDto, @CurrentUser() user: AuthenticatedUser) {
    return this.standing.override(user.organizationId, user.id, dto.reason);
  }
}

/** A country whose registry the product reads; asking for any other is asking for nothing. */
function known(country: string): string {
  if (!taxpayerRegistryOf(country)) throw new NotFoundError('taxpayer_registry.no_registry_for_country', { country: country.slice(0, 2).toUpperCase() });
  return country.toUpperCase();
}
