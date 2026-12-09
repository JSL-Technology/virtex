import { Controller, Get, Param, Post, Body, HttpCode, HttpStatus } from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { YearEndCloseService } from './year-end-close.service';
import { ReopenFiscalYearDto, YearEndCloseDto } from './dto/year-end-close.dto';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { toIsoDate } from '../common/dates';
import { Idempotent } from '../shared/idempotency/idempotent.decorator';
import { InModule } from '../shared/product-scope/product-scope';

@ApiTags('Accounting — Year end')
@ApiBearerAuth()
@InModule('contabilidad')
@Controller('accounting/year-end-close')
export class YearEndCloseController {
  constructor(private readonly yearEndCloseService: YearEndCloseService) {}

  /** What stands between a fiscal year and its close, and what the close will move. */
  @HasPermission(PERMISSIONS.ACCOUNTING_CLOSE_YEAR)
  @Get(':fiscalYearId/readiness')
  readiness(
    @Param('fiscalYearId', UuidParamPipe) fiscalYearId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.yearEndCloseService.readiness(fiscalYearId, user.organizationId);
  }

  @HasPermission(PERMISSIONS.ACCOUNTING_CLOSE_YEAR)
  @Post()
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Cierra el año fiscal: traspasa el resultado a resultados acumulados y abre el siguiente.',
  })
  async closeFiscalYear(
    @Body() closeDto: YearEndCloseDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const closedYear = await this.yearEndCloseService.closeFiscalYear(
      closeDto,
      user.organizationId,
      user.id,
    );
    // A message key, not a Spanish sentence composed here. The response used to carry a literal,
    // which is untranslatable and bypasses the catalogue every other endpoint answers through.
    return {
      messageKey: 'accounting.fiscal_year_ending_has_closed',
      messageParams: { to: toIsoDate(closedYear.endDate) },
      fiscalYear: closedYear,
    };
  }

  /**
   * Reopen a settled year.
   *
   * There was no route and no service method: a closed year was permanent, and an audit adjustment
   * arriving after the close had nowhere to go.
   */
  @HasPermission(PERMISSIONS.ACCOUNTING_REOPEN_YEAR)
  @Post('reopen')
  @Idempotent()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reabre un año fiscal cerrado y revierte el asiento de traspaso de resultados.',
  })
  async reopenFiscalYear(
    @Body() dto: ReopenFiscalYearDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const reopened = await this.yearEndCloseService.reopenFiscalYear(
      dto,
      user.organizationId,
      user.id,
    );
    return {
      messageKey: 'accounting.fiscal_year_ending_has_reopened_closing',
      messageParams: { to: toIsoDate(reopened.endDate) },
      fiscalYear: reopened,
    };
  }
}
