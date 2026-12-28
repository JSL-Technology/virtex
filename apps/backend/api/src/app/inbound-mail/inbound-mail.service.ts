import { Injectable, Logger } from '@nestjs/common';
import { Environment } from '../config/environment';
import { InjectQueue } from '@nestjs/bullmq';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { randomBytes, randomUUID } from 'crypto';
import { DataSource, In, QueryFailedError, Repository } from 'typeorm';
import { isEmailAddress, isMailDomain } from '@virtex/shared/formats';
import type { InboundMailPurpose, InboundMessageStatus } from '@virtex/shared/types';
import { StorageService } from '../storage/storage.service';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';
import { UploadInspector } from '../common/uploads/upload-inspector';
import { withTenant } from '../shared/tenancy/tenant-job';
import { BadRequestError, ConflictError, NotFoundError } from '../i18n/localized.exception';
import {
  InboundMailHandlerRegistry,
  InboundMailMessage,
  InboundMailReview,
} from '../contracts/inbound-mail/inbound-mail.contract';
import { recordAiProvenance } from '../contracts/ai/provenance.contract';
import { InboundMailbox } from './entities/inbound-mailbox.entity';
import {
  InboundMessage,
  SkippedInboundAttachment,
  StoredInboundAttachment,
} from './entities/inbound-message.entity';
import { MAX_ATTACHMENTS, ParsedInboundMail, senderAllowed, tokenOf } from './inbound-payload';

export const INBOUND_MAIL_QUEUE = 'inbound-mail';

/** The local part of each purpose's address: `bills+…@`, `orders+…@`. */
const LOCAL_PART: Record<InboundMailPurpose, string> = { BILLS: 'bills', ORDERS: 'orders' };

export type ReceiveResult =
  | { accepted: true; messageId: string; duplicate: boolean }
  | { accepted: false; reason: 'unknown_mailbox' | 'sender_not_allowed' | 'not_authenticated' | 'no_content' };

/**
 * A company's mail addresses, and the mail that arrives at them.
 *
 * Receiving is quick and does no reading: the message is authenticated (the webhook signature,
 * then the receiver's SPF/DKIM verdict when it gives one), matched to its company by the token in
 * the address, checked against the mailbox's senders, stored once (by Message-ID) and queued. The
 * module registered for its purpose turns it into drafts in the background.
 *
 * Each attachment is judged by its bytes before it is kept (`UploadInspector`, purpose
 * `inboundMail`): a document or a photo is stored under the type it is, anything else — an
 * executable, a page, an office document with macros — is not stored at all, and is listed with
 * the message as skipped, with why.
 */
@Injectable()
export class InboundMailService {
  private readonly logger = new Logger(InboundMailService.name);

  constructor(
    @InjectRepository(InboundMailbox) private readonly mailboxes: Repository<InboundMailbox>,
    @InjectRepository(InboundMessage) private readonly messages: Repository<InboundMessage>,
    private readonly dataSource: DataSource,
    private readonly storage: StorageService,
    private readonly reclaimer: StorageReclaimer,
    private readonly inspector: UploadInspector,
    private readonly handlers: InboundMailHandlerRegistry,
    private readonly config: Environment,
    @InjectQueue(INBOUND_MAIL_QUEUE) private readonly queue: Queue,
  ) {}

  /** Whether mail can be received at all: a domain to receive at and a secret to verify with. */
  configured(): boolean {
    return !!this.domain() && !!this.config.get('INBOUND_MAIL_WEBHOOK_SECRET');
  }

  domain(): string | null {
    return this.config.get('INBOUND_MAIL_DOMAIN')?.trim().toLowerCase() || null;
  }

  // ── Mailboxes ───────────────────────────────────────────────────────────────

  address(mailbox: Pick<InboundMailbox, 'purpose' | 'token'>): string | null {
    const domain = this.domain();
    return domain ? `${LOCAL_PART[mailbox.purpose]}+${mailbox.token}@${domain}` : null;
  }

  async listMailboxes(organizationId: string) {
    const rows = await this.mailboxes.find({ where: { organizationId } });
    return rows.map((row) => this.publicMailbox(row));
  }

  /**
   * The company's address for a purpose, created if it has none. Asked twice at once it is one
   * address: creating and replacing were the same call, so the second window silently cut off the
   * address the first had just handed out (auditoría V-31).
   */
  async create(organizationId: string, purpose: InboundMailPurpose, userId: string) {
    await this.mailboxes
      .createQueryBuilder()
      .insert()
      .values({ organizationId, purpose, token: newToken(), active: true, allowedSenders: [], createdByUserId: userId })
      .orIgnore()
      .execute();
    return this.publicMailbox(await this.mailboxes.findOneOrFail({ where: { organizationId, purpose } }));
  }

  /** Give the address a new token: the old address stops working. */
  async rotate(organizationId: string, purpose: InboundMailPurpose) {
    const mailbox = await this.mailboxes.findOne({ where: { organizationId, purpose } });
    if (!mailbox) throw new NotFoundError('inbound_mail.mailbox_not_found');
    return this.publicMailbox(await this.mailboxes.save(Object.assign(mailbox, { token: newToken(), active: true })));
  }

  async updateMailbox(organizationId: string, purpose: InboundMailPurpose, change: { active?: boolean; allowedSenders?: string[] }) {
    const mailbox = await this.mailboxes.findOne({ where: { organizationId, purpose } });
    if (!mailbox) throw new NotFoundError('inbound_mail.mailbox_not_found');
    if (change.active !== undefined) mailbox.active = change.active;
    if (change.allowedSenders !== undefined) {
      const cleaned = [...new Set(change.allowedSenders.map((value) => value.trim().toLowerCase()).filter(Boolean))];
      if (!cleaned.every((value) => (value.startsWith('@') ? isMailDomain(value.slice(1)) : isEmailAddress(value)))) {
        throw new BadRequestError('inbound_mail.invalid_sender');
      }
      mailbox.allowedSenders = cleaned.slice(0, 100);
    }
    return this.publicMailbox(await this.mailboxes.save(mailbox));
  }

  private publicMailbox(row: InboundMailbox) {
    return { purpose: row.purpose, address: this.address(row), active: row.active, allowedSenders: row.allowedSenders, updatedAt: row.updatedAt };
  }

  // ── Receiving ───────────────────────────────────────────────────────────────

  async receive(mail: ParsedInboundMail): Promise<ReceiveResult> {
    // A sender whose own domain says the message is forged is not who it claims to be.
    if (mail.authenticated === false) return { accepted: false, reason: 'not_authenticated' };
    const domain = this.domain();
    let found: { mailbox_id: string; organization_id: string; purpose: InboundMailPurpose; allowed_senders: string[] } | undefined;
    for (const recipient of mail.recipients) {
      const token = tokenOf(recipient, domain);
      if (!token) continue;
      [found] = await this.dataSource.query(`SELECT * FROM inbound_mailbox_by_token($1)`, [token]);
      if (found) break;
    }
    if (!found) return { accepted: false, reason: 'unknown_mailbox' };
    if (!senderAllowed(mail.from, found.allowed_senders ?? [])) return { accepted: false, reason: 'sender_not_allowed' };
    // A message whose every attachment is refused is still received: the inbox says what was sent.
    if (!mail.attachments.length && !mail.skipped.length && !mail.text.trim()) return { accepted: false, reason: 'no_content' };
    const mailbox = found;
    const organizationId = mailbox.organization_id;

    const earlier = await this.receivedAs(organizationId, mail.messageId);
    if (earlier) return { accepted: true, messageId: earlier, duplicate: true };
    // Judged and stored before a connection is taken: storing ten attachments takes seconds, and a
    // connection held for them is one fewer for every other request of every company.
    const { attachments, skipped } = await this.keep(organizationId, mail);
    let saved: InboundMessage;
    try {
      saved = await withTenant(this.dataSource, organizationId, () =>
        this.messages.save(
          this.messages.create({
            organizationId,
            mailboxId: mailbox.mailbox_id,
            purpose: mailbox.purpose,
            messageId: mail.messageId,
            fromAddress: mail.from,
            fromName: mail.fromName,
            subject: mail.subject,
            bodyText: mail.text,
            attachments,
            skippedAttachments: skipped,
            status: 'RECEIVED',
            receivedAt: new Date(),
          }),
        ),
      );
    } catch (error) {
      // Nothing will ever refer to what was stored for a message that was not saved.
      await this.discard(attachments);
      // The same message delivered twice at once: the other delivery saved it first.
      const winner = isSameMessage(error) ? await this.receivedAs(organizationId, mail.messageId) : null;
      if (winner) return { accepted: true, messageId: winner, duplicate: true };
      throw error;
    }
    await this.enqueue(saved);
    return { accepted: true, messageId: saved.id, duplicate: false };
  }

  /** The id under which this company already received the message, if it did. */
  private async receivedAs(organizationId: string, messageId: string): Promise<string | null> {
    const existing = await withTenant(this.dataSource, organizationId, () => this.messages.findOne({ where: { organizationId, messageId }, select: { id: true } }));
    return existing?.id ?? null;
  }

  /**
   * The attachments the mailbox keeps, stored as what their bytes are, and the ones it does not,
   * with why. Kept in the order they came, up to `MAX_ATTACHMENTS`; an attachment refused for what
   * it is does not use up a place. When storing one fails, or the malware scanner gives no verdict
   * on one, the ones already stored are removed: the message is not received, the webhook fails,
   * and whatever receives the company's mail has to post it again.
   */
  private async keep(
    organizationId: string,
    mail: ParsedInboundMail,
  ): Promise<{ attachments: StoredInboundAttachment[]; skipped: SkippedInboundAttachment[] }> {
    const attachments: StoredInboundAttachment[] = [];
    const skipped: SkippedInboundAttachment[] = [];
    try {
      for (const candidate of mail.attachments) {
        const verdict = await this.inspector.examine({ originalname: candidate.fileName, buffer: candidate.buffer }, 'inboundMail');
        if ('refused' in verdict) {
          skipped.push({ fileName: candidate.fileName, reason: verdict.refused });
          continue;
        }
        if (attachments.length >= MAX_ATTACHMENTS) {
          skipped.push({ fileName: verdict.file.fileName, reason: 'count' });
          continue;
        }
        const stored = await this.storage.upload(verdict.file, organizationId);
        attachments.push({
          id: randomUUID(),
          fileName: verdict.file.fileName,
          mimeType: stored.mimeType,
          size: stored.fileSize,
          storageKey: stored.storageKey,
        });
      }
    } catch (error) {
      await this.discard(attachments);
      throw error;
    }
    if (skipped.length) {
      this.logger.log(`Inbound message skipped ${skipped.length} attachment(s): ${skipped.map((item) => item.reason).join(', ')}`);
    }
    return { attachments, skipped: [...skipped, ...mail.skipped] };
  }

  /** Removes stored attachments nothing refers to; one the store refuses now is deleted later. */
  private async discard(attachments: StoredInboundAttachment[]): Promise<void> {
    await this.reclaimer.release(
      attachments.map((attachment) => attachment.storageKey),
      'inbound_mail.message_not_received',
    );
  }

  private async enqueue(message: Pick<InboundMessage, 'id' | 'organizationId'>): Promise<void> {
    await this.queue.add(
      'process',
      { organizationId: message.organizationId, messageId: message.id },
      { jobId: `inbound-${message.id}-${Date.now()}`, attempts: 3, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 500, removeOnFail: 500 },
    );
  }

  // ── Processing ──────────────────────────────────────────────────────────────

  /**
   * Hand a message to its purpose's module. Each step that touches the database opens its own
   * tenant connection: the module may spend a minute with a model and must not hold one meanwhile.
   */
  async process(organizationId: string, messageId: string, finalAttempt: boolean): Promise<void> {
    const message = await withTenant(this.dataSource, organizationId, async () => {
      const row = await this.messages.findOne({ where: { id: messageId, organizationId }, relations: ['mailbox'] });
      if (!row || !['RECEIVED', 'FAILED', 'PROCESSING'].includes(row.status)) return null;
      row.status = 'PROCESSING';
      row.attempts += 1;
      return this.messages.save(row);
    });
    if (!message) return;
    const handler = this.handlers.get(message.purpose);
    if (!handler) {
      await this.finish(organizationId, messageId, 'FAILED', 'inbound_mail.no_handler', [], null);
      return;
    }
    try {
      const outcome = await handler.handle(this.toMessage(message));
      await this.finish(organizationId, messageId, outcome.status, outcome.reason ?? null, outcome.records, outcome.review ?? null);
      if (outcome.records.length) {
        await withTenant(this.dataSource, organizationId, async () => {
          for (const record of outcome.records) {
            await recordAiProvenance(this.dataSource.manager, {
              organizationId,
              entityType: record.type,
              entityId: record.id,
              source: 'AI_MAIL',
              detail: { inboundMessageId: messageId, from: message.fromAddress, subject: message.subject },
            });
          }
        });
      }
    } catch (error) {
      this.logger.warn(`Inbound message ${messageId} failed: ${(error as Error)?.message ?? error}`);
      // Kept for a retry; on the last attempt it shows as failed in the inbox, with its retry button.
      await this.finish(organizationId, messageId, finalAttempt ? 'FAILED' : 'RECEIVED', 'inbound_mail.processing_failed', [], null);
      if (!finalAttempt) throw error;
    }
  }

  private toMessage(row: InboundMessage): InboundMailMessage {
    return {
      id: row.id,
      organizationId: row.organizationId,
      purpose: row.purpose,
      from: row.fromAddress,
      fromName: row.fromName,
      subject: row.subject,
      text: row.bodyText,
      receivedAt: row.receivedAt,
      mailboxOwnerUserId: row.mailbox?.createdByUserId ?? null,
      attachments: row.attachments.map((attachment) => ({
        id: attachment.id,
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        size: attachment.size,
        read: () => this.readStored(attachment.storageKey),
      })),
    };
  }

  private async readStored(storageKey: string): Promise<Buffer> {
    const { stream } = await this.storage.getStream(storageKey);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  private finish(
    organizationId: string,
    messageId: string,
    status: InboundMessageStatus,
    reason: string | null,
    records: InboundMessage['records'],
    review: InboundMailReview | null,
  ) {
    return withTenant(this.dataSource, organizationId, () =>
      this.messages.update({ id: messageId, organizationId }, { status, reason, records, review: review as never, processedAt: new Date() }),
    );
  }

  // ── The inbox ───────────────────────────────────────────────────────────────

  async list(organizationId: string, purpose: InboundMailPurpose, statuses?: InboundMessageStatus[], limit = 50) {
    const rows = await this.messages.find({
      where: { organizationId, purpose, ...(statuses?.length ? { status: In(statuses) } : {}) },
      order: { receivedAt: 'DESC' },
      take: Math.min(Math.max(limit, 1), 200),
    });
    return rows.map((row) => ({
      id: row.id,
      from: row.fromAddress,
      fromName: row.fromName,
      subject: row.subject,
      receivedAt: row.receivedAt,
      status: row.status,
      reason: row.reason,
      // What each one is and how it is called: a message read before a screen moved opens the screen of today.
      records: row.records.map(({ type, id, label }) => ({ type, id, label })),
      review: row.review,
      attachments: row.attachments.map(({ id, fileName, mimeType, size }) => ({ id, fileName, mimeType, size })),
      skippedAttachments: row.skippedAttachments ?? [],
    }));
  }

  async retry(organizationId: string, purpose: InboundMailPurpose, id: string): Promise<{ id: string; status: InboundMessageStatus }> {
    const row = await this.messages.findOne({ where: { id, organizationId, purpose } });
    if (!row) throw new NotFoundError('inbound_mail.message_not_found');
    if (!['FAILED', 'NEEDS_REVIEW', 'REJECTED'].includes(row.status)) throw new BadRequestError('inbound_mail.not_retryable');
    row.status = 'RECEIVED';
    row.reason = null;
    await this.messages.save(row);
    await this.enqueue(row);
    return { id: row.id, status: row.status };
  }

  /** A person handled it (or it was not for us): it leaves the inbox. */
  async dismiss(
    organizationId: string,
    purpose: InboundMailPurpose,
    id: string,
    userId: string,
  ): Promise<{ id: string; status: InboundMessageStatus }> {
    const row = await this.messages.findOne({ where: { id, organizationId, purpose } });
    if (!row) throw new NotFoundError('inbound_mail.message_not_found');
    if (row.status === 'DISMISSED') return { id, status: row.status };
    // Only from the status it was read in: a message being read now would come back when it finishes.
    const { affected } = row.status === 'PROCESSING' ? { affected: 0 } : await this.messages.update(
      { id, organizationId, status: row.status },
      { status: 'DISMISSED', statusBeforeDismissal: row.status, resolvedByUserId: userId },
    );
    if (!affected) throw new ConflictError('inbound_mail.still_processing');
    return { id, status: 'DISMISSED' as const };
  }

  /** Takes back a dismissal: the message returns to the inbox as it was. */
  async restore(organizationId: string, purpose: InboundMailPurpose, id: string) {
    const row = await this.messages.findOne({ where: { id, organizationId, purpose } });
    if (!row) throw new NotFoundError('inbound_mail.message_not_found');
    const status = row.statusBeforeDismissal;
    const { affected } = !status ? { affected: 0 } : await this.messages.update(
      { id, organizationId, status: 'DISMISSED' },
      { status, statusBeforeDismissal: null, resolvedByUserId: null },
    );
    if (!status || !affected) throw new ConflictError('inbound_mail.not_archived');
    // Archived before it was read: its turn passed, so it asks for another.
    if (status === 'RECEIVED') await this.enqueue(row);
    return { id, status };
  }

  /** One attachment of a message, to open from the inbox. */
  async attachment(organizationId: string, purpose: InboundMailPurpose, id: string, attachmentId: string) {
    const row = await this.messages.findOne({ where: { id, organizationId, purpose } });
    const attachment = row?.attachments.find((item) => item.id === attachmentId);
    if (!attachment) throw new NotFoundError('inbound_mail.message_not_found');
    const file = await this.storage.getStream(attachment.storageKey);
    return { attachment, file };
  }
}

/** The secret part of an address: whoever knows it can write to the company's inbox. */
const newToken = (): string => randomBytes(16).toString('hex');

/** Whether saving failed because the company already has a message with this Message-ID. */
function isSameMessage(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError = (error as QueryFailedError & { driverError?: { code?: string; constraint?: string } }).driverError;
  return driverError?.code === '23505' && driverError.constraint === 'UQ_inbound_messages_org_message';
}
