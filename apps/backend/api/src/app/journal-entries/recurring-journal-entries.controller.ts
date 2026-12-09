
import {
  Controller,
  Get,
  Post,
  Body,
  Patch,
  Param,
  Delete,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity/user.entity';
import { RecurringJournalEntriesService } from './recurring-journal-entries.service';
import {
  CreateRecurringJournalEntryDto,
  UpdateRecurringJournalEntryDto,
} from './dto/recurring-and-templates.dto';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';

@InModule('contabilidad')
@Controller('recurring-journal-entries')
export class RecurringJournalEntriesController {
  constructor(
    private readonly recurringService: RecurringJournalEntriesService,
  ) {}

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_CREATE)
  @Post()
  create(
    @Body() createDto: CreateRecurringJournalEntryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recurringService.create(createDto, user.organizationId);
  }

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_VIEW)
  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.recurringService.findAll(user.organizationId);
  }

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_VIEW)
  @Get(':id')
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.recurringService.findOne(id, user.organizationId);
  }

  /** The entries it has posted, newest first. */
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_VIEW)
  @Get(':id/entries')
  postedEntries(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.recurringService.postedEntries(id, user.organizationId);
  }

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_EDIT)
  @Patch(':id')
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() updateDto: UpdateRecurringJournalEntryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.recurringService.update(id, updateDto, user.organizationId);
  }

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_EDIT)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.recurringService.remove(id, user.organizationId);
  }
}

