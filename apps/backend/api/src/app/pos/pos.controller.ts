import { PosCatalogueQueryDto } from './dto/catalogue-query.dto';
import { BranchScoped } from '../organizations/contracts/branch-scope.interceptor';
import { PosShift } from './entities/pos-shift.entity';
import { PosSale } from './entities/pos-sale.entity';
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  ParseUUIDPipe,
  Headers,
} from '@nestjs/common';
import { DEFAULT_TERMINAL_ID } from '@virtex/shared/types';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../security/principal';
import { PERMISSIONS } from '../shared/permissions';
import { PosService } from './pos.service';
import { OpenShiftDto } from './dto/open-shift.dto';
import { ReplaceScaleLabelFormatsDto } from './dto/scale-label-format.dto';
import { DrawerOpeningDto } from './dto/drawer-opening.dto';
import { CloseShiftDto } from './dto/close-shift.dto';
import { ProcessSaleDto, ReserveOfflineNumbersDto } from './dto/process-sale.dto';
import { ReleaseOfflineNumbersDto } from './dto/offline-signing.dto';
import { PosOfflineDocumentsService } from './pos-offline-documents.service';
import { PosOfflineNumbersService } from './pos-offline-numbers.service';
import { VoidSaleDto } from './dto/void-sale.dto';
import { ReturnSaleDto } from './dto/return-sale.dto';
import { PosReturnsService } from './pos-returns.service';
import { PosRejectionService } from './pos-rejection.service';
import { PosSaleReturn } from './entities/pos-sale-return.entity';
import { ReissueRejectedPosDto } from './dto/pos-rejection.dto';
import { Idempotent } from '../shared/idempotency/idempotent.decorator';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * The till's HTTP surface. Everything is tenant-scoped from the authenticated principal — a
 * terminal cannot open a shift or ring a sale for another organization.
 */
@InModule('ventas')
@Controller('pos')
export class PosController {
  constructor(
    private readonly pos: PosService,
    private readonly returns: PosReturnsService,
    private readonly offlineNumbers: PosOfflineNumbersService,
    private readonly offlineDocuments: PosOfflineDocumentsService,
    private readonly rejections: PosRejectionService,
  ) {}

  /**
   * The till's catalogue: active products, priced and taxed exactly as a sale will be. Behind
   * `pos:view`, so a cashier needs no back-office catalogue permission to sell.
   */
  @Get('catalog')
  @HasPermission(PERMISSIONS.POS_VIEW)
  catalogue(@Query() query: PosCatalogueQueryDto, @CurrentUser() user: AuthenticatedUser) {
    // The stock is the terminal's warehouse's (INV-07): its open shift's branch, else the user's.
    return this.pos.catalogue(user.organizationId, { terminalId: query.terminalId ?? null, userId: user.id });
  }

  /** Currency, standard rate and the company's identity for the ticket header. */
  @Get('context')
  @HasPermission(PERMISSIONS.POS_VIEW)
  context(@CurrentUser() user: AuthenticatedUser) {
    return this.pos.context(user.organizationId);
  }

  /** How the company's scales lay out their labels, by prefix (doc 15, V6). The till reads them with the context. */
  @Get('scale-label-formats')
  @HasPermission(PERMISSIONS.POS_VIEW)
  scaleLabelFormats(@CurrentUser() user: AuthenticatedUser) {
    return this.pos.scaleLabelFormats(user.organizationId);
  }

  /** Replaces the layouts: part of setting up the company, as its other settings are. */
  @Put('scale-label-formats')
  @HasPermission(PERMISSIONS.SETTINGS_EDIT_COMPANY)
  replaceScaleLabelFormats(@Body() dto: ReplaceScaleLabelFormatsDto, @CurrentUser() user: AuthenticatedUser) {
    return this.pos.replaceScaleLabelFormats(user.organizationId, dto.formats, user.id);
  }

  @Get('shifts/active')
  @HasPermission(PERMISSIONS.POS_VIEW)
  activeShift(@Query('terminalId') terminalId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.pos.activeShiftFor(user.organizationId, terminalId ?? DEFAULT_TERMINAL_ID, user);
  }

  @Post('shifts')
  @HasPermission(PERMISSIONS.POS_OPERATE)
  openShift(@Body() dto: OpenShiftDto, @CurrentUser() user: AuthenticatedUser) {
    return this.pos.openShift(user.organizationId, user.id, dto);
  }

  @Post('shifts/:id/close')
  @HasPermission(PERMISSIONS.POS_OPERATE)
  @BranchScoped(PosShift)
  closeShift(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: CloseShiftDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pos.closeShift(user.organizationId, id, dto, user);
  }

  /** The X report of an open shift, the Z report of a closed one. */
  /** A supervisor opens the drawer with no sale, and says why (V6). Recorded before the till pulses it. */
  @Post('shifts/:id/drawer-openings')
  @HasPermission(PERMISSIONS.POS_MANAGE_SHIFTS)
  recordDrawerOpening(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: DrawerOpeningDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pos.recordDrawerOpening(user.organizationId, id, dto.reason, user);
  }

  @Get('shifts/:id/report')
  @HasPermission(PERMISSIONS.POS_VIEW)
  @BranchScoped(PosShift)
  shiftReport(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.pos.shiftReport(user.organizationId, id, user);
  }

  /** The comprobantes this terminal keeps for the sales it may ring offline. */
  @Get('offline-numbers')
  @HasPermission(PERMISSIONS.POS_OPERATE)
  offlineNumbersHeld(
    @Query('terminalId') terminalId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('deviceId', new ParseUUIDPipe({ optional: true })) deviceId?: string,
  ) {
    return this.offlineNumbers.held(user.organizationId, terminalId ?? DEFAULT_TERMINAL_ID, deviceId ?? null);
  }

  /**
   * Top the terminal's offline comprobantes up to the company's policy, drawn now from its ranges.
   * Idempotent: a retried top-up draws nothing more than the first one did, since it fills up to a
   * count rather than adding one.
   */
  @Post('offline-numbers')
  @Idempotent()
  @HasPermission(PERMISSIONS.POS_OPERATE)
  reserveOfflineNumbers(@Body() dto: ReserveOfflineNumbersDto, @CurrentUser() user: AuthenticatedUser) {
    return this.offlineNumbers.reserve(user.organizationId, user.id, dto);
  }

  /** Numbers the till has erased unused: they go back to the company's range. */
  @Post('offline-numbers/release')
  @HasPermission(PERMISSIONS.POS_OPERATE)
  releaseOfflineNumbers(@Body() dto: ReleaseOfflineNumbersDto, @CurrentUser() user: AuthenticatedUser) {
    return this.offlineNumbers.release(user.organizationId, dto.terminalId, dto.fiscalNumbers);
  }

  /**
   * The purchases of this terminal recorded twice: rung offline after the online request had been
   * carried out. The customer has the offline sale's comprobante; the other sale has to be credited.
   */
  @Get('offline-duplicates')
  @HasPermission(PERMISSIONS.POS_OPERATE)
  offlineDuplicates(@Query('terminalId') terminalId: string, @CurrentUser() user: AuthenticatedUser) {
    return this.offlineDocuments.duplicates(user.organizationId, terminalId ?? DEFAULT_TERMINAL_ID);
  }

  /**
   * Idempotent: a till on a flaky connection retries, and a sale that commits and then loses its
   * response must not be rung — and its stock moved — a second time.
   */
  @Post('sales')
  // Resumable: the sale carries its key (P-01), so a key left «in progress» by a crash is taken over
  // after a while and the retry finds the sale it already produced instead of being refused forever.
  @Idempotent({ resumable: true })
  @HasPermission(PERMISSIONS.POS_OPERATE)
  async processSale(
    @Body() dto: ProcessSaleDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const sale = await this.pos.processSale(user.organizationId, user, dto, idempotencyKey);
    return this.pos.withFiscalStamp(user.organizationId, sale);
  }

  @Get('sales')
  @HasPermission(PERMISSIONS.POS_VIEW)
  listSales(
    @Query('shiftId') shiftId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Query('branchId', new ParseUUIDPipe({ optional: true })) branchId?: string,
    @Query('fiscalNumber') fiscalNumber?: string,
  ) {
    // A return is rung on a later shift than its sale: the till finds the ticket by the
    // comprobante printed on it (audit 2026-12-10, #18).
    return this.pos.listSales(user.organizationId, shiftId || undefined, { branchId, actorUserId: user.id, fiscalNumber, actor: user });
  }

  @Get('sales/:id')
  @HasPermission(PERMISSIONS.POS_VIEW)
  @BranchScoped(PosSale)
  async getSale(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    // A reprint carries the e-CF's verification as it stands now: sealed, and the contingency
    // legend gone once the DGII has the document.
    await this.pos.assertMaySeeSale(user.organizationId, { saleId: id }, user);
    return this.pos.withFiscalStamp(user.organizationId, await this.pos.getSale(user.organizationId, id));
  }

  /**
   * Void a sale on a shift that is still open: a supervisor's act, with a reason. The stock goes
   * back and the shift's takings drop by the sale; the void is kept on the shift's report.
   */
  @Post('sales/:id/void')
  @Idempotent()
  @HasPermission(PERMISSIONS.POS_MANAGE_SHIFTS)
  @BranchScoped(PosSale)
  voidSale(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: VoidSaleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.pos.voidSale(user.organizationId, id, dto, user);
  }

  /**
   * Return a sale, whole or in part: the goods back, the money back from this till's open drawer
   * (or to the card or account), and, when the sale carried a comprobante, the credit note that
   * cites it (DO: E34). A supervisor's act, with a reason; any shift's sale, open or closed.
   */
  @Post('sales/:id/returns')
  @Idempotent()
  @HasPermission(PERMISSIONS.POS_MANAGE_SHIFTS)
  @BranchScoped(PosSale)
  returnSale(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: ReturnSaleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.returns.returnSale(user.organizationId, id, dto, user);
  }

  /** Where a ticket stands after its authority rejected it (audit 2026-12-12, N-02). */
  @Get('sales/:id/rejection')
  @HasPermission(PERMISSIONS.POS_VIEW)
  @BranchScoped(PosSale)
  async saleRejection(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    await this.pos.assertMaySeeSale(user.organizationId, { saleId: id }, user);
    return this.rejections.state(user.organizationId, { posSaleId: id });
  }

  /** Send a rejected ticket's e-CF again, corrected: the sale stands, the document is new. */
  @Post('sales/:id/rejection/reissue')
  @Idempotent()
  @HasPermission(PERMISSIONS.POS_MANAGE_SHIFTS)
  @BranchScoped(PosSale)
  reissueRejectedSale(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: ReissueRejectedPosDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.rejections.reissueSale(user.organizationId, id, dto, user.id);
  }

  /** Where a return's credit note stands after its authority rejected it. */
  @Get('returns/:id/rejection')
  @HasPermission(PERMISSIONS.POS_VIEW)
  @BranchScoped(PosSaleReturn)
  async returnRejection(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    await this.pos.assertMaySeeSale(user.organizationId, { returnId: id }, user);
    return this.rejections.state(user.organizationId, { posSaleReturnId: id });
  }

  /** Send a rejected return's credit note again: the refund was made, the note is reissued. */
  @Post('returns/:id/rejection/reissue')
  @Idempotent()
  @HasPermission(PERMISSIONS.POS_MANAGE_SHIFTS)
  @BranchScoped(PosSaleReturn)
  reissueRejectedReturn(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: ReissueRejectedPosDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.rejections.reissueReturn(user.organizationId, id, dto, user.id);
  }

  /** A sale's returns, each with its credit note's verification, for a reprint. */
  @Get('sales/:id/returns')
  @HasPermission(PERMISSIONS.POS_VIEW)
  @BranchScoped(PosSale)
  async listReturns(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    await this.pos.assertMaySeeSale(user.organizationId, { saleId: id }, user);
    return this.returns.listReturns(user.organizationId, id);
  }
}
