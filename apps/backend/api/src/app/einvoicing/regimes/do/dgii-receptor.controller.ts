import { Controller, Get, Headers, HttpCode, HttpStatus, Param, Post, Query, Res, UploadedFile, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { HttpResponse } from '../../../common/http/http.types';
import { ReceivesFile } from '../../../common/uploads/receives-upload.decorator';
import type { InspectedFile } from '../../../common/uploads/upload-inspector';
import { Public } from '../../../security/decorators/public.decorator';
import { SkipCsrf } from '../../../security/decorators/skip-csrf.decorator';
import { HasPermission } from '../../../security/decorators/permissions.decorator';
import { CurrentUser } from '../../../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../../../security/principal';
import { PERMISSIONS } from '../../../shared/permissions';
import { InModule } from '../../../shared/product-scope/product-scope';
import { BadRequestError, UnauthorizedError } from '../../../i18n/localized.exception';
import { ListReceivedFiscalDocumentsDto } from '../../dto/list-received-fiscal-documents.dto';
import { DgiiReceptorService } from './dgii-receptor.service';
import type { ReceptorToken } from './dgii-receptor-auth.service';
import { ReceivedFiscalDocument, ReceivedFiscalDocumentKind } from '../../entities/received-fiscal-document.entity';

/**
 * The services the DGII requires every electronic issuer to expose to its counterparties
 * (*Descripción Técnica Emisores Electrónicos*), for every tenant, addressed by its RNC:
 *
 *   GET  /einvoicing/do/receptor/{rnc}/fe/autenticacion/api/semilla               → SemillaModel (optional service)
 *   POST /einvoicing/do/receptor/{rnc}/fe/autenticacion/api/validacioncertificado → token (optional service)
 *   POST /einvoicing/do/receptor/{rnc}/fe/recepcion/api/ecf                       → signed ARECF
 *   POST /einvoicing/do/receptor/{rnc}/fe/aprobacioncomercial/api/ecf             → 200 or 400
 *
 * The URL up to `/fe` is what the tenant registers with the DGII; the rest is the DGII's standard,
 * matched without regard to case as the standard requires (`caseInsensitiveRoutePaths`). No
 * session is behind these calls — a supplier's or a customer's system is — so they are public;
 * what makes a document count is its signature, checked by the service; a company that declared
 * authentication also requires the bearer token; and the routes are rate-limited per caller.
 */
@ApiTags('e-CF receptor (DGII)')
@InModule('ventas')
@Controller('einvoicing/do/receptor/:rnc/fe')
export class DgiiReceptorController {
  constructor(private readonly receptor: DgiiReceptorService) {}

  @Public()
  @SkipCsrf()
  @Post('recepcion/api/ecf')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ReceivesFile('xml', 'fiscalDocument')
  @ApiOperation({ summary: 'Receive an e-CF addressed to this company; answers with a signed acuse de recibo (ARECF)' })
  async receive(
    @Param('rnc') rnc: string,
    @UploadedFile() file: InspectedFile<'fiscalDocument'>,
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) reply: HttpResponse,
  ): Promise<string> {
    const acknowledgement = await this.challenging(reply, () => this.receptor.receiveEcf(rnc, this.text(file), authorization));
    reply.header('Content-Type', 'application/xml; charset=utf-8');
    return acknowledgement;
  }

  @Public()
  @SkipCsrf()
  @Post('aprobacioncomercial/api/ecf')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @ReceivesFile('xml', 'fiscalDocument')
  @ApiOperation({ summary: 'Receive a customer’s commercial approval (ACECF) of an e-CF this company issued' })
  async approval(
    @Param('rnc') rnc: string,
    @UploadedFile() file: InspectedFile<'fiscalDocument'>,
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) reply: HttpResponse,
  ): Promise<void> {
    await this.challenging(reply, () => this.receptor.receiveCommercialApproval(rnc, this.text(file), authorization));
  }

  @Public()
  @Get('autenticacion/api/semilla')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Authentication seed (SemillaModel) to be signed by the counterparty' })
  async seed(@Param('rnc') rnc: string, @Res({ passthrough: true }) reply: HttpResponse): Promise<string> {
    const seed = await this.receptor.authenticationSeed(rnc);
    reply.header('Content-Type', 'application/xml; charset=utf-8');
    reply.header('Cache-Control', 'no-store');
    return seed;
  }

  @Public()
  @SkipCsrf()
  @Post('autenticacion/api/validacioncertificado')
  @HttpCode(HttpStatus.OK)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ReceivesFile('xml', 'fiscalDocument')
  @ApiOperation({ summary: 'Exchange the signed seed for a bearer token (JSON or XML, per Accept)' })
  async validateCertificate(
    @Param('rnc') rnc: string,
    @UploadedFile() file: InspectedFile<'fiscalDocument'>,
    @Headers('accept') accept: string | undefined,
    @Res({ passthrough: true }) reply: HttpResponse,
  ): Promise<ReceptorToken | string> {
    const token = await this.receptor.authenticate(rnc, this.text(file));
    reply.header('Cache-Control', 'no-store');
    reply.header('Pragma', 'no-cache');
    if (!prefersXml(accept)) return token;
    reply.header('Content-Type', 'application/xml; charset=utf-8');
    return (
      '<?xml version="1.0" encoding="utf-8"?><RespuestaAutenticacion>' +
      `<token>${token.token}</token><expira>${token.expira}</expira><expedido>${token.expedido}</expedido>` +
      '</RespuestaAutenticacion>'
    );
  }

  /** A refused token answers with the challenge RFC 6750 §3 defines. */
  private async challenging<T>(reply: HttpResponse, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        const invalid = error.messageKey !== 'einvoicing.do.receptor_token_required';
        reply.header('WWW-Authenticate', invalid ? 'Bearer realm="fe", error="invalid_token"' : 'Bearer realm="fe"');
      }
      throw error;
    }
  }

  private text(file: InspectedFile<'fiscalDocument'> | undefined): string {
    if (!file) throw new BadRequestError('einvoicing.do.received_document_unreadable');
    return file.buffer.toString('utf8').replace(/^\uFEFF/, '');
  }
}

/** What this company received as a receptor: suppliers' e-CF and customers' verdicts. */
@ApiTags('e-CF receptor (DGII)')
@InModule('ventas')
@Controller('einvoicing/received')
export class ReceivedFiscalDocumentsController {
  constructor(private readonly receptor: DgiiReceptorService) {}

  /** The receptor addresses to register with the authority; `null` outside a market with one. */
  @Get('services')
  @HasPermission(PERMISSIONS.TAXES_VIEW)
  services(@CurrentUser() user: AuthenticatedUser) {
    return this.receptor.services(user.organizationId);
  }

  @Get()
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  async list(@CurrentUser() user: AuthenticatedUser, @Query() { kind, ...page }: ListReceivedFiscalDocumentsDto) {
    if (kind && !(kind in ReceivedFiscalDocumentKind)) {
      throw new BadRequestError('einvoicing.do.unknown_received_document_kind', { kind });
    }
    const { items, nextCursor } = await this.receptor.list(user.organizationId, { kind: kind as ReceivedFiscalDocumentKind | undefined, ...page });
    const data = items.map((row: ReceivedFiscalDocument) => ({
      id: row.id,
      kind: row.kind,
      issuerTaxId: row.issuerTaxId,
      buyerTaxId: row.buyerTaxId ?? null,
      documentNumber: row.documentNumber,
      documentType: row.documentType ?? null,
      issueDate: row.issueDate ?? null,
      total: row.total ?? null,
      status: row.status,
      reasonCode: row.reasonCode ?? null,
      rejectionReason: row.rejectionReason ?? null,
      signerTaxId: row.signerTaxId ?? null,
      signerVerified: row.signerVerified,
      receivedAt: row.receivedAt,
    }));
    return { items: data, nextCursor };
  }
}

/** Whether the caller asked for XML rather than JSON; JSON when it does not say. */
function prefersXml(accept: string | undefined): boolean {
  const value = (accept ?? '').toLowerCase();
  return /\b(application|text)\/xml\b/.test(value) && !value.includes('application/json');
}
