import { Controller, Get, Param, Post, Res, StreamableFile } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { UuidParamPipe } from '../../../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../../../security/decorators/current-user.decorator';
import { HasPermission } from '../../../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../../../shared/permissions';
import { AuthenticatedUser } from '../../../security/principal';
import type { HttpResponse } from '../../../common/http/http.types';
import { generatedFileResponse } from '../../../common/http/file-response';
import { InModule } from '../../../shared/product-scope/product-scope';
import { NotFoundError } from '../../../i18n/localized.exception';
import { FiscalSubmissionService } from '../../services/fiscal-submission.service';
import { DgiiCounterpartyDeliveryService, VisibleDelivery } from './dgii-counterparty-delivery.service';

/**
 * Where the delivery of an invoice's e-CF to its buyer stands (audit 2026-12-12, N-01), another
 * attempt on demand, and the buyer's signed acknowledgement as evidence.
 *
 * `null`, not 404, for an invoice whose document has no delivery: most never will (a consumer, a
 * buyer that is not an electronic receptor before the sweep reaches it), and that is an answer.
 */
@ApiTags('e-CF entrega al receptor (DGII)')
@InModule('ventas')
@Controller('einvoicing/invoices')
export class DgiiCounterpartyDeliveryController {
  constructor(
    private readonly submissions: FiscalSubmissionService,
    private readonly deliveries: DgiiCounterpartyDeliveryService,
  ) {}

  @Get(':invoiceId/delivery')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  @ApiOperation({ summary: 'Where the delivery of the e-CF to the buyer’s receptor stands' })
  async delivery(
    @Param('invoiceId', UuidParamPipe) invoiceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<VisibleDelivery | null> {
    const submission = await this.submissions.findByInvoice(invoiceId, user.organizationId);
    return submission ? this.deliveries.forSubmission(user.organizationId, submission.id) : null;
  }

  @Post(':invoiceId/delivery/retry')
  @HasPermission(PERMISSIONS.INVOICES_CREATE)
  @ApiOperation({ summary: 'Deliver the e-CF to the buyer’s receptor again, now' })
  async retry(
    @Param('invoiceId', UuidParamPipe) invoiceId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<VisibleDelivery> {
    const submission = await this.submissions.findByInvoice(invoiceId, user.organizationId);
    if (!submission) throw new NotFoundError('einvoicing.submission_not_found');
    return this.deliveries.retryNow(user.organizationId, submission.id);
  }

  @Get(':invoiceId/delivery/acknowledgement')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  @ApiOperation({ summary: 'The buyer’s signed acknowledgement (ARECF), as received' })
  async acknowledgement(
    @Param('invoiceId', UuidParamPipe) invoiceId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const submission = await this.submissions.findByInvoice(invoiceId, user.organizationId);
    const xml = submission ? await this.deliveries.acknowledgementOf(user.organizationId, submission.id) : null;
    if (!submission || !xml) throw new NotFoundError('einvoicing.delivery.no_acknowledgement_held');
    return generatedFileResponse(res, {
      body: xml,
      fileName: `ARECF-${submission.fiscalNumber ?? submission.id}.xml`,
      contentType: 'application/xml; charset=utf-8',
    });
  }
}
