import { Injectable, OnModuleInit } from '@nestjs/common';
import { EntityManager, In, Repository } from 'typeorm';
import { BadRequestError, NotFoundError } from '../../i18n/localized.exception';
import { authorityMessagesOf } from '../../markets';
import {
  documentKey,
  type IssuedDocumentRef,
  type ReceivedDocumentAnswer,
  ReceivedDocumentAnswerRegistry,
  type ReceivedDocumentAnswers,
  type ReceivedAnswerRequest,
} from '../../contracts/fiscal-records/received-document-answer.contract';
import { CounterpartyDeliveryStatus, FiscalCounterpartyDelivery } from '../entities/fiscal-counterparty-delivery.entity';
import { CounterpartyVerdict, FiscalDocumentEvent, FiscalDocumentEventKind } from '../entities/fiscal-document-event.entity';
import { FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { ReceivedFiscalDocument, ReceivedFiscalDocumentKind, ReceivedFiscalDocumentStatus } from '../entities/received-fiscal-document.entity';
import { ReceivedAuthorityStatus } from '../../contracts/fiscal-records/received-document-verification.contract';
import { ReceivedDocumentVerificationService } from './received-document-verification.service';
import type { ReceivedAnswersPort } from '../regimes/fiscal-document-events.port';
import { FiscalRegimeRegistry } from '../regimes/fiscal-regime.registry';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/** A customer's answer to a document the company issued to it. */
export interface CustomerAnswer {
  verdict: CounterpartyVerdict;
  reason: string | null;
  customerTaxId: string | null;
  /** Whether the customer itself signed it, rather than a person whose authority is not verified. */
  verified: boolean;
  receivedAt: Date;
}

/** What the authority's copy is owed in: not received, or received and refused. */
const NOT_TAKEN: readonly FiscalSubmissionStatus[] = [
  FiscalSubmissionStatus.PENDING,
  FiscalSubmissionStatus.CONTINGENCY,
  FiscalSubmissionStatus.REJECTED,
  FiscalSubmissionStatus.ERROR,
];

/** What the supplier's copy can still change in by sending it again. */
const NOT_DELIVERED: readonly string[] = [
  CounterpartyDeliveryStatus.PENDING,
  CounterpartyDeliveryStatus.FAILED,
  CounterpartyDeliveryStatus.NOT_RECEIVED,
];

/**
 * The company's answers to the documents its suppliers issued to it, whatever regime they belong to
 * (QA-16): reading them is the same act in every market, and giving one is its regime's
 * (`ReceivedAnswersPort`). Purchasing asks through the registry (ContractsModule), never by
 * importing this module.
 */
@Injectable()
export class ReceivedDocumentAnswersService implements ReceivedDocumentAnswers, OnModuleInit {
  constructor(
    @InjectTenantRepository(FiscalDocumentEvent)
    private readonly events: Repository<FiscalDocumentEvent>,
    @InjectTenantRepository(FiscalCounterpartyDelivery)
    private readonly deliveries: Repository<FiscalCounterpartyDelivery>,
    @InjectTenantRepository(ReceivedFiscalDocument)
    private readonly received: Repository<ReceivedFiscalDocument>,
    private readonly regimes: FiscalRegimeRegistry,
    private readonly verification: ReceivedDocumentVerificationService,
    private readonly registry: ReceivedDocumentAnswerRegistry,
  ) {}

  onModuleInit(): void {
    this.registry.registerAnswers(this);
  }

  /**
   * Answer a received document: accept it, or reject it with a reason. Only one the authority has as
   * valid is answered; asking it is a network call, made outside any transaction, and answered from
   * the document's own record once the authority has said it is accepted.
   */
  async answer(organizationId: string, receivedId: string, request: ReceivedAnswerRequest): Promise<ReceivedDocumentAnswer> {
    const { port, documentNumber } = await this.portFor(organizationId, receivedId);
    const standing = await this.verification.verify(organizationId, receivedId);
    if (standing.checked && (standing.status === ReceivedAuthorityStatus.REJECTED || standing.status === ReceivedAuthorityStatus.NOT_FOUND)) {
      throw new BadRequestError('einvoicing.received.not_accepted_by_authority', { document: documentNumber });
    }
    await port.answer(organizationId, receivedId, request);
    return this.answerOf(organizationId, receivedId);
  }

  /** Send the answer given again to whoever has yet to receive it. */
  async resend(organizationId: string, receivedId: string): Promise<ReceivedDocumentAnswer> {
    const { port } = await this.portFor(organizationId, receivedId);
    await port.resend(organizationId, receivedId);
    return this.answerOf(organizationId, receivedId);
  }

  takesAnswer(countryCode: string, documentType: string | null): boolean {
    return this.regimes.forCountry(countryCode)?.receivedAnswers?.takes(documentType) ?? false;
  }

  async answersOf(organizationId: string, receivedIds: readonly string[]): Promise<Map<string, ReceivedDocumentAnswer>> {
    const answers = new Map<string, ReceivedDocumentAnswer>();
    if (receivedIds.length === 0) return answers;
    const events = await this.events.find({
      where: { organizationId, kind: FiscalDocumentEventKind.COUNTERPARTY_VERDICT, receivedDocumentId: In([...receivedIds]) },
      select: ['id', 'countryCode', 'receivedDocumentId', 'verdict', 'rejectionReason', 'status', 'messages', 'notice', 'createdAt'],
    });
    if (events.length === 0) return answers;
    const deliveries = await this.deliveries.find({
      where: { organizationId, eventId: In(events.map((event) => event.id)) },
      select: ['id', 'eventId', 'status', 'lastError'],
    });
    const deliveryOf = new Map(deliveries.map((delivery) => [delivery.eventId, delivery]));
    for (const event of events) {
      const receivedId = event.receivedDocumentId as string;
      const delivery = deliveryOf.get(event.id);
      const supplierStatus = delivery?.status ?? CounterpartyDeliveryStatus.PENDING;
      answers.set(receivedId, {
        receivedId,
        verdict: event.verdict as CounterpartyVerdict,
        reason: event.rejectionReason ?? null,
        answeredAt: event.createdAt,
        authority: {
          status: event.status,
          messages: authorityMessagesOf(event.countryCode, event.messages),
          notice: event.notice ? { messageKey: event.notice.messageKey, params: event.notice.params ?? {} } : null,
        },
        supplier: { status: supplierStatus, error: delivery?.lastError ?? null },
        resendable: NOT_TAKEN.includes(event.status) || NOT_DELIVERED.includes(supplierStatus),
      });
    }
    return answers;
  }

  async refused(manager: EntityManager, organizationId: string, document: IssuedDocumentRef): Promise<boolean> {
    const issuer = documentKey(document.issuerTaxId);
    if (!issuer) return false;
    return manager.getRepository(FiscalDocumentEvent).exists({
      where: {
        organizationId,
        kind: FiscalDocumentEventKind.COUNTERPARTY_VERDICT,
        verdict: CounterpartyVerdict.REJECTED,
        counterpartyTaxId: issuer,
        documentNumber: documentKey(document.documentNumber),
      },
    });
  }

  /**
   * What the customer answered about a document this company issued: its own verdict, or, while it
   * gave none, the last one signed by a person whose authority to speak for it is not verified.
   */
  async customerAnswerTo(organizationId: string, documentNumber: string): Promise<CustomerAnswer | null> {
    const row = await this.received.findOne({
      where: { organizationId, kind: ReceivedFiscalDocumentKind.COMMERCIAL_APPROVAL, documentNumber },
      select: ['id', 'status', 'rejectionReason', 'buyerTaxId', 'signerVerified', 'receivedAt'],
      order: { signerVerified: 'DESC', receivedAt: 'DESC' },
    });
    if (!row) return null;
    return {
      verdict: row.status === ReceivedFiscalDocumentStatus.ACCEPTED ? CounterpartyVerdict.ACCEPTED : CounterpartyVerdict.REJECTED,
      reason: row.rejectionReason ?? null,
      customerTaxId: row.buyerTaxId ?? null,
      verified: row.signerVerified,
      receivedAt: row.receivedAt,
    };
  }

  private async answerOf(organizationId: string, receivedId: string): Promise<ReceivedDocumentAnswer> {
    const answer = (await this.answersOf(organizationId, [receivedId])).get(receivedId);
    if (!answer) throw new NotFoundError('einvoicing.received.no_answer_given', { document: '' });
    return answer;
  }

  /** What the regime of the document's market does with an answer, where it takes one. */
  private async portFor(organizationId: string, receivedId: string): Promise<{ port: ReceivedAnswersPort; documentNumber: string }> {
    const document = await this.received.findOne({ where: { organizationId, id: receivedId }, select: ['id', 'countryCode', 'documentNumber'] });
    if (!document) throw new NotFoundError('accounts_payable.received_document_not_found');
    const port = this.regimes.forCountry(document.countryCode)?.receivedAnswers;
    if (!port) throw new BadRequestError('einvoicing.market_receives_no_document_events', { country: document.countryCode });
    return { port, documentNumber: document.documentNumber };
  }
}
