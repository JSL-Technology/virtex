import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource, EntityManager } from 'typeorm';
import type * as forge from 'node-forge';
import { CounterpartyDeliveryStatus, FiscalSubmissionStatus } from '@virtex/shared/types';
import { FiscalCounterpartyDelivery } from '../../entities/fiscal-counterparty-delivery.entity';
import { FiscalDocumentEvent } from '../../entities/fiscal-document-event.entity';
import { FiscalSubmission } from '../../entities/fiscal-submission.entity';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import { CertificateVaultService, LoadedCertificate } from '../../services/certificate-vault.service';
import { certificatePolicyFor } from '../../contracts/certificate-policy';
import { loadTrustAnchors } from '../../services/certificate-trust';
import { assessSigner, certificatesOf, dominicanSigningTime } from '../../services/signer-identity';
import { isDevLikeEnvironment } from '../../../config/environment';
import { ConflictError, NotFoundError, ServiceUnavailableError } from '../../../i18n/localized.exception';
import { ExternalEffectDisabledError } from '../../../config/external-effects';
import { DgiiDirectoryService, DirectoryEntry, DirectoryUnavailableError } from './dgii-directory.service';
import { CounterpartyServiceError, DgiiCounterpartyClient } from './dgii-counterparty-client';
import { EcfSignerService } from './ecf-signer.service';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { elementTexts } from './xml-scan';

const COUNTRY = 'DO';
const DGII_REGIME = 'DGII';
const RNC = /^(\d{9}|\d{11})$/;

/**
 * The e-CF types that go to the buyer's receptor: those issued TO a taxpayer that can hold them —
 * crédito fiscal, notas de débito y crédito, regímenes especiales, gubernamental.
 *
 * Not sent: 32 (consumo: a final consumer, and the RFCE below RD$250,000 is no e-CF), and the types
 * the company issues about its own purchases or payments, where it is itself the receptor — 41
 * (compras), 43 (gastos menores), 46 (exportación, buyer abroad) and 47 (pagos al exterior).
 */
export const DELIVERABLE_TYPES: readonly string[] = ['E31', 'E33', 'E34', 'E44', 'E45'];

/** ARECF `CodigoMotivoNoRecibido` 3: the buyer already holds this e-CF — delivered. */
const MOTIVE_DUPLICATE = '3';

/** The give-up point: about a day of growing intervals (5, 10, 20 … 360 minutes). */
export const MAX_DELIVERY_ATTEMPTS = 10;

/** How long one attempt holds a delivery: a replica that died mid-attempt frees it after this. */
const LEASE_MINUTES = 10;

/**
 * How many accepted filings one pass looks at, per company. A backlog — a company back from a long
 * stop — drains over the next passes instead of in one statement.
 */
const SWEEP_BATCH = 500;

/** What a person sees of a delivery: no payload, the acknowledgement's verdict rather than its bytes. */
export interface VisibleDelivery {
  id: string;
  submissionId: string | null;
  fiscalNumber: string;
  counterpartyTaxId: string | null;
  counterpartyName: string | null;
  status: CounterpartyDeliveryStatus;
  endpointHost: string | null;
  reasonCode: string | null;
  acknowledgementVerified: boolean | null;
  acknowledgedAt: Date | null;
  attempts: number;
  nextAttemptAt: Date | null;
  lastError: string | null;
  messages: string[];
  deliveredAt: Date | null;
  hasAcknowledgement: boolean;
}

/** How one attempt ended, for the reconciler: whether the DGII itself could not be reached. */
export interface DeliveryOutcome {
  delivery: FiscalCounterpartyDelivery | null;
  authorityUnreachable: boolean;
}

/**
 * Step 3 of the DGII's emisor-receptor model: the filed e-CF goes to the buyer (audit 2026-12-12,
 * N-01).
 *
 *   1. A sweep puts every accepted e-CF of a {@link DELIVERABLE_TYPES deliverable type} in the
 *      outbox (`fiscal_counterparty_deliveries`), once — the unique index makes the sweep safe on
 *      several replicas.
 *   2. Each due delivery is leased with a conditional update, so no two workers send it at once.
 *   3. The buyer's RNC is read from the signed e-CF itself: what is delivered is what was filed.
 *      The directory says whether it is an electronic receptor and where; one that is not gets the
 *      printed representation (`NOT_ELECTRONIC`), which the product already produces.
 *   4. The exact signed XML filed with the DGII is posted to `{urlRecepcion}/fe/recepcion/api/ecf`,
 *      after the receptor's own authentication where it declared one.
 *   5. The buyer's ARECF is kept as received, checked — schema, signature, signed by the buyer,
 *      and answering this e-NCF between these two RNC — and its `Estado` decides the outcome:
 *      `0` delivered, `1` not received with its motive, where motive 3 (already held) counts as
 *      delivered.
 *
 * Failures are retried with a growing interval and surfaced as `FAILED` after
 * {@link MAX_DELIVERY_ATTEMPTS}; a person can ask for another attempt at any time.
 *
 * ## When: once the DGII has accepted the e-CF, not at its Track ID (audit 2026-12-13, F-04 / A-07)
 *
 * The *Informe Técnico e-CF* (§8, figure I) places step 3 «luego» of step 1, the Track ID; it does
 * not require the delivery to happen before the DGII's verdict, and its note 10 says the buyer's
 * commercial approval is received only «de e-CF previamente aceptados». Delivering at the Track ID
 * would hand the buyer an e-CF the DGII may still reject — one that «no se considerará válido» (§4)
 * and that the buyer may already have recorded as a purchase with its ITBIS as a credit — and the
 * approval it then sent would be refused by the DGII. Waiting for the verdict delivers only valid
 * documents and lets the buyer approve them at once; both orders are within step 3. The cost is
 * the time the DGII keeps a document «en proceso», which the status queries bound (F-03).
 *
 * ## The same outbox carries step 5: the verdict on a document received (QA-16)
 *
 * The company's commercial approval or rejection of a supplier's e-CF is «la respuesta que el
 * comprador deberá enviar al emisor», of which the DGII receives a copy (*Formato Aprobación
 * Comercial* v1.0, §1). It goes to the supplier's approval service with the same lease, the same
 * growing retries and the same give-up point; what differs is the answer: HTTP 200 or 400, with no
 * signed acknowledgement (*Descripción Técnica Emisores Electrónicos*).
 */
@Injectable()
export class DgiiCounterpartyDeliveryService {
  private readonly logger = new Logger(DgiiCounterpartyDeliveryService.name);
  private anchors?: forge.pki.Certificate[];

  constructor(
    private readonly dataSource: DataSource,
    private readonly vault: CertificateVaultService,
    private readonly directory: DgiiDirectoryService,
    private readonly client: DgiiCounterpartyClient,
    private readonly signer: EcfSignerService,
    private readonly schema: DgiiSchemaValidatorService,
    private readonly config: ConfigService,
  ) {}

  /**
   * Look at this tenant's accepted filings the sweep has not seen yet, once each, and put the
   * deliverable ones in the outbox. Returns how many deliveries were added.
   *
   * There is no window (audit 2026-12-13, F-04): a filing is looked at however long after its
   * acceptance, and marked (`counterparty_swept_at`) whether it was queued or is not a document a
   * buyer receives, so the next pass reads only what is new — through a partial index, not the
   * company's whole history. Rows are taken with `SKIP LOCKED`, so two replicas never look at the
   * same one, and the unique index on the outbox keeps a delivery single whatever happens.
   *
   * `submissionId` looks at that one filing alone, for a person asking for it by name.
   */
  async enqueue(organizationId: string, options: { submissionId?: string } = {}): Promise<number> {
    const [row]: Array<{ added: number }> = await this.dataSource.query(
      `WITH candidates AS (
         SELECT s.id
           FROM fiscal_submissions s
          WHERE s.organization_id = $1
            AND s.country_code = $2
            AND s.status IN ($3, $4)
            AND s.counterparty_swept_at IS NULL
            AND ($7::uuid IS NULL OR s.id = $7::uuid)
          ORDER BY s.responded_at NULLS LAST, s.id
          LIMIT $6
          FOR UPDATE OF s SKIP LOCKED
       ),
       swept AS (
         UPDATE fiscal_submissions s
            SET counterparty_swept_at = now()
           FROM candidates c
          WHERE s.id = c.id
         RETURNING s.id, s.organization_id, s.country_code, s.fiscal_number, s.document_type, s.payload, s.replaces_fiscal_number
       ),
       queued AS (
         INSERT INTO fiscal_counterparty_deliveries
                (organization_id, submission_id, country_code, fiscal_number, document_type, status, next_attempt_at)
         SELECT w.organization_id, w.id, w.country_code, w.fiscal_number, w.document_type, 'PENDING', now()
           FROM swept w
          WHERE w.document_type = ANY($5)
            AND w.fiscal_number IS NOT NULL
            AND w.payload IS NOT NULL
            -- An e-CF that replaces a paper comprobante of a contingency goes to the DGII only: the
            -- buyer already holds the comprobante it replaces (Estándares de Comportamiento, §6.2).
            AND w.replaces_fiscal_number IS NULL
         ON CONFLICT DO NOTHING
         RETURNING id
       )
       SELECT count(*)::int AS added FROM queued`,
      [
        organizationId,
        COUNTRY,
        FiscalSubmissionStatus.ACCEPTED,
        FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
        [...DELIVERABLE_TYPES],
        SWEEP_BATCH,
        options.submissionId ?? null,
      ],
    );
    return row?.added ?? 0;
  }

  /** The deliveries due now, oldest first. */
  async findDue(organizationId: string, limit = 50): Promise<Array<{ id: string }>> {
    return this.dataSource.query(
      `SELECT id FROM fiscal_counterparty_deliveries
        WHERE organization_id = $1 AND status = 'PENDING'
          AND (next_attempt_at IS NULL OR next_attempt_at <= now())
        ORDER BY next_attempt_at NULLS FIRST, created_at
        LIMIT $2`,
      [organizationId, limit],
    );
  }

  /** One attempt at a delivery, if it is due and nobody else holds it. */
  async deliver(deliveryId: string, organizationId: string): Promise<DeliveryOutcome> {
    const claimed = await this.claim(deliveryId, organizationId);
    if (!claimed) return { delivery: null, authorityUnreachable: false };
    try {
      return { delivery: await this.attempt(claimed), authorityUnreachable: false };
    } catch (error) {
      const authorityUnreachable = error instanceof ServiceUnavailableError;
      return { delivery: await this.failure(claimed, error), authorityUnreachable };
    }
  }

  /** Owe the supplier the company's verdict on its document, in the transaction that records it; once. */
  async enqueueVerdict(manager: EntityManager, event: Pick<FiscalDocumentEvent, 'id' | 'organizationId' | 'countryCode' | 'documentNumber' | 'counterpartyTaxId'>, supplierName: string | null): Promise<void> {
    await manager.query(
      `INSERT INTO fiscal_counterparty_deliveries
              (organization_id, event_id, country_code, fiscal_number, counterparty_tax_id, counterparty_name, status, next_attempt_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', now())
       ON CONFLICT DO NOTHING`,
      [event.organizationId, event.id, event.countryCode, event.documentNumber, event.counterpartyTaxId, supplierName],
    );
  }

  /** The delivery of a verdict to the supplier it answers, or null when it was never owed. */
  async ofVerdict(organizationId: string, eventId: string, manager: EntityManager = this.dataSource.manager): Promise<FiscalCounterpartyDelivery | null> {
    return manager.getRepository(FiscalCounterpartyDelivery).findOne({ where: { organizationId, eventId } });
  }

  /**
   * Send a verdict to its supplier now, unless it holds it or an attempt is in flight: what a person
   * asks for, and what follows the verdict being given.
   */
  async deliverVerdict(organizationId: string, eventId: string): Promise<void> {
    const delivery = await this.ofVerdict(organizationId, eventId);
    if (!delivery || delivery.status === CounterpartyDeliveryStatus.DELIVERED) return;
    if (await this.reopen(delivery.id, organizationId)) await this.deliver(delivery.id, organizationId);
  }

  /** Another attempt now, whatever the delivery's state, short of one already delivered. */
  async retryNow(organizationId: string, submissionId: string): Promise<VisibleDelivery> {
    const existing = await this.repository().findOne({ where: { organizationId, submissionId } });
    if (!existing) {
      // Not swept yet: look at this one filing now, then look again.
      await this.enqueue(organizationId, { submissionId });
    }
    const delivery = existing ?? (await this.repository().findOne({ where: { organizationId, submissionId } }));
    if (!delivery) throw new NotFoundError('einvoicing.delivery.not_found');
    if (delivery.status === CounterpartyDeliveryStatus.DELIVERED) throw new ConflictError('einvoicing.delivery.already_delivered');
    if (!(await this.reopen(delivery.id, organizationId))) {
      const now = await this.repository().findOne({ where: { id: delivery.id, organizationId }, select: ['id', 'status'] });
      if (now?.status === CounterpartyDeliveryStatus.DELIVERED) throw new ConflictError('einvoicing.delivery.already_delivered');
      throw new ConflictError('einvoicing.delivery.in_flight');
    }
    const { delivery: after } = await this.deliver(delivery.id, organizationId);
    return visibleDelivery(after ?? (await this.repository().findOneOrFail({ where: { id: delivery.id, organizationId } })));
  }

  /** Where the delivery of one filed document stands, or `null` when it has none. */
  async forSubmission(organizationId: string, submissionId: string): Promise<VisibleDelivery | null> {
    const delivery = await this.repository().findOne({ where: { organizationId, submissionId } });
    return delivery ? visibleDelivery(delivery) : null;
  }

  /** The acknowledgement the buyer signed, as received: the evidence the buyer holds the document. */
  async acknowledgementOf(organizationId: string, submissionId: string): Promise<string | null> {
    const delivery = await this.repository().findOne({ where: { organizationId, submissionId }, select: ['id', 'acknowledgement'] });
    return delivery?.acknowledgement ?? null;
  }

  // ── One attempt ─────────────────────────────────────────────────────────────

  /**
   * Make a delivery due now, with its attempts counted again. Conditional, like the lease itself: an
   * attempt in flight keeps its lease, and one that settled as delivered in the meantime is not
   * reopened. False when either is the case.
   */
  private async reopen(id: string, organizationId: string): Promise<boolean> {
    const reopened = await this.dataSource
      .createQueryBuilder()
      .update(FiscalCounterpartyDelivery)
      .set({ status: CounterpartyDeliveryStatus.PENDING, attempts: 0, nextAttemptAt: () => 'now()', lastError: null })
      .where(`id = :id AND organization_id = :organizationId AND status <> 'DELIVERED'`, { id, organizationId })
      .andWhere('(leased_until IS NULL OR leased_until <= now())')
      .returning(['id'])
      .execute();
    return (reopened.raw as unknown[]).length > 0;
  }

  private async claim(id: string, organizationId: string): Promise<FiscalCounterpartyDelivery | null> {
    const result = await this.dataSource
      .createQueryBuilder()
      .update(FiscalCounterpartyDelivery)
      .set({
        attempts: () => 'attempts + 1',
        nextAttemptAt: () => `now() + interval '${LEASE_MINUTES} minutes'`,
        leasedUntil: () => `now() + interval '${LEASE_MINUTES} minutes'`,
      })
      .where(`id = :id AND organization_id = :organizationId AND status = 'PENDING'`, { id, organizationId })
      .andWhere('(next_attempt_at IS NULL OR next_attempt_at <= now())')
      .returning(['id'])
      .execute();
    const row = (result.raw as Array<{ id: string }>)[0];
    return row ? this.repository().findOne({ where: { id: row.id, organizationId } }) : null;
  }

  private attempt(delivery: FiscalCounterpartyDelivery): Promise<FiscalCounterpartyDelivery> {
    return delivery.eventId ? this.attemptVerdict(delivery, delivery.eventId) : this.attemptDocument(delivery, delivery.submissionId as string);
  }

  /** The company's verdict, to the approval service of the supplier whose e-CF it answers. */
  private async attemptVerdict(delivery: FiscalCounterpartyDelivery, eventId: string): Promise<FiscalCounterpartyDelivery> {
    const event = await this.dataSource.getRepository(FiscalDocumentEvent).findOne({
      where: { id: eventId, organizationId: delivery.organizationId },
      select: ['id', 'organizationId', 'payload'],
    });
    if (!event?.payload) return this.settle(delivery, CounterpartyDeliveryStatus.SKIPPED, { lastError: 'einvoicing.delivery.nothing_filed' });

    const xml = event.payload;
    const supplier = digitsOf(tagOf(xml, 'RNCEmisor'));
    const buyer = digitsOf(tagOf(xml, 'RNCComprador'));
    const eNcf = tagOf(xml, 'eNCF') ?? delivery.fiscalNumber;
    const certificate = await this.certificate(delivery.organizationId);
    const entry = await this.addressOf(delivery, supplier, certificate);
    if ('settled' in entry) return entry.settled;
    // The approval service is mandatory for an electronic issuer; one the directory lists without it
    // has nowhere to receive the verdict, which the DGII still has.
    if (!entry.found.approvalUrl) {
      return this.settle(delivery, CounterpartyDeliveryStatus.SKIPPED, {
        counterpartyTaxId: supplier,
        counterpartyName: entry.found.name ?? delivery.counterpartyName,
        lastError: 'einvoicing.delivery.no_approval_service',
      });
    }
    const addressee = {
      counterpartyTaxId: supplier,
      counterpartyName: entry.found.name ?? delivery.counterpartyName,
      endpoint: entry.found.approvalUrl,
    };
    try {
      const answer = await this.client.deliverApproval(
        delivery.organizationId,
        { approvalUrl: entry.found.approvalUrl, authenticationUrl: entry.found.authenticationUrl },
        xml,
        // «Formato Aprobación Comercial: RNCComprador + e-NCF» (*Descripción Técnica Emisores
        // Electrónicos*, «Nombre de los Archivos XML»).
        `${buyer}${eNcf}.xml`,
        certificate,
      );
      return this.settle(delivery, CounterpartyDeliveryStatus.DELIVERED, { ...addressee, endpoint: answer.endpoint, lastError: null, deliveredAt: new Date() });
    } catch (error) {
      Object.assign(delivery, addressee);
      // «Insatisfactorio: HTTP 400»: the supplier's service answered, and did not take it.
      if (error instanceof CounterpartyServiceError && error.reason === 'refused' && !error.retryable) {
        this.logger.warn(`Aprobación comercial de ${eNcf}: el emisor ${supplier} no la recibió (${error.detail}).`);
        return this.settle(delivery, CounterpartyDeliveryStatus.NOT_RECEIVED, { ...addressee, lastError: `einvoicing.delivery.refused (${error.detail})` });
      }
      throw error;
    }
  }

  /** The counterparty's services in the DGII's directory, or the delivery settled for lack of them. */
  private async addressOf(
    delivery: FiscalCounterpartyDelivery,
    counterparty: string,
    certificate: LoadedCertificate,
  ): Promise<{ found: DirectoryEntry } | { settled: FiscalCounterpartyDelivery }> {
    try {
      const found = await this.directory.lookup(delivery.organizationId, counterparty, certificate);
      if (found) return { found };
      return { settled: await this.settle(delivery, CounterpartyDeliveryStatus.NOT_ELECTRONIC, { counterpartyTaxId: counterparty, lastError: null }) };
    } catch (error) {
      if (!(error instanceof DirectoryUnavailableError)) throw error;
      return {
        settled: await this.settle(delivery, CounterpartyDeliveryStatus.SKIPPED, {
          counterpartyTaxId: counterparty,
          lastError: 'einvoicing.delivery.directory_unavailable',
        }),
      };
    }
  }

  /** A filed e-CF, to its buyer's reception service, and the acknowledgement it answers with. */
  private async attemptDocument(delivery: FiscalCounterpartyDelivery, submissionId: string): Promise<FiscalCounterpartyDelivery> {
    const submission = await this.dataSource.getRepository(FiscalSubmission).findOne({
      where: { id: submissionId, organizationId: delivery.organizationId },
      select: ['id', 'organizationId', 'payload', 'fiscalNumber', 'status'],
    });
    if (!submission?.payload) return this.settle(delivery, CounterpartyDeliveryStatus.SKIPPED, { lastError: 'einvoicing.delivery.nothing_filed' });

    const xml = submission.payload;
    const issuer = digitsOf(tagOf(xml, 'RNCEmisor'));
    const buyer = digitsOf(tagOf(xml, 'RNCComprador'));
    const eNcf = tagOf(xml, 'eNCF') ?? delivery.fiscalNumber;
    if (!RNC.test(buyer)) {
      return this.settle(delivery, CounterpartyDeliveryStatus.SKIPPED, { lastError: 'einvoicing.delivery.no_buyer_tax_id' });
    }
    if (buyer === issuer) {
      return this.settle(delivery, CounterpartyDeliveryStatus.SKIPPED, { counterpartyTaxId: buyer, lastError: 'einvoicing.delivery.buyer_is_issuer' });
    }

    const certificate = await this.certificate(delivery.organizationId);
    const address = await this.addressOf(delivery, buyer, certificate);
    if ('settled' in address) return address.settled;
    const entry = address.found;

    let answer;
    try {
      answer = await this.client.deliver(
        delivery.organizationId,
        { receptionUrl: entry.receptionUrl, authenticationUrl: entry.authenticationUrl },
        xml,
        `${issuer}${eNcf}.xml`,
        certificate,
      );
    } catch (error) {
      // A refusal that carries an ARECF is the buyer's answer, not a failure of the channel.
      if (error instanceof CounterpartyServiceError && error.body && /AcusedeRecibo|ARECF/i.test(error.body)) {
        answer = { status: 400, body: error.body, endpoint: entry.receptionUrl };
      } else {
        delivery.counterpartyTaxId = buyer;
        delivery.counterpartyName = entry.name;
        delivery.endpoint = entry.receptionUrl;
        throw error;
      }
    }

    const reading = await this.read(answer.body, { issuer, buyer, eNcf });
    const base: Partial<FiscalCounterpartyDelivery> = {
      counterpartyTaxId: buyer,
      counterpartyName: entry.name,
      endpoint: answer.endpoint,
      acknowledgement: reading.xml,
      acknowledgementVerified: reading.verified,
      acknowledgedAt: reading.xml ? new Date() : null,
      reasonCode: reading.motive,
      // What this answer showed, not every answer's (QA-25): a retry that reads the same thing does not
      // say it twice, and a later answer does not carry the remarks of one it superseded.
      messages: [...new Set(reading.notes)],
      lastError: null,
    };
    if (reading.mismatch) {
      // An acknowledgement of something else: the service is misbehaving; try again later.
      throw Object.assign(new CounterpartyServiceError('unreadable_answer', reading.mismatch, true), { partial: base });
    }
    if (reading.estado === '1' && reading.motive !== MOTIVE_DUPLICATE) {
      this.logger.warn(`e-CF ${eNcf}: el receptor ${buyer} respondió «no recibido» (motivo ${reading.motive ?? '—'}).`);
      return this.settle(delivery, CounterpartyDeliveryStatus.NOT_RECEIVED, base);
    }
    if (answer.status >= 300 && reading.estado !== '1') {
      throw new CounterpartyServiceError('refused', `HTTP ${answer.status}`, true, answer.body);
    }
    // Delivered only on the buyer's word: Estado 0, or 1 for a duplicate. An answer without a readable
    // ARECF, or with a verdict the standard does not define, proves nothing; it is tried again, and a
    // receptor that already holds the document answers the next attempt with motive 3.
    if (reading.estado !== '0' && reading.estado !== '1') {
      throw Object.assign(
        new CounterpartyServiceError('unreadable_answer', 'einvoicing.delivery.no_acknowledgement', true, answer.body),
        { partial: base },
      );
    }
    return this.settle(delivery, CounterpartyDeliveryStatus.DELIVERED, { ...base, deliveredAt: new Date() });
  }

  /**
   * The ARECF as the buyer sent it, and what it says. Kept even when it does not verify — it is
   * what was answered — but `verified` is true only for one that passes its XSD, whose signature
   * holds, and whose signer is the buyer under the market's certificate policy.
   */
  private async read(body: string, expected: { issuer: string; buyer: string; eNcf: string }) {
    const xml = /<(?:\w+:)?ARECF\b[\s\S]*<\/(?:\w+:)?ARECF>/i.exec(body ?? '')?.[0] ?? null;
    const notes: string[] = [];
    if (!xml) {
      notes.push('einvoicing.delivery.no_acknowledgement');
      return { xml: null, estado: null as string | null, motive: null as string | null, verified: false, mismatch: null as string | null, notes };
    }
    const estado = tagOf(xml, 'Estado');
    const motive = tagOf(xml, 'CodigoMotivoNoRecibido');
    const answered = {
      issuer: digitsOf(tagOf(xml, 'RNCEmisor')),
      buyer: digitsOf(tagOf(xml, 'RNCComprador')),
      eNcf: (tagOf(xml, 'eNCF') ?? '').toUpperCase(),
    };
    const mismatch =
      answered.issuer !== expected.issuer || answered.buyer !== expected.buyer || answered.eNcf !== expected.eNcf.toUpperCase()
        ? `acknowledgement answers ${answered.eNcf || '?'} (${answered.issuer || '?'} → ${answered.buyer || '?'})`
        : null;

    let verified = false;
    const schemaIssues = await this.schema.validate(xml, 'ARECF v1.0.xsd').catch(() => ['unvalidated']);
    if (schemaIssues.length > 0) notes.push('einvoicing.delivery.acknowledgement_fails_schema');
    else if (!this.signer.verify(xml)) notes.push('einvoicing.delivery.acknowledgement_signature_invalid');
    else {
      const policy = certificatePolicyFor(COUNTRY);
      const now = new Date();
      const verdict = policy
        ? assessSigner(certificatesOf(elementTexts(xml, 'X509Certificate')), {
            country: COUNTRY,
            taxId: expected.buyer,
            policy,
            anchors: this.trustAnchors(),
            signedAt: dominicanSigningTime(tagOf(xml, 'FechaHoraAcuseRecibo'), now),
            now,
            developmentWithoutStore: isDevLikeEnvironment() && this.trustAnchors().length === 0,
            allowTestCertificates: this.vault.testCertificatesAllowed(),
          })
        : ({ accepted: false } as const);
      verified = verdict.accepted;
      if (!verified) notes.push('einvoicing.delivery.acknowledgement_signer_not_buyer');
    }
    return { xml, estado, motive: estado === '1' ? motive : null, verified, mismatch, notes };
  }

  private async failure(delivery: FiscalCounterpartyDelivery, error: unknown): Promise<FiscalCounterpartyDelivery> {
    const partial = (error as { partial?: Partial<FiscalCounterpartyDelivery> })?.partial ?? {};
    const key = failureKey(error);
    const retryable = !(error instanceof CounterpartyServiceError) || error.retryable;
    const detail = error instanceof CounterpartyServiceError ? `${key} (${error.detail})` : key;
    // Not contacted because this process may not reach a fiscal service: not an attempt at all.
    if (error instanceof ExternalEffectDisabledError) {
      return this.settle(delivery, CounterpartyDeliveryStatus.PENDING, {
        ...partial,
        attempts: Math.max(0, delivery.attempts - 1),
        lastError: key,
        nextAttemptAt: minutesFromNow(60),
      });
    }
    const exhausted = !retryable || delivery.attempts >= MAX_DELIVERY_ATTEMPTS;
    this.logger.warn(`Entrega ${delivery.id} (${delivery.fiscalNumber}) falló, intento ${delivery.attempts}: ${detail}`);
    return this.settle(delivery, exhausted ? CounterpartyDeliveryStatus.FAILED : CounterpartyDeliveryStatus.PENDING, {
      counterpartyTaxId: delivery.counterpartyTaxId,
      counterpartyName: delivery.counterpartyName,
      endpoint: delivery.endpoint,
      ...partial,
      lastError: detail.slice(0, 1000),
      nextAttemptAt: exhausted ? null : minutesFromNow(deliveryBackoffMinutes(delivery.attempts)),
    });
  }

  private async settle(
    delivery: FiscalCounterpartyDelivery,
    status: CounterpartyDeliveryStatus,
    changes: Partial<FiscalCounterpartyDelivery>,
  ): Promise<FiscalCounterpartyDelivery> {
    const update: Partial<FiscalCounterpartyDelivery> = {
      ...changes,
      status,
      leasedUntil: null,
      ...(status === CounterpartyDeliveryStatus.PENDING ? {} : { nextAttemptAt: null }),
      ...(status === CounterpartyDeliveryStatus.DELIVERED ? {} : { deliveredAt: null }),
    };
    await this.repository().update({ id: delivery.id, organizationId: delivery.organizationId }, update as never);
    return { ...delivery, ...update } as FiscalCounterpartyDelivery;
  }

  /** The company's active DGII certificate: it signs the receptor's seed, and its token reads the directory. */
  private async certificate(organizationId: string): Promise<LoadedCertificate> {
    const cert = await this.dataSource.getRepository(SigningCertificate).findOne({
      where: { organizationId, isActive: true, regime: DGII_REGIME },
      order: { createdAt: 'DESC' },
    });
    if (!cert) throw new CounterpartyServiceError('authentication_failed', 'einvoicing.delivery.no_certificate', true);
    if (cert.notAfter && cert.notAfter.getTime() < Date.now()) {
      throw new CounterpartyServiceError('authentication_failed', 'einvoicing.delivery.certificate_expired', true);
    }
    return this.vault.load(cert);
  }

  private trustAnchors(): forge.pki.Certificate[] {
    this.anchors ??= loadTrustAnchors(COUNTRY, (name) => this.config.get<string>(name));
    return this.anchors;
  }

  private repository() {
    return this.dataSource.getRepository(FiscalCounterpartyDelivery);
  }
}

/** Minutes until the next attempt after `attempts` failures: 5, 10, 20 … capped at six hours. */
export function deliveryBackoffMinutes(attempts: number): number {
  return Math.min(5 * 2 ** Math.max(0, attempts - 1), 360);
}

export function visibleDelivery(delivery: FiscalCounterpartyDelivery): VisibleDelivery {
  return {
    id: delivery.id,
    submissionId: delivery.submissionId,
    fiscalNumber: delivery.fiscalNumber,
    counterpartyTaxId: delivery.counterpartyTaxId ?? null,
    counterpartyName: delivery.counterpartyName ?? null,
    status: delivery.status,
    endpointHost: hostOf(delivery.endpoint ?? null),
    reasonCode: delivery.reasonCode ?? null,
    acknowledgementVerified: delivery.acknowledgementVerified ?? null,
    acknowledgedAt: delivery.acknowledgedAt ?? null,
    attempts: delivery.attempts,
    nextAttemptAt: delivery.nextAttemptAt ?? null,
    lastError: delivery.lastError ?? null,
    messages: delivery.messages ?? [],
    deliveredAt: delivery.deliveredAt ?? null,
    hasAcknowledgement: Boolean(delivery.acknowledgement),
  };
}

function failureKey(error: unknown): string {
  if (error instanceof CounterpartyServiceError) {
    if (/^einvoicing\.[a-z_.]+$/.test(error.detail)) return error.detail;
    return `einvoicing.delivery.${error.reason}`;
  }
  if (error instanceof ExternalEffectDisabledError) return 'einvoicing.transport.authority_not_contacted';
  const key = (error as { messageKey?: string })?.messageKey;
  return key ?? (error as Error)?.message ?? String(error);
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function minutesFromNow(minutes: number): Date {
  return new Date(Date.now() + minutes * 60_000);
}

/** The text of the first element named `name` (any prefix, any letter case), or null. */
export function tagOf(xml: string, name: string): string | null {
  return new RegExp(`<(?:[\\w-]+:)?${name}>([^<]*)</(?:[\\w-]+:)?${name}>`, 'i').exec(xml)?.[1]?.trim() ?? null;
}

function digitsOf(value: string | null): string {
  return (value ?? '').replace(/\D/g, '');
}
