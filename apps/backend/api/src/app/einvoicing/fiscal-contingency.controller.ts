import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { AuthenticatedUser } from '../security/principal';
import { InModule } from '../shared/product-scope/product-scope';
import { FiscalContingencyService } from './services/fiscal-contingency.service';
import { visibleSubmission } from './services/fiscal-submission.service';
import {
  DeclareFiscalContingencyDto,
  EndFiscalContingencyDto,
  PendingReplacementsQueryDto,
  ReplacePaperDocumentDto,
} from './dto/fiscal-contingency.dto';

/**
 * Declared contingencies of electronic invoicing (Decreto 587-24, arts. 40.2, 41 and 42).
 *
 * Declaring and ending one changes what the company may issue — pre-printed documents become
 * issuable, or stop being — so both take the company-settings permission. Replacing what was issued
 * on paper issues a fiscal document, so it takes the invoice-issuing one.
 */
@InModule('ventas')
@Controller('einvoicing/contingencies')
export class FiscalContingencyController {
  constructor(private readonly contingencies: FiscalContingencyService) {}

  @Get()
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.contingencies.list(user.organizationId);
  }

  @Post()
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  declare(@Body() dto: DeclareFiscalContingencyDto, @CurrentUser() user: AuthenticatedUser) {
    return this.contingencies.declare(user.organizationId, user.id, dto);
  }

  @Post(':id/end')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  end(@Param('id', UuidParamPipe) id: string, @Body() dto: EndFiscalContingencyDto, @CurrentUser() user: AuthenticatedUser) {
    return this.contingencies.end(user.organizationId, id, user.id, dto);
  }

  /** The pre-printed documents of ended contingencies that still need their e-CF, with each deadline. */
  @Get('replacements')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  pending(@CurrentUser() user: AuthenticatedUser, @Query() query: PendingReplacementsQueryDto) {
    return this.contingencies.pendingReplacements(user.organizationId, query.contingencyId);
  }

  @Post('replacements')
  @HasPermission(PERMISSIONS.INVOICES_CREATE)
  async replace(@Body() dto: ReplacePaperDocumentDto, @CurrentUser() user: AuthenticatedUser) {
    return visibleSubmission(await this.contingencies.replace(user.organizationId, dto));
  }

  @Post(':id/replacements')
  @HasPermission(PERMISSIONS.INVOICES_CREATE)
  replaceAll(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.contingencies.replaceAll(user.organizationId, id);
  }
}
