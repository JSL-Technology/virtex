import { RequireStepUp, StepUpScope } from '../auth/contracts/step-up.contract';
import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  HttpCode,
  HttpStatus,
  Delete,
} from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { TreasuryService } from './treasury.service';
import { BanksService } from './banks.service';
import { CreateBankDto, UpdateBankDto } from './dto/bank.dto';
import { CreateBankTransferDto } from './dto/create-bank-transfer.dto';
import {
  CashPositionQueryDto,
  CreateBankAccountDto,
  UpdateBankAccountDto,
} from './dto/bank-account.dto';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { PeriodLockGuard } from '../accounting/guards/period-lock.guard';
import { Idempotent } from '../shared/idempotency/idempotent.decorator';
import { InModule } from '../shared/product-scope/product-scope';

/**
 * The treasury surface.
 *
 * There was one route here — `POST /treasury/bank-transfers` — and it carried no permission at all,
 * so any authenticated member of the tenant could move money between ledger accounts and generate
 * the entry for it. Bank accounts had nowhere to be created and the cash position did not exist.
 */
@ApiTags('Treasury')
@ApiBearerAuth()
@InModule('finanzas')
@Controller('treasury')
export class TreasuryController {
  constructor(
    private readonly treasuryService: TreasuryService,
    private readonly banksService: BanksService,
  ) {}

  // ── Bank catalogue ─────────────────────────────────────────────────────────

  @Get('banks')
  @HasPermission(PERMISSIONS.TREASURY_VIEW)
  @ApiOperation({ summary: 'Catálogo de bancos de la organización, con cuántas cuentas tiene en cada uno.' })
  findAllBanks(@CurrentUser() user: AuthenticatedUser) {
    return this.banksService.findAll(user.organizationId);
  }

  @Get('banks/reference')
  @HasPermission(PERMISSIONS.TREASURY_VIEW)
  @ApiOperation({
    summary: 'Cuántos bancos de la lista oficial del país de la empresa faltan en su catálogo.',
  })
  referenceBanksStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.banksService.referenceStatus(user.organizationId);
  }

  // step-up-exempt: adds institutions from the regulator's list and routes nothing, like adding one
  // by hand; it never changes a bank already in the catalogue, so no account's BIC moves.
  @Post('banks/reference-import')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.TREASURY_MANAGE_ACCOUNTS)
  @ApiOperation({
    summary: 'Agrega al catálogo los bancos de la lista oficial del país de la empresa que aún no tiene.',
  })
  importReferenceBanks(@CurrentUser() user: AuthenticatedUser) {
    return this.banksService.importReference(user.organizationId);
  }

  @Get('banks/:id')
  @HasPermission(PERMISSIONS.TREASURY_VIEW)
  findBank(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.banksService.findOne(id, user.organizationId);
  }

  // step-up-exempt: adds an institution to the catalogue and routes nothing. Its BIC reaches a
  // payment only once an account is linked to it, and opening that account asks for the step-up.
  @Post('banks')
  @HasPermission(PERMISSIONS.TREASURY_MANAGE_ACCOUNTS)
  @ApiOperation({ summary: 'Agrega un banco al catálogo.' })
  createBank(@Body() dto: CreateBankDto, @CurrentUser() user: AuthenticatedUser) {
    return this.banksService.create(dto, user.organizationId);
  }

  /**
   * A BIC rewritten here is copied onto every account held at the bank, and payments are routed by
   * it — the same exposure as editing an account number, so the same step-up.
   */
  @Patch('banks/:id')
  @RequireStepUp(StepUpScope.MANAGE_BANK_ACCOUNTS)
  @HasPermission(PERMISSIONS.TREASURY_MANAGE_ACCOUNTS)
  updateBank(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: UpdateBankDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.banksService.update(id, dto, user.organizationId);
  }

  // step-up-exempt: only a bank no account is held at can be deleted (the service refuses the
  // rest), so removing it cannot redirect or interrupt any payment.
  @Delete('banks/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.TREASURY_MANAGE_ACCOUNTS)
  removeBank(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.banksService.remove(id, user.organizationId);
  }

  // ── Bank accounts ──────────────────────────────────────────────────────────

  /**
   * Registers the account, and posts its opening balance if it declares one.
   *
   * `PeriodLockGuard` because that opening balance is a real journal entry, dated whenever the
   * caller says the account was opened: it must not land in a period that has been closed.
   */
  @Post('bank-accounts')
  @UseGuards(PeriodLockGuard)
  @RequireStepUp(StepUpScope.MANAGE_BANK_ACCOUNTS)
  @HasPermission(PERMISSIONS.TREASURY_MANAGE_ACCOUNTS)
  @ApiOperation({ summary: 'Registra una cuenta bancaria de la organización.' })
  createBankAccount(
    @Body() dto: CreateBankAccountDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.treasuryService.createBankAccount(dto, user.organizationId, user.id);
  }

  @Get('bank-accounts')
  @HasPermission(PERMISSIONS.TREASURY_VIEW)
  @ApiOperation({ summary: 'Lista las cuentas bancarias de la organización.' })
  findAllBankAccounts(@CurrentUser() user: AuthenticatedUser) {
    return this.treasuryService.findAllBankAccounts(user.organizationId);
  }

  @Get('bank-accounts/:id')
  @HasPermission(PERMISSIONS.TREASURY_VIEW)
  findBankAccount(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.treasuryService.findBankAccount(id, user.organizationId);
  }

  @Patch('bank-accounts/:id')
  // Rewriting an account number redirects every payment that follows.
  @RequireStepUp(StepUpScope.MANAGE_BANK_ACCOUNTS)
  @HasPermission(PERMISSIONS.TREASURY_MANAGE_ACCOUNTS)
  @ApiOperation({
    summary:
      'Actualiza una cuenta bancaria. La moneda y la cuenta contable no son modificables.',
  })
  updateBankAccount(
    @Param('id', UuidParamPipe) id: string,
    @Body() dto: UpdateBankAccountDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.treasuryService.updateBankAccount(id, dto, user.organizationId);
  }

  // ── Cash position ──────────────────────────────────────────────────────────

  /**
   * How much the tenant has, by account, at a date.
   *
   * The product had no answer to this question: the balance sheet grouped every current asset
   * together, and nothing else read bank balances at all.
   */
  @Get('cash-position')
  @HasPermission(PERMISSIONS.TREASURY_VIEW)
  @ApiOperation({ summary: 'Posición de efectivo por cuenta bancaria a una fecha.' })
  cashPosition(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: CashPositionQueryDto,
  ) {
    // No `?? new Date()`: the default belongs to the tenant's calendar, and the service resolves
    // it there. Building it here read the server's clock, which is UTC in every deployment.
    return this.treasuryService.cashPosition(user.organizationId, query.asOfDate);
  }

  // ── Transfers ──────────────────────────────────────────────────────────────

  @Post('bank-transfers')
  @Idempotent()
  @UseGuards(PeriodLockGuard)
  @RequireStepUp(StepUpScope.MOVE_FUNDS)
  @HttpCode(HttpStatus.CREATED)
  @HasPermission(PERMISSIONS.TREASURY_TRANSFER)
  @ApiOperation({
    summary:
      'Transfiere fondos entre dos cuentas propias, incluso en monedas distintas y con comisión.',
  })
  createTransfer(
    @Body() dto: CreateBankTransferDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.treasuryService.createBankTransfer(dto, user.organizationId, user.id);
  }

  @Get('bank-transfers')
  @HasPermission(PERMISSIONS.TREASURY_VIEW)
  @ApiOperation({ summary: 'Lista las transferencias entre cuentas propias, paginadas.' })
  findAllTransfers(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: PaginationQueryDto,
  ) {
    return this.treasuryService.findAllTransfers(user.organizationId, query);
  }
}
