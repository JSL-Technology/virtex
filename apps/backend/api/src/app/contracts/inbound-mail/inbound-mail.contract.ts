import { Injectable } from '@nestjs/common';
import type { RecordDestinationType, InboundMailPurpose, AttachmentRefusal } from '@virtex/shared/types';

/**
 * An attachment the mailbox kept. Its type and name are what its bytes are (`UploadInspector`, for
 * the `inboundMail` purpose), never what the sender declared; a handler still reads it for its own
 * purpose, which may take less.
 */
export interface InboundMailAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  /** Reads the bytes from storage. */
  read(): Promise<Buffer>;
}

/**
 * A kept attachment a handler did not read, and why: listed in the outcome's `review.unread`, so
 * the inbox can say it, instead of the document vanishing from what was made of the message.
 * `count` is an attachment beyond the most the handler reads from one message; `not_in_plan` and
 * `reader_unavailable`, one only a model could read, where the plan has none or it did not answer.
 */
export interface UnreadAttachment {
  attachmentId: string;
  fileName: string;
  reason: AttachmentRefusal;
}

export interface InboundMailMessage {
  id: string;
  organizationId: string;
  purpose: InboundMailPurpose;
  from: string;
  fromName: string | null;
  subject: string;
  /** The plain-text body (HTML reduced to text), at most 20,000 characters. */
  text: string;
  receivedAt: Date;
  attachments: InboundMailAttachment[];
  /** Who set up the address: the person a draft is assigned to when nobody else is obvious. */
  mailboxOwnerUserId: string | null;
}

/**
 * What a person needs to finish a message: each handler's own details (a bill suggestion to open
 * in the form under `bills`, a read order under `order`) and, under `unread`, the attachments the
 * handler could not read.
 */
export interface InboundMailReview {
  unread?: UnreadAttachment[];
  [detail: string]: unknown;
}

/** What a handler made of a message. */
export interface InboundMailOutcome {
  /** PROCESSED: drafts created; NEEDS_REVIEW: read, but a person must finish it; REJECTED: nothing to do. */
  status: 'PROCESSED' | 'NEEDS_REVIEW' | 'REJECTED';
  /** Why, as an i18n key, when not processed. */
  reason?: string;
  /** The records made, to link from the inbox and to record their provenance. */
  records: Array<{ type: RecordDestinationType; id: string; label: string }>;
  /** What a person needs to finish it, and the attachments the handler could not read. */
  review?: InboundMailReview;
}

export interface InboundMailHandler {
  purpose: InboundMailPurpose;
  handle(message: InboundMailMessage): Promise<InboundMailOutcome>;
}

@Injectable()
export class InboundMailHandlerRegistry {
  private readonly handlers = new Map<InboundMailPurpose, InboundMailHandler>();

  register(handler: InboundMailHandler): void {
    if (this.handlers.has(handler.purpose)) throw new Error(`Inbound mail handler for ${handler.purpose} registered twice`);
    this.handlers.set(handler.purpose, handler);
  }

  get(purpose: InboundMailPurpose): InboundMailHandler | undefined {
    return this.handlers.get(purpose);
  }
}
