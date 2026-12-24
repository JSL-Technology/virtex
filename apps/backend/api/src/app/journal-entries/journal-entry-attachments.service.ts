import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Readable } from 'node:stream';
import { Repository } from 'typeorm';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { ConflictError, NotFoundError } from '../i18n/localized.exception';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';
import { StorageService } from '../storage/storage.service';
import { JournalEntryAttachment } from './entities/journal-entry-attachment.entity';
import { JournalEntry, JournalEntryStatus } from './entities/journal-entry.entity';

/** Entries that never reached the books: their attachments can still be replaced. */
const NOT_YET_EVIDENCE: ReadonlySet<JournalEntryStatus> = new Set([
  JournalEntryStatus.DRAFT,
  JournalEntryStatus.PENDING_APPROVAL,
  JournalEntryStatus.REJECTED,
  JournalEntryStatus.WITHDRAWN,
]);

/** The supporting documents of an entry: kept apart from writing the ledger, which never reads them. */
@Injectable()
export class JournalEntryAttachmentsService {
  constructor(
    @InjectRepository(JournalEntryAttachment)
    private readonly attachmentRepository: Repository<JournalEntryAttachment>,
    @InjectRepository(JournalEntry)
    private readonly entries: Repository<JournalEntry>,
    private readonly storageService: StorageService,
    private readonly reclaimer: StorageReclaimer,
  ) {}

  /** Those of one entry, the first uploaded first. */
  async listOf(journalEntryId: string, organizationId: string): Promise<JournalEntryAttachment[]> {
    await this.statusOf(journalEntryId, organizationId);
    return this.attachmentRepository.find({ where: { journalEntryId, organizationId }, order: { uploadedAt: 'ASC' } });
  }

  async add(
    journalEntryId: string,
    file: InspectedFile<'journalAttachment'>,
    organizationId: string,
    uploadedByUserId: string,
  ): Promise<JournalEntryAttachment> {
    await this.statusOf(journalEntryId, organizationId);

    const storedFile = await this.storageService.upload(file, organizationId);

    // The type recorded is what the bytes are, not what the browser declared: it is the type the
    // attachment is served back with.
    const attachment = this.attachmentRepository.create({
      journalEntryId,
      organizationId,
      fileName: file.fileName,
      fileType: storedFile.mimeType,
      fileSize: storedFile.fileSize,
      storageKey: storedFile.storageKey,
      uploadedByUserId,
    });

    return this.attachmentRepository.save(attachment);
  }

  async open(
    attachmentId: string,
    organizationId: string,
  ): Promise<{
    metadata: JournalEntryAttachment;
    streamable: { stream: Readable; mimeType: string; fileSize: number };
  }> {
    const attachment = await this.attachmentRepository.findOneBy({
      id: attachmentId,
      organizationId,
    });
    if (!attachment) throw new NotFoundError('journal_entries.attachment_not_found');

    const { stream, fileSize, mimeType } = await this.storageService.getStream(
      attachment.storageKey,
    );
    return { metadata: attachment, streamable: { stream, mimeType, fileSize } };
  }

  async remove(
    attachmentId: string,
    organizationId: string,
  ): Promise<void> {
    const attachment = await this.attachmentRepository.findOneBy({
      id: attachmentId,
      organizationId,
    });
    if (!attachment) throw new NotFoundError('journal_entries.attachment_not_found');

    // Supporting evidence is append-only once the entry has reached the books. It could be deleted
    // from a posted — or voided — entry, which is exactly what an auditor must be able to rule out:
    // the tax code keeps supporting records for ten years, and "the invoice was attached, then
    // removed" is indistinguishable from "there never was one". While the entry is still a draft,
    // pending or rejected, a wrong file is simply replaced.
    if (!NOT_YET_EVIDENCE.has(await this.statusOf(attachment.journalEntryId, organizationId))) {
      throw new ConflictError('journal_entries.attachment_of_posted_entry_is_evidence');
    }

    // The row first, then the bytes. The other order left a row pointing at a file that was already
    // gone whenever the delete of the row failed; this one, at worst, leaves an orphaned object.
    await this.attachmentRepository.remove(attachment);
    await this.reclaimer.release([attachment.storageKey], 'journal_entries.attachment_removed');
  }

  private async statusOf(journalEntryId: string, organizationId: string): Promise<JournalEntryStatus> {
    const entry = await this.entries.findOne({ where: { id: journalEntryId, organizationId }, select: ['id', 'status'] });
    if (!entry) throw new NotFoundError('journal_entries.journal_entry_id_not_found', { id: journalEntryId });
    return entry.status;
  }
}
