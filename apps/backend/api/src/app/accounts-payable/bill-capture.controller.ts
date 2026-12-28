import { Controller, Get, HttpCode, HttpStatus, Param, Post, Res, StreamableFile, UploadedFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ReceivesFile } from '../common/uploads/receives-upload.decorator';
import { storedFileResponse } from '../common/http/file-response';
import type { HttpResponse } from '../common/http/http.types';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { CheckFeature } from '../saas/contracts/entitlements.contract';
import { NotFoundError } from '../i18n/localized.exception';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { AccountsPayableService } from './accounts-payable.service';
import { VendorBillAttachment } from './entities/vendor-bill-attachment.entity';
import { BillCaptureService, SupplierDocument } from './bill-capture.service';
import { ShortLivedConnections } from '../shared/tenancy/short-lived-connections.decorator';
import { AI_RATE_LIMIT, TenantRateLimit, TenantRateLimitGuard } from '../shared/rate-limit/tenant-rate-limit.guard';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * A supplier's document before its bill exists: read into a suggested bill, or just kept as the
 * evidence the bill will be saved with. Neither records a bill.
 *
 * Every route takes the document as a `vendorBill` (`UPLOAD_POLICIES`): a PDF, the electronic
 * invoice's XML or a photo, decided by its bytes, the photo rewritten before anything keeps it.
 */
@ApiTags('Accounts Payable')
@ApiBearerAuth()
@InModule('compras')
@Controller('accounts-payable')
export class BillCaptureController {
  constructor(
    private readonly capture: BillCaptureService,
    private readonly bills: AccountsPayableService,
  ) {}

  @TenantRateLimit(AI_RATE_LIMIT)
  @UseGuards(TenantRateLimitGuard)
  @Post('capture')
  @ShortLivedConnections()
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_CREATE, PERMISSIONS.AI_BILL_CAPTURE_USE)
  @CheckFeature('ai_vision')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Read a supplier's invoice (photo, PDF or XML) into a suggested bill. Keeps the file; records no bill." })
  @ReceivesFile('file', 'vendorBill')
  read(@CurrentUser() user: AuthenticatedUser, @UploadedFile() document: SupplierDocument) {
    return this.capture.capture(user.organizationId, user.id, document);
  }

  @Post('attachments')
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_CREATE)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary: "Keep a supplier's document for a bill being entered; it is claimed when the bill is saved. An electronic one comes with the bill it states.",
  })
  @ReceivesFile('file', 'vendorBill')
  async stage(@CurrentUser() user: AuthenticatedUser, @UploadedFile() document: SupplierDocument) {
    const { attachment, reading } = await this.capture.keep(user.organizationId, user.id, document);
    return { ...publicAttachment(attachment), reading };
  }

  @Get(':id/attachments')
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_VIEW)
  @ApiOperation({ summary: "The supplier's documents kept with a bill." })
  async list(@CurrentUser() user: AuthenticatedUser, @Param('id', UuidParamPipe) id: string) {
    // Through the bill, so a branch the reader cannot see hides its documents too.
    await this.bills.findOne(id, user.organizationId, user.id);
    return (await this.capture.list(user.organizationId, id)).map(publicAttachment);
  }

  // Completing a recorded bill is editing it: whoever could open its form and change it was refused here.
  @Post(':id/attachments')
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_EDIT)
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: "Add a supplier's document to a recorded bill." })
  @ReceivesFile('file', 'vendorBill')
  async attach(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UuidParamPipe) id: string,
    @UploadedFile() document: SupplierDocument,
  ) {
    await this.bills.findOne(id, user.organizationId, user.id);
    const attachment = await this.capture.stage(user.organizationId, user.id, document);
    return publicAttachment(await this.capture.attach(user.organizationId, id, attachment));
  }

  /** The document, previewed beside the bill's form when it is a PDF or a photo; anything else is saved. */
  @Get('attachments/:attachmentId/download')
  @HasPermission(PERMISSIONS.ACCOUNTS_PAYABLE_VIEW)
  async download(
    @CurrentUser() user: AuthenticatedUser,
    @Param('attachmentId', UuidParamPipe) attachmentId: string,
    @Res({ passthrough: true }) reply: HttpResponse,
  ): Promise<StreamableFile> {
    const { attachment, file } = await this.capture.open(user.organizationId, attachmentId);
    if (attachment.vendorBillId) {
      await this.bills.findOne(attachment.vendorBillId, user.organizationId, user.id);
    } else if (attachment.uploadedByUserId !== user.id) {
      // A staged file belongs to the form it is being entered in, not to the whole company yet.
      file.stream.destroy();
      throw new NotFoundError('accounts_payable.attachment_not_found');
    }
    return storedFileResponse(
      reply,
      { stream: file.stream, fileSize: file.fileSize, fileName: attachment.fileName, mimeType: attachment.mimeType },
      'preview',
    );
  }
}

function publicAttachment(attachment: VendorBillAttachment) {
  return {
    id: attachment.id,
    vendorBillId: attachment.vendorBillId,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType,
    fileSize: attachment.fileSize,
    createdAt: attachment.createdAt,
  };
}
