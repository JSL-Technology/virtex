import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ReceivedAnswerVerdict, FiscalSubmissionStatus, CounterpartyDeliveryStatus } from '@virtex/shared/types';
import { InternalServerError, ServiceUnavailableError } from '../../i18n/localized.exception';
import type { AuthorityMessageView } from '../../markets';

/**
 * The company's answer to a document a supplier issued to it — conformity, or a formal dispute — as
 * Purchasing and electronic invoicing share it (QA-16).
 *
 * Electronic invoicing owns the answer: it is signed, delivered to the supplier and copied to the
 * authority. Purchasing owns the purchase. Each has a say in what the other may do — a document the
 * company refused is not a purchase, and one already recorded as a purchase is not refused — and
 * neither imports the other: both ask through the registry below.
 */

/** A document a supplier issued, named as the supplier numbers it. */
export interface IssuedDocumentRef {
  /** The issuer's identifier; compared without its punctuation. */
  issuerTaxId: string;
  documentNumber: string;
}


/** The company's answer to a received document, as a person gives it. */
export interface ReceivedAnswerRequest {
  verdict: ReceivedAnswerVerdict;
  /** Mandatory when the verdict is a rejection. */
  reason?: string | null;
  /** Who gives it. */
  declaredBy?: string | null;
}

/** The answer the company gave to a received document, and where it stands with each addressee. */
export interface ReceivedDocumentAnswer {
  receivedId: string;
  verdict: ReceivedAnswerVerdict;
  /** Why it was refused; null on a conformity. */
  reason: string | null;
  answeredAt: Date;
  /** The copy the authority receives. */
  authority: {
    status: FiscalSubmissionStatus;
    messages: AuthorityMessageView[];
    /** This application's own notice — the authority could not be reached — never the authority's words. */
    notice: { messageKey: string; params: Record<string, unknown> } | null;
  };
  /** The answer itself, delivered to the supplier's service. */
  supplier: { status: CounterpartyDeliveryStatus; error: string | null };
  /** Whether one of the two has yet to receive it, so a person may send it again now. */
  resendable: boolean;
}

export interface ReceivedDocumentAnswers {
  /** Give the answer: it reaches the supplier, with a copy to the authority. Network calls: outside any transaction. */
  answer(organizationId: string, receivedId: string, request: ReceivedAnswerRequest): Promise<ReceivedDocumentAnswer>;
  /** Send the answer given again, now, to whoever has yet to receive it. */
  resend(organizationId: string, receivedId: string): Promise<ReceivedDocumentAnswer>;
  /** The answers given to these received documents, by the received document's id. */
  answersOf(organizationId: string, receivedIds: readonly string[]): Promise<Map<string, ReceivedDocumentAnswer>>;
  /** Whether the market takes an answer to a received document of this type (`31`, `33`…). */
  takesAnswer(countryCode: string, documentType: string | null): boolean;
  /**
   * Whether the company refused this document. Read in the caller's transaction, which holds the
   * document's lock ({@link lockSupplierDocument}): it cannot be refused until that one ends.
   */
  refused(manager: EntityManager, organizationId: string, document: IssuedDocumentRef): Promise<boolean>;
}

export interface RecordedPurchases {
  /**
   * The live purchase recorded from this document, if any. Read in the caller's transaction, which
   * holds the document's lock ({@link lockSupplierDocument}): none can be recorded until it ends.
   */
  purchaseOf(manager: EntityManager, organizationId: string, document: IssuedDocumentRef): Promise<{ id: string } | null>;
}

/**
 * Where each side registers. A deployment without electronic invoicing has no answers, and one
 * without Purchasing has no purchases: asking an absent side answers «none», it does not fail.
 */
@Injectable()
export class ReceivedDocumentAnswerRegistry {
  private answers: ReceivedDocumentAnswers | null = null;
  private purchases: RecordedPurchases | null = null;

  registerAnswers(answers: ReceivedDocumentAnswers): void {
    if (this.answers && this.answers !== answers) throw new InternalServerError('errors.internal');
    this.answers = answers;
  }

  registerPurchases(purchases: RecordedPurchases): void {
    if (this.purchases && this.purchases !== purchases) throw new InternalServerError('errors.internal');
    this.purchases = purchases;
  }

  answer(organizationId: string, receivedId: string, request: ReceivedAnswerRequest): Promise<ReceivedDocumentAnswer> {
    return this.giving().answer(organizationId, receivedId, request);
  }

  resend(organizationId: string, receivedId: string): Promise<ReceivedDocumentAnswer> {
    return this.giving().resend(organizationId, receivedId);
  }

  /** Giving an answer needs somebody to sign and send it: unlike reading, it is refused without one. */
  private giving(): ReceivedDocumentAnswers {
    if (!this.answers) throw new ServiceUnavailableError('einvoicing.received.no_answering_service');
    return this.answers;
  }

  async answersOf(organizationId: string, receivedIds: readonly string[]): Promise<Map<string, ReceivedDocumentAnswer>> {
    if (!this.answers || receivedIds.length === 0) return new Map();
    return this.answers.answersOf(organizationId, receivedIds);
  }

  takesAnswer(countryCode: string, documentType: string | null): boolean {
    return this.answers?.takesAnswer(countryCode, documentType) ?? false;
  }

  async refused(manager: EntityManager, organizationId: string, document: IssuedDocumentRef): Promise<boolean> {
    return this.answers ? this.answers.refused(manager, organizationId, document) : false;
  }

  async purchaseOf(manager: EntityManager, organizationId: string, document: IssuedDocumentRef): Promise<{ id: string } | null> {
    return this.purchases ? this.purchases.purchaseOf(manager, organizationId, document) : null;
  }
}

/** An identifier or a number as it is compared: letters and digits, upper-cased. */
export function documentKey(value: string | null | undefined): string {
  return (value ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/**
 * One transaction at a time per supplier document of a company, held to the end of the caller's:
 * whoever records a purchase from it, corrects one, or refuses it, sees what the other decided.
 */
export async function lockSupplierDocument(manager: EntityManager, organizationId: string, issuerKey: string, numberKey: string): Promise<void> {
  await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`vendor-bill-document:${organizationId}:${issuerKey}:${numberKey}`]);
}
