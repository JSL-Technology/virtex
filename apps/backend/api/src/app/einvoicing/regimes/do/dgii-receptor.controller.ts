import { Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Res, UploadedFile, UseGuards } from '@nestjs/common';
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
import { BadRequestError } from '../../../i18n/localized.exception';
import { DgiiReceptorService } from './dgii-receptor.service';
import { ReceivedFiscalDocument, ReceivedFiscalDocumentKind } from '../../entities/received-fiscal-document.entity';

/**
 * The two services the DGII requires every electronic issuer to expose to its counterparties
 * (*Descripción Técnica Servicios Emisores Electrónicos*), for every tenant, addressed by its RNC:
 *
 *   POST /einvoicing/do/receptor/{rnc}/fe/recepcion/api/ecf            → signed ARECF
 *   POST /einvoicing/do/receptor/{rnc}/fe/aprobacioncomercial/api/ecf  → 200 or 400
 *
 * The URL up to `/fe` is what the tenant registers with the DGII; the rest is the DGII's standard.
 * No session is behind these calls — a supplier's or a customer's system is — so they are public;
 * what makes a document count is its signature, checked by the service, and the routes are
 * rate-limited per caller.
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
    @Res({ passthrough: true }) reply: HttpResponse,
  ): Promise<string> {
    const acknowledgement = await this.receptor.receiveEcf(rnc, this.text(file));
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
  async approval(@Param('rnc') rnc: string, @UploadedFile() file: InspectedFile<'fiscalDocument'>): Promise<void> {
    await this.receptor.receiveCommercialApproval(rnc, this.text(file));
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

  @Get()
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  async list(@CurrentUser() user: AuthenticatedUser, @Query('kind') kind?: string) {
    if (kind && !(kind in ReceivedFiscalDocumentKind)) {
      throw new BadRequestError('einvoicing.do.unknown_received_document_kind', { kind });
    }
    const rows = await this.receptor.list(user.organizationId, kind as ReceivedFiscalDocumentKind | undefined);
    return rows.map((row: ReceivedFiscalDocument) => ({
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
      receivedAt: row.receivedAt,
    }));
  }
}
