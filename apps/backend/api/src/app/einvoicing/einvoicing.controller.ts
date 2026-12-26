import { UploadCertificateFieldsDto } from './dto/upload-certificate.dto';
import { Controller, Get, Post, Delete, Query, Param, Body, UploadedFile, Res, StreamableFile } from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ReceivesFile } from '../common/uploads/receives-upload.decorator';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { AuthenticatedUser } from '../security/principal';
import type { HttpResponse as Response } from '../common/http/http.types';
import { generatedFileResponse } from '../common/http/file-response';
import { SigningCertificateService } from './services/signing-certificate.service';
import { FiscalSubmissionService, visibleSubmission } from './services/fiscal-submission.service';
import { FiscalDocumentEventsService } from './services/fiscal-document-events.service';
import { FiscalRegimeRegistry } from './regimes/fiscal-regime.registry';
import { TenantCountryResolver } from '../organizations/contracts/tenant-country.resolver';
import { CustomerAnswer, ReceivedDocumentAnswersService } from './services/received-document-answers.service';
import { UnusedNumbersService, type VoidableNumbers } from './services/unused-numbers.service';
import { VoidSequenceRangeDto } from './dto/void-sequence-range.dto';
import { FiscalDocumentEvent, FiscalDocumentEventKind, TAKEN_BY_THE_AUTHORITY } from './entities/fiscal-document-event.entity';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { InModule } from '../shared/product-scope/product-scope';
import { authorityMessagesOf, fiscalNumberText } from '../markets';

/**
 * Tenant-facing electronic-invoicing operations: manage the signing certificate, inspect where a
 * document stands with its authority, and trigger a (re)submission. Certificate mutations require
 * company-settings permission; document operations require the invoice permissions.
 *
 * One set of routes for every market: the Dominican e-CF had its own pipeline and its own table
 * until its regime became an adapter like the others, and these routes answered for it alone.
 */
@InModule('ventas')
@Controller('einvoicing')
export class EinvoicingController {
  constructor(
    private readonly certificates: SigningCertificateService,
    private readonly submissions: FiscalSubmissionService,
    private readonly events: FiscalDocumentEventsService,
    private readonly answers: ReceivedDocumentAnswersService,
    private readonly unusedNumbers: UnusedNumbersService,
    private readonly organizations: TenantCountryResolver,
  ) {}

  @Post('certificates')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  // A PKCS#12 by its structure, held in memory only: an upload never touches the filesystem, and
  // this one is the company's private key. It is encrypted at rest by the service, never stored as
  // a file.
  @ReceivesFile('file', 'signingCertificate')
  async uploadCertificate(
    @UploadedFile() certificate: InspectedFile<'signingCertificate'>,
    @Body() body: UploadCertificateFieldsDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const uploaded = await this.certificates.upload(user.organizationId, { pfx: certificate.buffer, password: body.password, alias: body.alias ?? '' });
    // A new certificate is what most often fixes refused credentials: a suspension for the one it
    // replaces lifts on its own (`AuthorityConductService`), and what waited is due now, not in an
    // hour (audit 2026-12-13, F-02).
    const country = await this.organizations.resolve(user.organizationId);
    if (country && (await this.submissions.authoritySuspension(user.organizationId, country)) === null) {
      await this.submissions.requeueNotConfigured(user.organizationId, country);
    }
    return uploaded;
  }

  @Get('certificates')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  listCertificates(@CurrentUser() user: AuthenticatedUser) {
    return this.certificates.list(user.organizationId);
  }

  @Delete('certificates/:id')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  async deactivateCertificate(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.certificates.deactivate(user.organizationId, id);
    return { success: true };
  }

  /**
   * What the DGII knows about this invoice, or `null`.
   *
   * `null`, not `404`. "Has this document been transmitted yet?" is a legitimate question whose
   * answer is often "no": a tenant without a certificate has no submission for any of its
   * invoices, and the invoice screen asks on every open. Answering `404` made a normal state an
   * error — one console line per document opened, and a client that has to catch a failure to
   * learn something ordinary. A `404` here would mean the INVOICE does not exist, and it does.
   */
  @Get('invoices/:invoiceId/status')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  async status(
    @Param('invoiceId', UuidParamPipe) invoiceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const submission = await this.submissions.findByInvoice(invoiceId, user.organizationId);
    return submission ? visibleSubmission(submission) : null;
  }

  /**
   * Transmit it now, or ask again about one already transmitted.
   *
   * A verdict the authority has already given is not reopened: `retryNow` answers 409 for it,
   * because a second transmission of an accepted document is a second fiscal document.
   */
  @Post('invoices/:invoiceId/submit')
  @HasPermission(PERMISSIONS.INVOICES_CREATE)
  async submit(
    @Param('invoiceId', UuidParamPipe) invoiceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const existing = await this.submissions.findByInvoice(invoiceId, user.organizationId);
    const submission = existing
      ? await this.submissions.retryNow(existing.id, user.organizationId)
      : await this.submissions.process(invoiceId, user.organizationId);
    if (!submission) throw new NotFoundError('einvoicing.submission_not_found');
    return visibleSubmission(submission);
  }

  @Get('invoices/:invoiceId/xml')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  async downloadXml(
    @Param('invoiceId', UuidParamPipe) invoiceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const submission = await this.submissions.findByInvoice(invoiceId, user.organizationId);
    if (!submission?.payload) throw new NotFoundError('einvoicing.no_signed_cf_invoice');
    return generatedFileResponse(res, {
      body: submission.payload,
      fileName: `${submission.fiscalNumber ?? submission.invoiceId}.xml`,
      contentType: 'application/xml; charset=utf-8',
    });
  }

  /** What the customer answered about this invoice's document; `null` while it answered nothing. */
  @Get('invoices/:invoiceId/customer-answer')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  async customerAnswer(
    @Param('invoiceId', UuidParamPipe) invoiceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<CustomerAnswer | null> {
    const submission = await this.submissions.findByInvoice(invoiceId, user.organizationId);
    return submission?.fiscalNumber ? this.answers.customerAnswerTo(user.organizationId, submission.fiscalNumber) : null;
  }

  // ── What a taxpayer tells the authority ABOUT documents ────────────────────

  /** The authorised numbers no document carries, for the screen that declares them void; null where nobody takes that. */
  @Get('sequences/voidable')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  voidableNumbers(@CurrentUser() user: AuthenticatedUser): Promise<VoidableNumbers | null> {
    return this.unusedNumbers.voidable(user.organizationId);
  }

  /**
   * Declare a stretch of an authorised range as annulled; asked again for one the authority has yet
   * to take, it declares it again.
   *
   * Guarded by `INVOICES_VOID`: it permanently removes fiscal numbers from circulation, which is
   * closer to voiding a document than to issuing one.
   */
  @Post('sequences/void')
  @HasPermission(PERMISSIONS.INVOICES_VOID)
  async voidSequenceRange(
    @Body() dto: VoidSequenceRangeDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.toEventView(await this.unusedNumbers.declareVoid(user.organizationId, { ...dto, declaredBy: user.id }));
  }

  /** Everything this tenant has declared about documents, newest first. */
  @Get('messages')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  async listMessages(
    @CurrentUser() user: AuthenticatedUser,
    @Query('kind') kind?: string,
  ) {
    if (kind && !(kind in FiscalDocumentEventKind)) {
      throw new BadRequestError('einvoicing.unknown_message_type_kind_use_commercial', { kind });
    }
    const events = await this.events.list(user.organizationId, kind ? (kind as FiscalDocumentEventKind) : undefined);
    return events.map((event) => this.toEventView(event));
  }

  /** The signed declaration as it was sent: the company's evidence of what it declared, and when. */
  @Get('messages/:id/xml')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  async downloadMessage(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const event = await this.events.find(user.organizationId, id);
    if (!event?.payload) throw new NotFoundError('einvoicing.events.no_signed_declaration');
    const { firstNumber, lastNumber } = numbersOf(event);
    return generatedFileResponse(res, {
      body: event.payload,
      fileName: `${firstNumber && lastNumber ? `${firstNumber}-${lastNumber}` : (event.documentNumber ?? event.id)}.xml`,
      contentType: 'application/xml; charset=utf-8',
    });
  }

  /**
   * The shape a client may see. The signed declaration is deliberately absent, and only said to
   * exist: its own route serves it.
   */
  private toEventView(event: FiscalDocumentEvent) {
    return {
      id: event.id,
      countryCode: event.countryCode,
      regime: event.regime,
      kind: event.kind,
      counterpartyTaxId: event.counterpartyTaxId ?? null,
      documentNumber: event.documentNumber ?? null,
      documentType: event.documentType ?? null,
      sequenceFrom: event.sequenceFrom ?? null,
      sequenceTo: event.sequenceTo ?? null,
      // The ends of a stretch as the authority writes them, and how many numbers it holds.
      ...numbersOf(event),
      // Closed here already: the numbers are never drawn, whatever the authority answers (R-18).
      stretchClosedAt: event.stretchClosedAt ?? null,
      verdict: event.verdict ?? null,
      rejectionReason: event.rejectionReason ?? null,
      status: event.status,
      trackingId: event.trackingId ?? null,
      messages: event.messages ?? [],
      // The same words as a screen shows them, in the reader's language where the catalogue knows them.
      authorityMessages: authorityMessagesOf(event.countryCode, event.messages),
      // This application's notice, apart from the authority's words (QA-25).
      notice: event.notice ?? null,
      attempts: event.attempts,
      sentAt: event.sentAt ?? null,
      respondedAt: event.respondedAt ?? null,
      createdAt: event.createdAt,
      hasDeclaration: Boolean(event.payload),
      // Closed here and not taken by the authority: whoever closed it may send it again.
      resendable: Boolean(event.stretchClosedAt) && !TAKEN_BY_THE_AUTHORITY.includes(event.status),
    };
  }
}

function numbersOf(event: FiscalDocumentEvent): { firstNumber: string | null; lastNumber: string | null; count: number | null } {
  if (event.kind !== FiscalDocumentEventKind.NUMBER_RANGE_VOID || !event.documentType || !event.sequenceFrom || !event.sequenceTo) {
    return { firstNumber: null, lastNumber: null, count: null };
  }
  const { countryCode, documentType } = event;
  // No market whose authority takes this declaration numbers by series.
  const written = (sequence: string) => fiscalNumberText(countryCode, { sequence: Number(sequence), series: '', documentType });
  return {
    firstNumber: written(event.sequenceFrom),
    lastNumber: written(event.sequenceTo),
    count: Number(event.sequenceTo) - Number(event.sequenceFrom) + 1,
  };
}
