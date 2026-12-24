import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Put, Query } from '@nestjs/common';
import { CurrentUser } from '../../security/decorators/current-user.decorator';
import { HasPermission } from '../../security/decorators/permissions.decorator';
import { AuthenticatedUser } from '../../security/principal';
import { PERMISSIONS } from '../../shared/permissions';
import { InModule } from '../../shared/product-scope/product-scope';
import { DecideObligationDto, FilingDeadlinesQueryDto, FilingRemindersDto, MarkFiledDto } from '../dto/filing-deadlines.dto';
import { FilingCalendarView, FilingDeadlinesService } from './filing-deadlines.service';

/**
 * When each of the company's returns is due. Saying that one was filed, or that the company does
 * not file it, silences its reminders: it takes the permission that closes the month, not the one
 * that reads the reports.
 */
@InModule('ventas')
@Controller('compliance/deadlines')
export class FilingDeadlinesController {
  constructor(private readonly deadlines: FilingDeadlinesService) {}

  @Get()
  @HasPermission(PERMISSIONS.REPORTS_VIEW_FINANCIAL)
  calendar(@Query() { from, to }: FilingDeadlinesQueryDto, @CurrentUser() user: AuthenticatedUser): Promise<FilingCalendarView> {
    return this.deadlines.calendar(user.organizationId, from, to);
  }

  @Put('reminders')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.ACCOUNTING_CLOSE_PERIOD)
  remindOn(@Body() dto: FilingRemindersDto, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.deadlines.remindOn(user.organizationId, dto.reminderDays, user.id);
  }

  @Put('obligations/:code')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.ACCOUNTING_CLOSE_PERIOD)
  decide(@Param('code') code: string, @Body() dto: DecideObligationDto, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.deadlines.decide(user.organizationId, code, dto.applies, user.id);
  }

  @Put('obligations/:code/:period/filed')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.ACCOUNTING_CLOSE_PERIOD)
  markFiled(@Param('code') code: string, @Param('period') period: string, @Body() dto: MarkFiledDto, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.deadlines.markFiled(user.organizationId, code, period, { filedOn: dto.filedOn, reference: dto.reference?.trim() || null }, user.id);
  }

  @Delete('obligations/:code/:period/filed')
  @HttpCode(HttpStatus.NO_CONTENT)
  @HasPermission(PERMISSIONS.ACCOUNTING_CLOSE_PERIOD)
  unmark(@Param('code') code: string, @Param('period') period: string, @CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.deadlines.unmark(user.organizationId, code, period, user.id);
  }
}
