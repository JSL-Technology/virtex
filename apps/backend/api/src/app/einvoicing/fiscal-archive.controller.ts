import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuditAccess } from '../contracts/audit/audit-access';
import { generatedStreamResponse } from '../common/http/file-response';
import type { HttpResponse as Response } from '../common/http/http.types';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';
import { FiscalArchiveQueryDto } from './dto/fiscal-archive.dto';
import { FiscalArchiveOverview, FiscalArchiveService } from './services/fiscal-archive.service';

/**
 * The company's own copy of its electronic fiscal documents (audit 2026-12-18, R-06).
 *
 * It holds what was sold and what was bought, so it takes both permissions a person needs to open
 * them one by one; and taking the whole archive away is recorded, like exporting a fiscal return.
 */
@InModule('ventas')
@Controller('einvoicing/archive')
export class FiscalArchiveController {
  constructor(private readonly archive: FiscalArchiveService) {}

  /** The months that have something to keep, for how long, and by which rule. */
  @Get()
  @HasPermission(PERMISSIONS.INVOICES_VIEW, PERMISSIONS.ACCOUNTS_PAYABLE_VIEW)
  overview(@CurrentUser() user: AuthenticatedUser): Promise<FiscalArchiveOverview> {
    return this.archive.overview(user.organizationId);
  }

  /** A month or a year of them, in a ZIP written while it downloads. */
  @Get('download')
  @HasPermission(PERMISSIONS.INVOICES_VIEW, PERMISSIONS.ACCOUNTS_PAYABLE_VIEW)
  @AuditAccess({ entity: 'fiscal_archive', action: 'EXPORT', identifiers: ['period'] })
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async download(
    @Query() query: FiscalArchiveQueryDto,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const { fileName, stream } = await this.archive.download(user.organizationId, query.period);
    return generatedStreamResponse(res, { stream, fileName, contentType: 'application/zip' });
  }
}
