import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import {
  CounterpartyVerdict,
  FiscalDocumentEvent,
  FiscalDocumentEventKind,
} from '../../entities/fiscal-document-event.entity';
import { FiscalNotice, FiscalSubmissionStatus, noticeAfter } from '../../entities/fiscal-submission.entity';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { counterpartyVerdictCodeFor, isElectronicDocumentType, knownMarket } from '../../../markets';
import { certificatePolicyFor } from '../../contracts/certificate-policy';
import { FiscalRangeService } from '../../services/fiscal-range.service';
import { CertificateVaultService } from '../../services/certificate-vault.service';
import { assertCertificateNotExpired } from '../../services/certificate-inspector';
import { EcfSignerService } from './ecf-signer.service';
import { DgiiEventXmlBuilder, VoidedSequenceRange } from './dgii-event-xml.builder';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { DgiiAuthService } from './dgii-auth.service';
import { DgiiSession } from './dgii-session';
import { DgiiTransportService, RANGE_VOID_NOT_OFFERED } from './dgii-transport.service';
import { AuthorityServiceNotOfferedError } from '../fiscal-regime.types';
import { dgiiStatus, isTerminalStatus } from './dgii-estado';
import type { CounterpartyVerdictRequest, FiscalDocumentEventsPort, SequenceVoidRequest } from '../fiscal-document-events.port';
import { dayFirstTimestamp, isoToDayFirstDate, organizationTimeZone } from '../../../shared/fiscal-clock';
import { BadRequestError, ConflictError, NotFoundError, UnprocessableEntityError } from '../../../i18n/localized.exception';

/**
 * The half of the e-CF cycle that is not about issuing: answering what suppliers send, and
 * declaring the numbers that will never be used.
 *
 * Neither obligation could be met before. `DgiiTransportService` could send both messages and their
 * endpoints resolved in configuration, but no XML was ever built for them, nothing signed them and
 * no route reached them — so the code read as if the feature existed while a tenant could not
 * dispute a supplier's invoice or explain a gap in its own numbering.
 *
 * Both messages take the same path as a comprobante: build → sign with the tenant's certificate →
 * transmit → record the verdict, with the row written BEFORE anything can fail so an attempt is
 * never invisible.
 */
/** What this market's signing certificates are filed under (`signing_certificates.regime`). */
const DGII_REGIME = 'DGII';

@Injectable()
export class DgiiDocumentEventsService implements FiscalDocumentEventsPort {
  /** Whose authority these events are for: recorded on every row, as a submission records it. */
  private readonly countryCode = 'DO';
  private readonly regime = 'DGII e-CF';

  private readonly logger = new Logger(DgiiDocumentEventsService.name);

  constructor(
    @InjectRepository(FiscalDocumentEvent)
    private readonly messageRepo: Repository<FiscalDocumentEvent>,
    @InjectRepository(SigningCertificate)
    private readonly certRepo: Repository<SigningCertificate>,
    @InjectRepository(Organization)
    private readonly orgRepo: Repository<Organization>,
    private readonly vault: CertificateVaultService,
    private readonly signer: EcfSignerService,
    private readonly builder: DgiiEventXmlBuilder,
    private readonly auth: DgiiAuthService,
    private readonly transport: DgiiTransportService,
    /** The tenant's authorised ranges, the DGII's among every market's. */
    private readonly ranges: FiscalRangeService,
    private readonly dataSource: DataSource,
    /** Checks each message against its official XSD before it is signed. */
    private readonly schema: DgiiSchemaValidatorService,
  ) {}

  // ── Aprobación comercial ───────────────────────────────────────────────────

  /**
   * Answer a comprobante a supplier issued to this tenant: accept it, or reject it with a reason.
   */
  async answerReceived(
    organizationId: string,
    request: CounterpartyVerdictRequest,
  ): Promise<FiscalDocumentEvent> {
    if (
      request.verdict === CounterpartyVerdict.REJECTED &&
      !request.rejectionReason?.trim()
    ) {
      throw new BadRequestError('einvoicing.do.commercial_rejection_must_state_reason_dgii');
    }

    const counterpartyTaxId = digitsOf(request.counterpartyTaxId);
    if (!counterpartyTaxId) {
      throw new BadRequestError('einvoicing.do.issuer_rnc_required_document');
    }

    const org = await this.requireIssuer(organizationId);

    // One answer per supplier comprobante. Re-answering would leave the DGII holding two verdicts
    // for the same document with no way to tell which is current.
    const existing = await this.messageRepo.findOne({
      where: {
        organizationId,
        kind: FiscalDocumentEventKind.COUNTERPARTY_VERDICT,
        counterpartyTaxId,
        documentNumber: request.documentNumber,
      },
    });
    if (existing && isTerminalStatus(existing.status)) {
      throw new ConflictError('einvoicing.do.document_ncf_from_issuer_rnc_has', {
        ncf: request.documentNumber,
        issuerRnc: counterpartyTaxId,
      });
    }

    const message =
      existing ??
      (await this.messageRepo.save(
        this.messageRepo.create({
          organizationId,
          countryCode: this.countryCode,
          regime: this.regime,
          kind: FiscalDocumentEventKind.COUNTERPARTY_VERDICT,
          counterpartyTaxId,
          documentNumber: request.documentNumber,
          documentDate: request.documentDate,
          documentTotal: request.documentTotal.toFixed(2),
          verdict: request.verdict,
          rejectionReason: request.rejectionReason ?? null,
          status: FiscalSubmissionStatus.PENDING,
          attempts: 0,
        }),
      ));

    try {
      const { loaded, taxId } = await this.credentials(organizationId, org);
      // The DGII's own code for the verdict, written by the market that owns it: the column holds
      // the fact (`ACCEPTED`/`REJECTED`), not `1` and `2`.
      const estado = counterpartyVerdictCodeFor(this.countryCode, request.verdict);
      if (!estado) throw new BadRequestError('einvoicing.do.commercial_rejection_must_state_reason_dgii');
      const xml = this.builder.buildCommercialApproval({
        rncEmisor: counterpartyTaxId,
        rncComprador: taxId,
        eNCF: request.documentNumber,
        fechaEmision: isoToDayFirstDate(request.documentDate),
        montoTotal: request.documentTotal,
        estado,
        detalleMotivoRechazo: request.rejectionReason,
        fechaHoraAprobacion: dayFirstTimestamp(organizationTimeZone(org)),
      });

      await this.schema.assertValidUnsigned(xml, 'ACECF v.1.0.xsd', 'ACECF');
      const signedXml = this.signer.sign(xml, loaded, 'ACECF');
      message.payload = signedXml;
      message.status = FiscalSubmissionStatus.PENDING;
      message.attempts += 1;
      await this.messageRepo.save(message);

      const session = new DgiiSession(this.auth, organizationId, loaded);
      const result = await session.call((token) =>
        this.transport.sendCommercialApproval(organizationId, token, signedXml, taxId.replace(/\D/g, ''), request.documentNumber),
      );

      return this.recordResult(message, result);
    } catch (error) {
      return this.recordFailure(message, error);
    }
  }

  // ── Anulación de e-NCF ─────────────────────────────────────────────────────

  /**
   * Declare a stretch of an authorized range as annulled, and close it here so its numbers are never
   * issued.
   *
   * Voiding at the authority while the range keeps handing the numbers out would produce documents
   * the authority has been told do not exist — worse than not voiding at all. So the numbers are
   * closed FIRST, in one short transaction that locks the range, checks the stretch starts at its
   * next unissued number (a hole in the middle cannot be expressed by a single cursor) and records
   * the declaration; and the authority is told AFTER, with no transaction open (R-18). The range's
   * lock used to be held for the whole HTTP exchange: every invoice of the type, and a pooled
   * connection each, waited behind it for as long as the authority took to answer. Now an invoice
   * drawn meanwhile takes the first number past the stretch, at once.
   *
   * From the closure on, the stretch is the company's decision, not the authority's: its numbers stay
   * closed whatever the authority answers, and the declaration is sent again until it is taken —
   * by the reconciler after an outage, or when the person asks again for the same stretch after a
   * refusal. Asking again never closes anything a second time, and never moves the cursor back.
   *
   * The stretch used to be checked against the number LAST issued as if it were the next one: the
   * authority was told an issued number did not exist, and the cursor then skipped one number nobody
   * declared. Both are what `FiscalRangeService.assertClosableStretch` and `closeThrough` now rule out.
   */
  async voidRange(
    organizationId: string,
    request: SequenceVoidRequest,
  ): Promise<FiscalDocumentEvent> {
    const type = request.type.trim().toUpperCase();
    const org = await this.requireIssuer(organizationId);
    const countryCode = (org.country ?? '').toUpperCase();
    // Only an electronic type is declared void to the authority; a traditional range is simply retired.
    if (!isElectronicDocumentType(countryCode, type)) {
      throw new BadRequestError('einvoicing.do.type_not_electronic_type_voiding_ranges', { type });
    }
    // The DGII publishes no «Anulación de rangos» in certification (R-21): nothing is closed for a
    // declaration that could never be sent.
    const service = await this.transport.offers(organizationId, 'voidRange');
    if (!service.offered) throw new UnprocessableEntityError(RANGE_VOID_NOT_OFFERED, { environment: service.environment });

    const prepared = await this.dataSource.transaction(async (manager) => {
      const events = manager.getRepository(FiscalDocumentEvent);
      // Locked first, so two requests for one stretch are answered one after the other.
      const range = await this.ranges.lockActive(manager, { organizationId, countryCode, documentType: type, series: '' });
      const sameStretch = {
        organizationId,
        kind: FiscalDocumentEventKind.NUMBER_RANGE_VOID,
        documentType: type,
        sequenceFrom: String(request.from),
        sequenceTo: String(request.to),
      };

      // The authority already took this very stretch. A declaration from before the closure came
      // first may not have closed it here (the connection dropped between the two): what is still
      // open of it is closed now — never backwards — and nothing is declared a second time.
      const taken = await events.findOne({ where: { ...sameStretch, status: In(TAKEN_BY_THE_AUTHORITY) }, order: { createdAt: 'DESC' } });
      if (taken) {
        if (range) await this.ranges.closeThrough(manager, range, request.to);
        return { event: taken, declare: false };
      }

      // Closed here already and not taken yet (an outage, a refusal): declared again, never closed again.
      const undeclared = await events.findOne({ where: { ...sameStretch, stretchClosedAt: Not(IsNull()) }, order: { createdAt: 'DESC' } });
      if (undeclared) return { event: undeclared, declare: true };

      if (!range) {
        throw new NotFoundError('einvoicing.do.no_active_type_sequence_organization', { type });
      }
      this.ranges.assertClosableStretch(range, request.from, request.to);
      await this.ranges.closeThrough(manager, range, request.to);
      const now = new Date();
      const event = await events.save(
        events.create({
          ...sameStretch,
          countryCode: this.countryCode,
          regime: this.regime,
          status: FiscalSubmissionStatus.PENDING,
          attempts: 0,
          stretchClosedAt: now,
          // Claimed by this request from the start: the reconciler never takes a declaration whose
          // first transmission has yet to open.
          inFlightUntil: new Date(now.getTime() + TRANSMISSION_LEASE_MS),
        }),
      );
      this.logger.log(`Cerrados ${request.to - request.from + 1} e-NCF de ${type} (${request.from}–${request.to}); se declaran a la DGII.`);
      return { event, declare: true, claimed: true };
    });

    if (!prepared.declare) return prepared.event;
    return this.declareVoid(org, prepared.event, 'claimed' in prepared && prepared.claimed === true);
  }

  /**
   * Declare again the voids closed here that the authority has yet to take after an outage: what the
   * reconciler runs for each company. A refusal waits for a person, who sees why and asks again.
   */
  async redeclareUndeclaredVoids(organizationId: string, limit = 10): Promise<number> {
    const due = await this.messageRepo.find({
      where: {
        organizationId,
        kind: FiscalDocumentEventKind.NUMBER_RANGE_VOID,
        stretchClosedAt: Not(IsNull()),
        status: In([FiscalSubmissionStatus.PENDING, FiscalSubmissionStatus.CONTINGENCY]),
      },
      order: { createdAt: 'ASC' },
      take: limit,
    });
    if (!due.length) return 0;
    const org = await this.requireIssuer(organizationId);
    let declared = 0;
    for (const event of due) {
      const outcome = await this.declareVoid(org, event, false).catch((error) => {
        // Another transmission of it is in flight: it is that one's to finish.
        if (error instanceof ConflictError) return null;
        throw error;
      });
      if (!outcome) continue;
      declared += 1;
      // The authority cannot be reached: the rest wait for the next pass.
      if (outcome.status === FiscalSubmissionStatus.CONTINGENCY) break;
    }
    return declared;
  }

  /**
   * Build, sign and send the declaration of a stretch already closed here, with no transaction open,
   * under a lease (`in_flight_until`) so it is never in flight twice at once.
   */
  private async declareVoid(org: Organization, event: FiscalDocumentEvent, claimed: boolean): Promise<FiscalDocumentEvent> {
    if (!claimed && !(await this.claim(event))) {
      throw new ConflictError('einvoicing.do.range_void_in_flight', { from: String(event.sequenceFrom), to: String(event.sequenceTo) });
    }
    const message = await this.messageRepo.findOneByOrFail({ id: event.id, organizationId: event.organizationId });
    const countryCode = (org.country ?? '').toUpperCase();
    const type = message.documentType as string;
    const stretch: VoidedSequenceRange = {
      tipoECF: type.substring(1),
      desde: this.fiscalNumberOf(countryCode, type, Number(message.sequenceFrom)),
      hasta: this.fiscalNumberOf(countryCode, type, Number(message.sequenceTo)),
    };
    try {
      // A declaration closed in an environment the company has since left for certification, where
      // the DGII publishes no such service (R-21): stopped with that reason, nothing signed or sent.
      const service = await this.transport.offers(org.id, 'voidRange');
      if (!service.offered) throw new AuthorityServiceNotOfferedError(RANGE_VOID_NOT_OFFERED, service.environment);
      const { loaded, taxId } = await this.credentials(org.id, org);
      const xml = this.builder.buildSequenceVoid({
        rnc: taxId,
        fechaHoraAnulacion: dayFirstTimestamp(organizationTimeZone(org)),
        ranges: [stretch],
      });

      await this.schema.assertValidUnsigned(xml, 'ANECF v.1.0.xsd', 'ANECF');
      const signedXml = this.signer.sign(xml, loaded, 'ANECF');
      message.payload = signedXml;
      message.status = FiscalSubmissionStatus.PENDING;
      message.attempts += 1;
      await this.messageRepo.save(message);

      const session = new DgiiSession(this.auth, org.id, loaded);
      const result = await session.call((token) => this.transport.voidSequenceRange(org.id, token, signedXml));
      const recorded = await this.recordResult(message, result);
      if (!this.isRejected(recorded)) {
        this.logger.log(`Declarados a la DGII ${stretch.desde}–${stretch.hasta}.`);
      }
      return recorded;
    } catch (error) {
      // The numbers stay closed: the declaration is what failed, and it is sent again.
      return this.recordFailure(message, error);
    }
  }

  /** Take the lease of a declaration's transmission; false when one is in flight. */
  private async claim(event: FiscalDocumentEvent): Promise<boolean> {
    const claimed: unknown[] = await this.dataSource.query(
      `UPDATE "fiscal_document_events"
          SET "in_flight_until" = now() + make_interval(secs => $3), "updated_at" = now()
        WHERE "id" = $1 AND "organization_id" = $2
          AND "status" <> ALL($4::"fiscal_document_events_status_enum"[])
          AND ("in_flight_until" IS NULL OR "in_flight_until" < now())
        RETURNING "id"`,
      [event.id, event.organizationId, TRANSMISSION_LEASE_MS / 1000, TAKEN_BY_THE_AUTHORITY],
    );
    // `UPDATE … RETURNING` answers [rows, count] through the pg driver.
    const rows = Array.isArray(claimed[0]) ? (claimed[0] as unknown[]) : claimed;
    return rows.length > 0;
  }

  /** The number as the market writes it (`E31` + ten digits), by the market's own mask. */
  private fiscalNumberOf(countryCode: string, documentType: string, sequence: number): string {
    const format = knownMarket(countryCode)?.documents.numbering.format;
    const point = { establishment: null, emissionPoint: null };
    return format ? format({ sequence, series: '', documentType }, point) : String(sequence);
  }

  // ── Consulta ───────────────────────────────────────────────────────────────

  async list(organizationId: string, kind?: FiscalDocumentEventKind): Promise<FiscalDocumentEvent[]> {
    return this.messageRepo.find({
      where: { organizationId, ...(kind ? { kind } : {}) },
      order: { createdAt: 'DESC' },
      take: 200,
    });
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  /**
   * The company, as a taxpayer of the regime these messages belong to. A commercial approval and an
   * annulment of sequences are messages of one regime: a company of another market has no such
   * message to send, and is told so before anything is built in its name.
   */
  private async requireIssuer(organizationId: string): Promise<Organization> {
    const org = await this.orgRepo.findOne({ where: { id: organizationId } });
    if (!org) throw new NotFoundError('einvoicing.do.organization_not_found');
    if (certificatePolicyFor(org.country)?.regime !== DGII_REGIME) {
      throw new BadRequestError('einvoicing.do.message_belongs_to_dgii_regime');
    }
    if (!org.taxId) {
      throw new BadRequestError('einvoicing.certificate.organization_has_no_tax_id', { label: 'RNC' });
    }
    return org;
  }

  private async credentials(organizationId: string, org: Organization) {
    // The DGII's certificate: a tenant that also operates in another market holds that market's
    // certificate too, and signing a DGII message with it would be rejected.
    const cert = await this.certRepo.findOne({
      where: { organizationId, isActive: true, regime: DGII_REGIME },
      order: { createdAt: 'DESC' },
    });
    if (!cert) {
      throw new BadRequestError('einvoicing.certificate.none_active', { authority: 'DGII' });
    }
    assertCertificateNotExpired(cert.notAfter, { country: org.country ?? this.countryCode, timeZone: org.timezone });
    return { loaded: await this.vault.load(cert), taxId: digitsOf(org.taxId as string) };
  }

  private async recordResult(
    message: FiscalDocumentEvent,
    result: { trackId?: string; estado?: string; mensajes: string[]; raw: unknown },
  ): Promise<FiscalDocumentEvent> {
    message.trackingId = result.trackId ?? null;
    message.response = result.raw;
    message.messages = result.mensajes;
    // The authority answered: whatever this application had noticed before is over.
    message.notice = null;
    message.inFlightUntil = null;
    message.sentAt = new Date();
    message.status = result.estado ? dgiiStatus(result.estado) : FiscalSubmissionStatus.SENT;
    if (isTerminalStatus(message.status)) message.respondedAt = new Date();
    return this.messageRepo.save(message);
  }

  private isRejected(message: FiscalDocumentEvent): boolean {
    return message.status === FiscalSubmissionStatus.REJECTED || message.status === FiscalSubmissionStatus.ERROR;
  }

  private async recordFailure(
    message: FiscalDocumentEvent,
    error: unknown,
  ): Promise<FiscalDocumentEvent> {
    // An outage is retriable; a refusal is not. Conflating them either retries forever or gives up
    // on a message that would have gone through on the next attempt.
    const unreachable = error instanceof ServiceUnavailableException;
    message.status = unreachable ? FiscalSubmissionStatus.CONTINGENCY : FiscalSubmissionStatus.ERROR;
    // This application's words, apart from the authority's (QA-25): what the authority last said
    // stays as it said it. `attempts` counts transmissions, and was counted when one opened.
    message.notice = noticeAfter(message.notice, failureNotice(error, unreachable));
    message.inFlightUntil = null;
    this.logger.error(
      `Evento ${message.kind} (${message.documentNumber ?? message.documentType}) falló: ${(error as Error).message}`,
    );
    return this.messageRepo.save(message);
  }
}

/**
 * How long one transmission of a declaration may take before another may start: the session's
 * authentication and the transport's own timeouts, with room to spare.
 */
const TRANSMISSION_LEASE_MS = 5 * 60 * 1000;

const CATALOGUE_KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;

/** This application's notice for a step that failed: the error's own key, or what kind of failure it was. */
function failureNotice(error: unknown, unreachable: boolean): FiscalNotice {
  const localized = error as { messageKey?: unknown; params?: Record<string, unknown>; message?: unknown };
  if (typeof localized?.messageKey === 'string' && CATALOGUE_KEY.test(localized.messageKey)) {
    return { messageKey: localized.messageKey, params: localized.params ?? {} };
  }
  const text = typeof localized?.message === 'string' ? localized.message : String(error);
  if (CATALOGUE_KEY.test(text)) return { messageKey: text, params: {} };
  return unreachable
    ? { messageKey: 'einvoicing.events.authority_unreachable', params: {} }
    : { messageKey: 'einvoicing.events.step_failed', params: { detail: text } };
}

/** The states of a message the authority has taken: transmitted and not refused. */
const TAKEN_BY_THE_AUTHORITY = [
  FiscalSubmissionStatus.SENT,
  FiscalSubmissionStatus.ACCEPTED,
  FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
];

/** The digits of a tax id, which is what the DGII expects in every RNC element. */
function digitsOf(value: string): string {
  return (value ?? '').replace(/\D/g, '');
}
