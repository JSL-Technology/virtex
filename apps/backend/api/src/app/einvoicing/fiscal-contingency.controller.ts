import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { AuthenticatedUser } from '../security/principal';
import { InModule } from '../shared/product-scope/product-scope';
import { ContingencyReplacementsService } from './services/contingency-replacements.service';
import { FiscalContingencyService } from './services/fiscal-contingency.service';
import {
  ContingencyDocumentsQueryDto,
  DeclareFiscalContingencyDto,
  EndFiscalContingencyDto,
  ReissueReplacementDto,
  ReplacePaperDocumentDto,
  ReplacePaperDocumentsDto,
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
  constructor(
    private readonly contingencies: FiscalContingencyService,
    private readonly replacements: ContingencyReplacementsService,
  ) {}

  @Get()
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  overview(@CurrentUser() user: AuthenticatedUser) {
    return this.contingencies.overview(user.organizationId);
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

  /** The documents issued on paper under each contingency, with where the e-CF that replaces each stands. */
  @Get('documents')
  @HasPermission(PERMISSIONS.INVOICES_VIEW)
  documents(@CurrentUser() user: AuthenticatedUser, @Query() query: ContingencyDocumentsQueryDto) {
    return this.replacements.list(user.organizationId, query);
  }

  /** Issue the e-CF that replaces one document, and send it. */
  @Post('replacements')
  @HasPermission(PERMISSIONS.INVOICES_CREATE)
  replace(@Body() dto: ReplacePaperDocumentDto, @CurrentUser() user: AuthenticatedUser) {
    return this.replacements.replace(user.organizationId, dto);
  }

  /** The same for a contingency's pending documents, some at a time: `next` says where to go on. */
  @Post(':id/replacements')
  @HasPermission(PERMISSIONS.INVOICES_CREATE)
  replaceSome(@Param('id', UuidParamPipe) id: string, @Body() dto: ReplacePaperDocumentsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.replacements.replaceBatch(user.organizationId, id, dto);
  }

  /** Send again, corrected, a replacement the authority rejected or never received. */
  @Post('replacements/:submissionId/reissue')
  @HasPermission(PERMISSIONS.INVOICES_CREATE)
  reissue(
    @Param('submissionId', UuidParamPipe) submissionId: string,
    @Body() dto: ReissueReplacementDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.replacements.reissue(user.organizationId, submissionId, dto.reason, user.id);
  }
}
