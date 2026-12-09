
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
import { JournalEntryTemplatesService } from './journal-entry-templates.service';
import { CreateJournalEntryTemplateDto, UpdateJournalEntryTemplateDto, CreateJournalEntryFromTemplateDto } from './dto/recurring-and-templates.dto';
import { AuthenticatedUser } from '../security/principal';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { InModule } from '../shared/product-scope/product-scope';

@InModule('contabilidad')
@Controller('journal-entry-templates')
export class JournalEntryTemplatesController {
  constructor(private readonly templatesService: JournalEntryTemplatesService) {}

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_CREATE)
  @Post()
  create(@Body() createDto: CreateJournalEntryTemplateDto, @CurrentUser() user: AuthenticatedUser) {
    return this.templatesService.create(createDto, user.organizationId);
  }

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_VIEW)
  @Get()
  findAll(@CurrentUser() user: AuthenticatedUser) {
    return this.templatesService.findAll(user.organizationId);
  }

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_VIEW)
  @Get(':id')
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.templatesService.findOne(id, user.organizationId);
  }

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_EDIT)
  @Patch(':id')
  update(
    @Param('id', UuidParamPipe) id: string,
    @Body() updateDto: UpdateJournalEntryTemplateDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.templatesService.update(id, updateDto, user.organizationId);
  }

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_EDIT)
  @Delete(':id')
  remove(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.templatesService.remove(id, user.organizationId);
  }

  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_CREATE)
  @Post(':id/create-entry')
  @HttpCode(HttpStatus.CREATED)
  createEntryFromTemplate(
    @Param('id', UuidParamPipe) id: string,
    @Body() createEntryDto: CreateJournalEntryFromTemplateDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.templatesService.createEntryFromTemplate(id, createEntryDto, user.organizationId,
      user.id,);
  }
}