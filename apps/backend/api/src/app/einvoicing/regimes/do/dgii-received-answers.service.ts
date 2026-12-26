import { Injectable, Logger } from '@nestjs/common';
import { EntityManager, In, IsNull, Not, Repository } from 'typeorm';
import { CounterpartyVerdict, FiscalDocumentEvent, FiscalDocumentEventKind, TAKEN_BY_THE_AUTHORITY } from '../../entities/fiscal-document-event.entity';
import { CounterpartyDeliveryStatus } from '../../entities/fiscal-counterparty-delivery.entity';
import { FiscalSubmissionStatus } from '../../entities/fiscal-submission.entity';
import {
  ReceivedFiscalDocument,
  ReceivedFiscalDocumentKind,
  ReceivedFiscalDocumentStatus,
} from '../../entities/received-fiscal-document.entity';
import { counterpartyVerdictCodeFor } from '../../../markets';
import {
  documentKey,
  lockSupplierDocument,
  ReceivedDocumentAnswerRegistry,
  type ReceivedAnswerRequest,
} from '../../../contracts/fiscal-records/received-document-answer.contract';
import type { LoadedCertificate } from '../../services/certificate-vault.service';
import { runAsTenantJob } from '../../../shared/tenancy/tenant-job';
import { dayFirstTimestamp, isoToDayFirstDate, organizationTimeZone } from '../../../shared/fiscal-clock';
import { BadRequestError, ConflictError, NotFoundError } from '../../../i18n/localized.exception';
import type { ReceivedAnswersPort } from '../fiscal-document-events.port';
import { DgiiCounterpartyDeliveryService, DELIVERABLE_TYPES } from './dgii-counterparty-delivery.service';
import { DGII_EVENT_ORIGIN, DgiiEventTransmission, type DgiiTaxpayer, digitsOf, OWED_TO_THE_AUTHORITY, TRANSMISSION_LEASE_MS } from './dgii-event-transmission';
import { DgiiEventXmlBuilder } from './dgii-event-xml.builder';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { DgiiTransportService } from './dgii-transport.service';
import { EcfSignerService } from './ecf-signer.service';
import { elementTexts } from './xml-scan';
import { InjectTenantRepository, TenantUnitOfWork } from '../../../shared/tenancy/tenant-unit-of-work';

/**
 * How long the person who answers waits for the supplier's own service once the DGII has its copy.
 * The delivery is owed from the moment the answer is recorded: past this it goes on by itself, and
 * the outbox retries it whatever becomes of the attempt.
 */
const SUPPLIER_GRACE_MS = 8_000;

/**
 * The company's answer to an e-CF a supplier issued to it: the commercial approval or rejection
 * (ACECF).
 *
 * It is «la respuesta que el comprador deberá enviar al emisor», optional, «de la cual deberá
 * expedir una copia a la DGII» (*Formato Aprobación Comercial* v1.0, §1; *Informe Técnico e-CF*,
 * §8, steps 5 and 6). What was built sent the DGII its copy and never told the supplier, recorded
 * the DGII's refusal of it as «sent», left an answer an outage had stopped there for good, and took
 * the document's number, date and total from whoever typed them (QA-16). Now:
 *
 *  1. The document answered is the one the company HOLDS, and what the answer states of it — issuer,
 *     number, date, total — is what the document says.
 *  2. It is answered only once the DGII has it as accepted, which is the only kind it takes an
 *     approval of (same document, note 10): `ReceivedDocumentAnswersService` asks first.
 *  3. The answer is built, checked against its XSD and signed before anything is recorded: what the
 *     company has to fix — no certificate, an expired one — is told to the person, and nothing is
 *     left half given.
 *  4. One short transaction records it with its signed XML and owes it to the supplier
 *     (`fiscal_counterparty_deliveries`), under the document's lock: a purchase already entered from
 *     it is not refused, and one refused is not entered meanwhile.
 *  5. The supplier and the DGII then receive the same signed XML, each on its own schedule: what an
 *     outage stops is sent again without anybody asking.
 *
 * An answer somebody holds stands: neither the format nor the services define a second one that
 * replaces it, and an e-CF rejected here is annulled by its issuer with a credit note (*Informe
 * Técnico e-CF*, §10). One that certainly reached nobody can still be corrected.
 */
@Injectable()
export class DgiiReceivedAnswersService implements ReceivedAnswersPort {
  private readonly logger = new Logger(DgiiReceivedAnswersService.name);

  constructor(
    @InjectTenantRepository(FiscalDocumentEvent)
    private readonly events: Repository<FiscalDocumentEvent>,
    @InjectTenantRepository(ReceivedFiscalDocument)
    private readonly received: Repository<ReceivedFiscalDocument>,
    private readonly transmission: DgiiEventTransmission,
    private readonly signer: EcfSignerService,
    private readonly builder: DgiiEventXmlBuilder,
    private readonly schema: DgiiSchemaValidatorService,
    private readonly transport: DgiiTransportService,
    private readonly deliveries: DgiiCounterpartyDeliveryService,
    /** Whether Purchasing has already recorded a purchase from the document. */
    private readonly documents: ReceivedDocumentAnswerRegistry,
    private readonly db: TenantUnitOfWork,
  ) {}

  /**
   * The types an approval answers: the same ones their issuer delivers to a receptor. The DGII
   * refuses it for the rest («Aprobación Comercial no es requerida para este tipo de e-CF»).
   */
  takes(documentType: string | null): boolean {
    return DELIVERABLE_TYPES.includes(`E${(documentType ?? '').replace(/^E/i, '')}`);
  }

  async answer(organizationId: string, receivedId: string, request: ReceivedAnswerRequest): Promise<FiscalDocumentEvent> {
    const reason = request.verdict === CounterpartyVerdict.REJECTED ? (request.reason ?? '').trim() : null;
    if (reason === '') throw new BadRequestError('einvoicing.do.commercial_rejection_must_state_reason_dgii');
    const org = await this.transmission.requireTaxpayer(organizationId);
    const document = await this.answerable(org, receivedId);

    const given = await this.answerTo(this.events.manager, document);
    if (given && given.verdict === request.verdict && (given.rejectionReason ?? null) === reason) {
      return (await this.isOwed(given)) ? this.resendGiven(org, document, given) : given;
    }
    if (given) await this.assertReachedNobody(this.events.manager, given);

    const certificate = await this.transmission.certificateOf(org);
    const payload = await this.seal(org, document, { verdict: CounterpartyVerdict[request.verdict], reason, givenAt: null }, certificate);
    const event = await this.record(document, { ...request, reason }, payload);
    return this.send(org, event, { claimed: true });
  }

  async resend(organizationId: string, receivedId: string): Promise<FiscalDocumentEvent> {
    const org = await this.transmission.requireTaxpayer(organizationId);
    const document = await this.answerable(org, receivedId);
    const given = await this.answerTo(this.events.manager, document);
    if (!given) throw new NotFoundError('einvoicing.received.no_answer_given', { document: document.documentNumber });
    if (!(await this.isOwed(given))) throw new ConflictError('einvoicing.received.answer_already_delivered', { document: document.documentNumber });
    return this.resendGiven(org, document, given);
  }

  /**
   * Send the DGII again the copies an outage kept from it: what the reconciler runs for each
   * company. A refusal waits for a person, who sees why. The supplier's own copy is the delivery
   * outbox's to retry.
   */
  async resendOwed(organizationId: string, limit = 10): Promise<number> {
    const due = await this.events.find({
      where: {
        organizationId,
        kind: FiscalDocumentEventKind.COUNTERPARTY_VERDICT,
        receivedDocumentId: Not(IsNull()),
        payload: Not(IsNull()),
        status: In([...OWED_TO_THE_AUTHORITY]),
      },
      order: { createdAt: 'ASC' },
      take: limit,
    });
    if (!due.length) return 0;
    const org = await this.transmission.requireTaxpayer(organizationId);
    let sent = 0;
    for (const event of due) {
      const outcome = await this.copyToAuthority(org, event, false);
      if (!outcome) continue;
      sent += 1;
      // The authority cannot be reached: the rest wait for the next pass.
      if (outcome.status === FiscalSubmissionStatus.CONTINGENCY) break;
    }
    return sent;
  }

  // ── The document answered ──────────────────────────────────────────────────

  /** A supplier's e-CF this company received, of a type that takes an answer and addressed to it. */
  private async answerable(org: DgiiTaxpayer, receivedId: string): Promise<ReceivedFiscalDocument> {
    const document = await this.received.findOne({ where: { organizationId: org.id, id: receivedId } });
    if (!document) throw new NotFoundError('accounts_payable.received_document_not_found');
    if (document.kind !== ReceivedFiscalDocumentKind.FISCAL_DOCUMENT || document.status !== ReceivedFiscalDocumentStatus.RECEIVED) {
      throw new BadRequestError('accounts_payable.received_document_not_a_purchase');
    }
    if (!this.takes(document.documentType ?? null)) {
      throw new BadRequestError('einvoicing.received.type_takes_no_answer', { type: `E${document.documentType ?? ''}` });
    }
    if (digitsOf(document.buyerTaxId) !== digitsOf(org.taxId)) {
      throw new BadRequestError('einvoicing.received.addressed_to_another', { document: document.documentNumber });
    }
    return document;
  }

  /** The answer already given to it, if any: one per document of an issuer. */
  private answerTo(manager: EntityManager, document: ReceivedFiscalDocument): Promise<FiscalDocumentEvent | null> {
    return manager.getRepository(FiscalDocumentEvent).findOne({
      where: {
        organizationId: document.organizationId,
        kind: FiscalDocumentEventKind.COUNTERPARTY_VERDICT,
        counterpartyTaxId: document.issuerTaxId,
        documentNumber: document.documentNumber,
      },
    });
  }

  // ── Giving the answer ──────────────────────────────────────────────────────

  /**
   * The ACECF, valid against its XSD and signed. `givenAt` keeps the moment the answer was given
   * when it is only signed again — the certificate was replaced after the DGII refused it.
   */
  private async seal(
    org: DgiiTaxpayer,
    document: ReceivedFiscalDocument,
    answer: { verdict: CounterpartyVerdict; reason: string | null; givenAt: string | null },
    certificate: LoadedCertificate,
  ): Promise<string> {
    // The DGII's own code for the verdict, written by the market that owns it: the column holds the
    // fact (`ACCEPTED`/`REJECTED`), not `1` and `2`.
    const estado = counterpartyVerdictCodeFor(DGII_EVENT_ORIGIN.countryCode, answer.verdict);
    if (!estado || !document.issueDate || document.total === null || document.total === undefined) {
      throw new BadRequestError('accounts_payable.received_document_unreadable', { document: document.documentNumber });
    }
    const xml = this.builder.buildCommercialApproval({
      rncEmisor: document.issuerTaxId,
      rncComprador: digitsOf(org.taxId),
      eNCF: document.documentNumber,
      fechaEmision: isoToDayFirstDate(document.issueDate),
      montoTotal: Number(document.total),
      estado,
      detalleMotivoRechazo: answer.reason ?? undefined,
      fechaHoraAprobacion: answer.givenAt ?? dayFirstTimestamp(organizationTimeZone(org)),
    });
    await this.schema.assertValidUnsigned(xml, 'ACECF v.1.0.xsd', 'ACECF');
    return this.signer.sign(xml, certificate, 'ACECF');
  }

  private async record(document: ReceivedFiscalDocument, request: ReceivedAnswerRequest & { reason: string | null }, payload: string): Promise<FiscalDocumentEvent> {
    const { organizationId, issuerTaxId, documentNumber } = document;
    return this.db.transaction(async (manager) => {
      await lockSupplierDocument(manager, organizationId, documentKey(issuerTaxId), documentKey(documentNumber));
      if (
        request.verdict === CounterpartyVerdict.REJECTED &&
        (await this.documents.purchaseOf(manager, organizationId, { issuerTaxId, documentNumber }))
      ) {
        throw new ConflictError('einvoicing.received.recorded_as_purchase', { document: documentNumber });
      }
      const events = manager.getRepository(FiscalDocumentEvent);
      const given = await this.answerTo(manager, document);
      if (given) await this.assertReachedNobody(manager, given);
      const event = await events.save(
        events.create({
          ...(given ? { id: given.id, version: given.version, attempts: given.attempts } : { attempts: 0 }),
          organizationId,
          ...DGII_EVENT_ORIGIN,
          kind: FiscalDocumentEventKind.COUNTERPARTY_VERDICT,
          receivedDocumentId: document.id,
          declaredBy: request.declaredBy ?? null,
          // The moment of THIS answer: one that replaces an answer nobody received is not dated as it was.
          createdAt: new Date(),
          counterpartyTaxId: issuerTaxId,
          documentNumber,
          documentDate: document.issueDate,
          documentTotal: document.total,
          verdict: CounterpartyVerdict[request.verdict],
          rejectionReason: request.reason,
          payload,
          status: FiscalSubmissionStatus.PENDING,
          trackingId: null,
          response: null,
          messages: null,
          notice: null,
          sentAt: null,
          respondedAt: null,
          // Claimed by this request from the start: the reconciler never takes an answer whose first
          // transmission has yet to open.
          inFlightUntil: new Date(Date.now() + TRANSMISSION_LEASE_MS),
        }),
      );
      await this.deliveries.enqueueVerdict(manager, event, document.issuerName ?? null);
      this.logger.log(`Respuesta comercial (${request.verdict}) a ${documentNumber} de ${issuerTaxId}: registrada.`);
      return event;
    });
  }

  /**
   * Refuse to change an answer that somebody holds, or may hold: the DGII or the supplier took it,
   * or a transmission left and nobody knows whether it arrived.
   */
  private async assertReachedNobody(manager: EntityManager, given: FiscalDocumentEvent): Promise<void> {
    const params = { document: given.documentNumber ?? '' };
    if (given.inFlightUntil && given.inFlightUntil.getTime() > Date.now()) throw new ConflictError('einvoicing.received.answer_in_flight', params);
    const delivery = await this.deliveries.ofVerdict(given.organizationId, given.id, manager);
    const authorityMayHold = TAKEN_BY_THE_AUTHORITY.includes(given.status) || (OWED_TO_THE_AUTHORITY.includes(given.status) && Boolean(given.sentAt));
    const supplierMayHold =
      delivery?.status === CounterpartyDeliveryStatus.DELIVERED ||
      ((delivery?.status === CounterpartyDeliveryStatus.PENDING || delivery?.status === CounterpartyDeliveryStatus.FAILED) && delivery.attempts > 0);
    if (authorityMayHold || supplierMayHold) throw new ConflictError('einvoicing.received.answer_already_given', params);
  }

  // ── Sending it ─────────────────────────────────────────────────────────────

  /** Whether the DGII or the supplier has yet to receive the answer. */
  private async isOwed(given: FiscalDocumentEvent): Promise<boolean> {
    if (!TAKEN_BY_THE_AUTHORITY.includes(given.status)) return true;
    const delivery = await this.deliveries.ofVerdict(given.organizationId, given.id);
    return delivery?.status !== CounterpartyDeliveryStatus.DELIVERED;
  }

  private async resendGiven(org: DgiiTaxpayer, document: ReceivedFiscalDocument, given: FiscalDocumentEvent): Promise<FiscalDocumentEvent> {
    if (TAKEN_BY_THE_AUTHORITY.includes(given.status)) {
      await this.owe(document, given);
      return this.send(org, given, { claimed: false });
    }
    if (!(await this.transmission.claim(given))) {
      throw new ConflictError('einvoicing.received.answer_in_flight', { document: document.documentNumber });
    }
    let event = await this.transmission.current(given);
    try {
      // What the DGII refused, or could not be signed, is signed again — the certificate may be
      // another by now — with the same words and the moment it was given. What an outage stopped
      // travels as it was signed.
      if (!OWED_TO_THE_AUTHORITY.includes(event.status) || !event.payload) {
        const certificate = await this.transmission.certificateOf(org);
        const verdict = event.verdict as CounterpartyVerdict;
        const givenAt = elementTexts(event.payload ?? '', 'FechaHoraAprobacionComercial')[0]?.trim() ?? null;
        event.payload = await this.seal(org, document, { verdict, reason: event.rejectionReason ?? null, givenAt }, certificate);
      }
      event.receivedDocumentId = document.id;
      event = await this.events.save(event);
      await this.owe(document, event);
    } catch (error) {
      await this.transmission.recordFailure(event, error);
      throw error;
    }
    return this.send(org, event, { claimed: true });
  }

  /** The supplier's copy in the outbox, for an answer from before it was sent to the supplier too. */
  private async owe(document: ReceivedFiscalDocument, event: FiscalDocumentEvent): Promise<void> {
    await this.deliveries.enqueueVerdict(this.events.manager, event, document.issuerName ?? null);
  }

  /**
   * The same signed answer to the supplier and to the DGII, at once and on separate connections: a
   * supplier whose service is slow holds neither the DGII's copy nor, past a moment, the person.
   */
  private async send(org: DgiiTaxpayer, event: FiscalDocumentEvent, { claimed }: { claimed: boolean }): Promise<FiscalDocumentEvent> {
    const supplier = this.db.run(org.id, () => this.deliveries.deliverVerdict(org.id, event.id)).catch((error: unknown) =>
      this.logger.warn(`Respuesta comercial ${event.id}: la entrega al proveedor no se pudo intentar (${(error as Error).message}); queda en cola.`),
    );
    const copy = TAKEN_BY_THE_AUTHORITY.includes(event.status) ? event : await this.copyToAuthority(org, event, claimed);
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([supplier, new Promise<void>((resolve) => (timer = setTimeout(resolve, SUPPLIER_GRACE_MS)))]);
    clearTimeout(timer);
    return copy ?? this.transmission.current(event);
  }

  /** The DGII's copy, as it was signed; null when another transmission of it is in flight. */
  private async copyToAuthority(org: DgiiTaxpayer, event: FiscalDocumentEvent, claimed: boolean): Promise<FiscalDocumentEvent | null> {
    if (!claimed && !(await this.transmission.claim(event))) return null;
    const message = await this.transmission.current(event);
    const payload = message.payload as string;
    try {
      const certificate = await this.transmission.certificateOf(org);
      return await this.transmission.transmit(message, payload, certificate, (token) =>
        this.transport.sendCommercialApproval(org.id, token, payload, digitsOf(org.taxId), message.documentNumber as string),
      );
    } catch (error) {
      return this.transmission.recordFailure(message, error);
    }
  }
}
