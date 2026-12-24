
import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  Query,
  UploadedFile,
  UploadedFiles,
  Patch,
  Delete,
  StreamableFile,
  HttpCode,
  HttpStatus,
  Res,
  Headers,
} from '@nestjs/common';
import { UuidParamPipe } from '../common/pipes/uuid-param.pipe';
import { storedFileResponse } from '../common/http/file-response';
import type { HttpResponse } from '../common/http/http.types';
import { ReceivesFile, ReceivesFiles } from '../common/uploads/receives-upload.decorator';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { JournalEntriesService } from './journal-entries.service';
import { CreateJournalEntryDto } from './dto/create-journal-entry.dto';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { HasPermission } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { JournalEntryListQueryDto } from './dto/journal-entry-list-query.dto';
import { PeriodLockGuard } from '../accounting/guards/period-lock.guard';
import {
  UpdateJournalEntryDto,
  ReverseJournalEntryDto,
} from './dto/journal-entry-actions.dto';
import { JournalEntryAttachmentsService } from './journal-entry-attachments.service';
import { JournalEntryImportService } from './journal-entry-import.service';
import { JournalEntryQueriesService } from './journal-entry-queries.service';
import { ConfirmImportDto, PreviewImportRequestDto } from './dto/journal-entry-import.dto';
import { AuthenticatedUser } from '../security/principal';
import { Idempotent } from '../shared/idempotency/idempotent.decorator';
import { entryKeyOfRequest } from './entry-request-key';
import { InModule } from '../shared/product-scope/product-scope';

@InModule('contabilidad')
@Controller('journal-entries')
export class JournalEntriesController {
  constructor(
    private readonly journalEntriesService: JournalEntriesService,
    private readonly queries: JournalEntryQueriesService,
    private readonly attachments: JournalEntryAttachmentsService,
    private readonly importService: JournalEntryImportService,
  ) {}

  // Idempotent: a double submit of a manual entry posted it twice. Resumable (P-01, extended): the
  // entry carries the request's key, so a retry after a crash between the commit and the record of
  // completion finds the entry it already posted instead of being refused for good.
  @Post()
  @Idempotent({ resumable: true })
  @UseGuards(PeriodLockGuard)
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_CREATE)
  async create(
    @Body() createJournalEntryDto: CreateJournalEntryDto,
    @CurrentUser() user: AuthenticatedUser,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const entry = await this.journalEntriesService.create(createJournalEntryDto, user.organizationId, {
      actorUserId: user.id,
      idempotencyKey: entryKeyOfRequest(idempotencyKey),
    });
    return this.asRead(entry.id, user);
  }

  @Get()
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_VIEW)
  findAll(@CurrentUser() user: AuthenticatedUser, @Query() query: JournalEntryListQueryDto) {
    return this.queries.findAll(user.organizationId, query);
  }

  @Get(':id')
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_VIEW)
  findOne(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.queries.findOne(id, user.organizationId);
  }

  @Patch(':id')
  @UseGuards(PeriodLockGuard)
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_EDIT)
  async update(
    @Param('id', UuidParamPipe) id: string,
    @Body() updateDto: UpdateJournalEntryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const entry = await this.journalEntriesService.update(id, user.organizationId, updateDto, { actorUserId: user.id });
    return this.asRead(entry.id, user);
  }

  @Post(':id/reverse')
  @Idempotent()
  @UseGuards(PeriodLockGuard)
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_REVERSE)
  async reverse(
    @Param('id', UuidParamPipe) id: string,
    @Body() reverseDto: ReverseJournalEntryDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    const entry = await this.journalEntriesService.reverse(id, user.organizationId, reverseDto, { actorUserId: user.id });
    return this.asRead(entry.id, user);
  }
  
  /** Take back an entry still waiting for approval. Only whoever proposed it. */
  @Post(':id/withdraw')
  @HttpCode(HttpStatus.OK)
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_CREATE)
  async withdraw(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    await this.journalEntriesService.withdraw(id, user.organizationId, user.id);
    return this.asRead(id, user);
  }

  /** Reverse an accrual by hand on its due date, without waiting for the nightly run. */
  @Post(':id/create-reversal')
  @Idempotent()
  @HttpCode(HttpStatus.CREATED)
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_REVERSE)
  async createReversal(@Param('id', UuidParamPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    const entry = await this.journalEntriesService.createReversalEntry(id, user.organizationId, { actorUserId: user.id });
    return this.asRead(entry.id, user);
  }

  /**
   * The entry as `GET /journal-entries/:id` answers it, read after the write committed (FIN-JE-03).
   *
   * Each route answered with the entity it had in hand: the create, the entity built before posting,
   * its lines carrying the entry back in its intermediate state (`Draft`, no number) beside an entry
   * already `Posted`; a replayed request, whatever the first had stored. One representation now, the
   * same on the first request, on a replay and on a read.
   */
  private asRead(id: string, user: AuthenticatedUser) {
    return this.queries.findOne(id, user.organizationId);
  }

  /**
   * The column names of an uploaded file, so the caller can map them.
   *
   * `getFileHeaders` existed on the service and had no route, so the mapping screen had nothing to
   * offer the user and the client sent no mapping at all — which the preview route rejects, since
   * `columnMapping` is required. The import was unreachable from the product.
   */
  @Post('import/headers')
  @HttpCode(HttpStatus.OK)
  @ReceivesFile('file', 'journalImport')
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_CREATE)
  readImportHeaders(@UploadedFile() file: InspectedFile<'journalImport'>) {
    return this.importService.getFileHeaders(file);
  }

  @Post('import/preview')
  @ReceivesFile('file', 'journalImport')
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_CREATE)
  previewImportFromCsv(
    @UploadedFile() file: InspectedFile<'journalImport'>,
    @Body() mapping: PreviewImportRequestDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.importService.preview(file, mapping, user.organizationId, user.id);
  }

  @Post('import/confirm')
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_CREATE)
  confirmImport(
    @Body() confirmDto: ConfirmImportDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.importService.confirm(confirmDto, user.organizationId, user.id);
  }

  @Post(':id/attachments')
  @ReceivesFiles('files', 'journalAttachment', 10)
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_EDIT)
  uploadAttachments(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFiles() files: InspectedFile<'journalAttachment'>[],
  ) {
    return Promise.all(files.map((file) => this.attachments.add(id, file, user.organizationId, user.id)));
  }

  @Get(':id/attachments')
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_VIEW)
  async getAttachments(
    @Param('id', UuidParamPipe) id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.attachments.listOf(id, user.organizationId);
  }

  @Get('attachments/:attachmentId/download')
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_VIEW)
  async downloadAttachment(
    @Param('attachmentId', UuidParamPipe) attachmentId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) reply: HttpResponse,
  ): Promise<StreamableFile> {
    const { metadata, streamable } =
      await this.attachments.open(
        attachmentId,
        user.organizationId,
      );

    // The type the row recorded at upload, not what storage infers from the object.
    return storedFileResponse(
      reply,
      { stream: streamable.stream, fileSize: streamable.fileSize, fileName: metadata.fileName, mimeType: metadata.fileType },
      'download',
    );
  }

  @Delete('attachments/:attachmentId')
  @HasPermission(PERMISSIONS.JOURNAL_ENTRIES_EDIT)
  async deleteAttachment(
    @Param('attachmentId', UuidParamPipe) attachmentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    await this.attachments.remove(
      attachmentId,
      user.organizationId,
    );
    return { messageKey: 'journal_entries.attachment_deleted' };
  }
}