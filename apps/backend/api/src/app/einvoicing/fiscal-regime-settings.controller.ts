import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { AuthenticatedUser } from '../security/principal';
import { FiscalRegimeSettingsService } from './services/fiscal-regime-settings.service';
import {
  RegisterFiscalRangeDto,
  SetFiscalEnvironmentDto,
  SetFiscalRangeActiveDto,
  UpsertFiscalRegimeSettingsDto,
  UpsertTransmissionSettingsDto,
} from './dto/fiscal-regime-settings.dto';
import { TransmissionConfigService } from './services/transmission-config.service';
import { ReconcileSubmissionDto } from './dto/reconcile-submission.dto';
import { AuthorityStatusService } from './services/authority-status.service';
import { FiscalSubmissionService, visibleSubmission } from './services/fiscal-submission.service';
import { RequireStepUp, StepUpScope } from '../auth/contracts/step-up.contract';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * The tenant's e-invoicing configuration and the number ranges their authority granted them — the
 * ranges of every market that numbers from one, the Dominican NCF included.
 *
 * ## Why this endpoint decides whether a market works at all
 *
 * The regimes are implemented, but a Chilean tenant cannot issue without a CAF, an Ecuadorean one
 * without an emission point, a Brazilian one without their IBGE codes. Until now the only way to
 * supply any of it was an `INSERT`. The product refused to issue — correctly — with no way out.
 *
 * ## What never comes back
 *
 * A range's secret. The CAF contains the RSA key that seals the taxpayer's folios and Colombia's
 * ClaveTécnica is what makes a CUFE theirs; either one, read back through an API, lets whoever
 * reads it issue fiscal documents in the taxpayer's name. So it goes in and is never returned —
 * `hasSecret` says whether one is on file, and replacing it means uploading a new one.
 */
@ApiTags('Facturación electrónica — Configuración')
@ApiBearerAuth()
@InModule('ventas')
@Controller('einvoicing/regime')
export class FiscalRegimeSettingsController {
  constructor(
    private readonly settings: FiscalRegimeSettingsService,
    private readonly transmission: TransmissionConfigService,
    private readonly submissions: FiscalSubmissionService,
    private readonly authority: AuthorityStatusService,
  ) {}

  /** The tenant's transmission channel, without the credential (FAC-EINV-04). */
  @Get('transmission')
  @HasPermission(PERMISSIONS.TAXES_VIEW)
  @ApiOperation({ summary: 'El canal de transmisión del contribuyente, sin la credencial.' })
  async transmissionSettings(@CurrentUser() user: AuthenticatedUser) {
    return this.transmission.view(user.organizationId, await this.settings.countryOf(user.organizationId));
  }

  /**
   * Save it. Re-authentication is required: whoever sets this credential files documents with
   * legal effect in the company's name. What waited for the configuration is retried at once.
   */
  @Put('transmission')
  @HasPermission(PERMISSIONS.TAXES_EDIT)
  @RequireStepUp(StepUpScope.MANAGE_FISCAL_CREDENTIALS)
  @ApiOperation({ summary: 'Guardar el canal de transmisión (la credencial se cifra y nunca se devuelve).' })
  async saveTransmission(@CurrentUser() user: AuthenticatedUser, @Body() dto: UpsertTransmissionSettingsDto) {
    const country = await this.settings.countryOf(user.organizationId);
    const view = await this.transmission.save(user.organizationId, country, dto);
    if (view.configured) await this.submissions.requeueNotConfigured(user.organizationId, country);
    return view;
  }

  /** Where an invoice's electronic document stands with the authority. */
  @Get('submissions/invoice/:invoiceId')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  @ApiOperation({ summary: 'El estado del documento electrónico de una factura ante la autoridad.' })
  async submissionForInvoice(@CurrentUser() user: AuthenticatedUser, @Param('invoiceId', UuidParamPipe) invoiceId: string) {
    const submission = await this.submissions.findByInvoice(invoiceId, user.organizationId);
    // The sealed payload and the raw response stay on the server: large, and not for the screen.
    return submission ? visibleSubmission(submission) : null;
  }

  /** Try again now: transmit a pending or failed document, or ask again about one already sent. */
  @Post('submissions/:id/retry')
  @HasPermission(PERMISSIONS.INVOICES_EDIT)
  @ApiOperation({ summary: 'Reintentar ahora la transmisión o la consulta del veredicto.' })
  async retrySubmission(@CurrentUser() user: AuthenticatedUser, @Param('id', UuidParamPipe) id: string) {
    return visibleSubmission(await this.submissions.retryNow(id, user.organizationId));
  }

  /**
   * Every exchange with the authority and every change of state of one document: the evidence a
   * person reconciling it, or an auditor, reads (audit 2026-12-13, H-02).
   */
  @Get('submissions/:id/history')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  @ApiOperation({ summary: 'Los intercambios con la autoridad y los cambios de estado de un documento.' })
  async submissionHistory(@CurrentUser() user: AuthenticatedUser, @Param('id', UuidParamPipe) id: string) {
    return this.submissions.history(id, user.organizationId);
  }

  /**
   * Authorize sending again a document whose fate at the authority could not be established, where
   * the authority offers nothing to ask. Re-authentication is required, and who and why are kept.
   */
  @Post('submissions/:id/authorize-retransmission')
  @HasPermission(PERMISSIONS.TAXES_EDIT)
  @RequireStepUp(StepUpScope.RECONCILE_FISCAL_DOCUMENT)
  @ApiOperation({ summary: 'Autorizar el reenvío de un documento cuyo resultado ante la autoridad es desconocido.' })
  async authorizeRetransmission(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: ReconcileSubmissionDto,
  ) {
    return visibleSubmission(await this.submissions.authorizeRetransmission(id, user.organizationId, actorOf(user), dto.reason));
  }

  /**
   * Record the handle the authority gave the document, as found at its portal. It is confirmed with
   * the authority at once; a handle the authority does not know comes back for review.
   */
  @Post('submissions/:id/authority-handle')
  @HasPermission(PERMISSIONS.TAXES_EDIT)
  @RequireStepUp(StepUpScope.RECONCILE_FISCAL_DOCUMENT)
  @ApiOperation({ summary: 'Registrar el Track ID que la autoridad dio al documento, consultado en su portal.' })
  async recordAuthorityHandle(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: ReconcileSubmissionDto,
  ) {
    return visibleSubmission(
      await this.submissions.recordAuthorityHandle(id, user.organizationId, actorOf(user), dto.trackingId ?? '', dto.reason),
    );
  }

  @Get('settings')
  @HasPermission(PERMISSIONS.TAXES_VIEW)
  @ApiOperation({ summary: 'La configuración del régimen del contribuyente.' })
  async find(@CurrentUser() user: AuthenticatedUser) {
    return this.settings.find(user.organizationId);
  }

  @Put('settings')
  @HasPermission(PERMISSIONS.TAXES_EDIT)
  @ApiOperation({ summary: 'Guardar la configuración del régimen.' })
  async upsert(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpsertFiscalRegimeSettingsDto,
  ) {
    return this.settings.upsert(user.organizationId, dto);
  }

  /** The authority environments the company's market offers, and the one it is in (F-01). */
  @Get('environment')
  @HasPermission(PERMISSIONS.TAXES_VIEW)
  @ApiOperation({ summary: 'Los ambientes de la autoridad que ofrece el mercado y el actual.' })
  async environment(@CurrentUser() user: AuthenticatedUser) {
    return this.settings.environmentView(user.organizationId);
  }

  /**
   * Move the company to another environment. Re-authentication is required: production files
   * documents with legal effect, and pre-certification or certification stops doing so.
   */
  @Put('environment')
  @HasPermission(PERMISSIONS.TAXES_EDIT)
  @RequireStepUp(StepUpScope.MANAGE_FISCAL_CREDENTIALS)
  @ApiOperation({ summary: 'Cambiar el ambiente de la autoridad (pre-certificación, certificación o producción).' })
  async setEnvironment(@CurrentUser() user: AuthenticatedUser, @Body() dto: SetFiscalEnvironmentDto) {
    const saved = await this.settings.setEnvironment(user.organizationId, dto.environment);
    // A suspension belongs to the environment it was given in; what waited on it is due now.
    const country = await this.settings.countryOf(user.organizationId);
    if ((await this.submissions.authoritySuspension(user.organizationId, country)) === null) {
      await this.submissions.requeueNotConfigured(user.organizationId, country);
    }
    const view = await this.settings.environmentView(user.organizationId);
    return { ...view, environment: saved.environment };
  }

  /**
   * Whether the authority answers, what waits to be sent to it, and until when it may be sent
   * (QA-18): the state of the exchange, apart from any one document.
   */
  @Get('authority/status')
  @HasPermission(PERMISSIONS.TAXES_VIEW)
  @ApiOperation({ summary: 'El estado del intercambio con la autoridad: caída, documentos en espera y plazo para enviarlos.' })
  async authorityStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.authority.status(user.organizationId, await this.settings.countryOf(user.organizationId));
  }

  /**
   * Whether the exchange with the authority is suspended because it refused the company's
   * credentials, since when, in which environment and with the authority's words (F-02).
   */
  @Get('authority/suspension')
  @HasPermission(PERMISSIONS.TAXES_VIEW)
  @ApiOperation({ summary: 'Si el intercambio con la autoridad está suspendido por credenciales rechazadas.' })
  async authoritySuspension(@CurrentUser() user: AuthenticatedUser) {
    const country = await this.settings.countryOf(user.organizationId);
    return { suspension: await this.submissions.authoritySuspension(user.organizationId, country) };
  }

  /**
   * Resume it once the cause was fixed outside the product (the delegation at the DGII's portal,
   * the RNC's authorisation). Re-authentication is required: it restarts transmissions with legal
   * effect. What waited is due at once; if the authority refuses again, it is suspended again.
   */
  @Post('authority/resume')
  @HasPermission(PERMISSIONS.TAXES_EDIT)
  @RequireStepUp(StepUpScope.MANAGE_FISCAL_CREDENTIALS)
  @ApiOperation({ summary: 'Reanudar el intercambio con la autoridad tras corregir las credenciales.' })
  async resumeAuthority(@CurrentUser() user: AuthenticatedUser) {
    const country = await this.settings.countryOf(user.organizationId);
    return { requeued: await this.submissions.resumeAuthority(user.organizationId, country) };
  }

  /**
   * Documents no longer retried or asked about automatically, and why (F-01, F-03): a verdict not
   * given within the polling budget, an environment changed under a document, retries spent.
   */
  @Get('submissions/review')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  @ApiOperation({ summary: 'Documentos que requieren revisión manual.' })
  async submissionsForReview(@CurrentUser() user: AuthenticatedUser) {
    return (await this.submissions.findNeedingReview(user.organizationId)).map(visibleSubmission);
  }

  @Get('ranges')
  @HasPermission(PERMISSIONS.TAXES_VIEW)
  @ApiOperation({
    summary: 'Los rangos autorizados del contribuyente, sin el material secreto.',
  })
  async listRanges(@CurrentUser() user: AuthenticatedUser) {
    return this.settings.listRanges(user.organizationId);
  }

  @Post('ranges')
  @HasPermission(PERMISSIONS.TAXES_CREATE)
  @ApiOperation({ summary: 'Registrar un rango que autorizó la autoridad.' })
  async registerRange(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegisterFiscalRangeDto,
  ) {
    return this.settings.registerRange(user.organizationId, dto);
  }

  /**
   * Retire a range, or put a superseded one back in force (retiring the one in force for its type
   * and series). The one way a range's state changes: there is no `DELETE`, because the row is the
   * authorisation past documents were issued under, and destroying it destroys the only record of
   * which permission covered which document.
   */
  @Patch('ranges/:id')
  @HasPermission(PERMISSIONS.TAXES_EDIT)
  @ApiOperation({ summary: 'Retirar o reactivar un rango; la fila permanece para la trazabilidad.' })
  async setRangeActive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: SetFiscalRangeActiveDto,
  ) {
    return this.settings.setRangeActive(user.organizationId, id, dto.isActive);
  }
}

/** Who decides, for the record: the operator behind an impersonated session, never the impersonated user. */
function actorOf(user: AuthenticatedUser): string {
  return user.isImpersonating && user.originalUserId ? user.originalUserId : user.id;
}
