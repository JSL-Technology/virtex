import type { ReceivedAnswerRequest } from '../../contracts/fiscal-records/received-document-answer.contract';
import type { FiscalDocumentEvent } from '../entities/fiscal-document-event.entity';

export interface SequenceVoidRequest {
  /** A document-type code, not `NcfType`: the boundary carries a plain string now (C-03). */
  type: string;
  /** First sequence number of the stretch, inclusive. */
  from: number;
  /** Last sequence number of the stretch, inclusive. */
  to: number;
  /** Who closes them. */
  declaredBy?: string | null;
}

/**
 * The two declarations ABOUT documents every authority has in some form — answering a document a
 * counterparty issued, and declaring authorised numbers that will never be used — as the door asks
 * a regime for them. Each regime builds, seals and transmits them in its own schema. The shape is
 * not invented here: it is the one `fiscal_document_events` already records, with the kinds and the
 * verdicts as facts and the codes written by the market (§2.11).
 *
 * Only the Dominican regime implements them today, which is why they are OPTIONAL members of the
 * adapter: a market that does not answer for one says so by not having it, and the door says that
 * plainly instead of naming one country's service.
 */
export interface NumberRangeVoidsPort {
  /** Why the authority takes no such declaration where the company works, as a message; null where it does. */
  limitation(organizationId: string): Promise<{ messageKey: string; params: Record<string, unknown> } | null>;
  /** Declare a stretch of an authorised range as annulled. */
  voidRange(organizationId: string, request: SequenceVoidRequest): Promise<FiscalDocumentEvent>;
}

/**
 * Answering a document the company holds as received. The document is named by its record, never by
 * figures typed again: its issuer, number, date and total are the ones it states (QA-16).
 */
export interface ReceivedAnswersPort {
  /** Whether the authority takes an answer to a document of this type, as the document states it. */
  takes(documentType: string | null): boolean;
  /** Give the answer, or correct one that nobody has received. */
  answer(organizationId: string, receivedId: string, request: ReceivedAnswerRequest): Promise<FiscalDocumentEvent>;
  /** Send the answer given again, now, to whoever has yet to receive it. */
  resend(organizationId: string, receivedId: string): Promise<FiscalDocumentEvent>;
}
