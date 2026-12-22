import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import { FiscalDocumentEvent, FiscalDocumentEventKind } from '../../entities/fiscal-document-event.entity';
import { FiscalSubmissionStatus } from '../../entities/fiscal-submission.entity';
import { isElectronicDocumentType, knownMarket } from '../../../markets';
import { FiscalRangeService } from '../../services/fiscal-range.service';
import { EcfSignerService } from './ecf-signer.service';
import { DgiiEventXmlBuilder, VoidedSequenceRange } from './dgii-event-xml.builder';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { DgiiTransportService, RANGE_VOID_NOT_OFFERED } from './dgii-transport.service';
import {
  DGII_EVENT_ORIGIN,
  DgiiEventTransmission,
  type DgiiTaxpayer,
  digitsOf,
  OWED_TO_THE_AUTHORITY,
  TAKEN_BY_THE_AUTHORITY,
  TRANSMISSION_LEASE_MS,
} from './dgii-event-transmission';
import { AuthorityServiceNotOfferedError } from '../fiscal-regime.types';
import type { NumberRangeVoidsPort, SequenceVoidRequest } from '../fiscal-document-events.port';
import { dayFirstTimestamp, organizationTimeZone } from '../../../shared/fiscal-clock';
import { BadRequestError, ConflictError, NotFoundError, UnprocessableEntityError } from '../../../i18n/localized.exception';

/**
 * Declaring to the DGII the numbers of an authorized range that will never be used (ANECF).
 *
 * The message takes the same path as a comprobante — build, sign with the tenant's certificate,
 * transmit, record what was answered — with the row written BEFORE anything can fail, so an attempt
 * is never invisible (`DgiiEventTransmission`).
 */
@Injectable()
export class DgiiRangeVoidService implements NumberRangeVoidsPort {
  private readonly logger = new Logger(DgiiRangeVoidService.name);

  constructor(
    @InjectRepository(FiscalDocumentEvent)
    private readonly events: Repository<FiscalDocumentEvent>,
    private readonly transmission: DgiiEventTransmission,
    private readonly signer: EcfSignerService,
    private readonly builder: DgiiEventXmlBuilder,
    private readonly transport: DgiiTransportService,
    /** The tenant's authorised ranges, the DGII's among every market's. */
    private readonly ranges: FiscalRangeService,
    private readonly dataSource: DataSource,
    /** Checks each message against its official XSD before it is signed. */
    private readonly schema: DgiiSchemaValidatorService,
  ) {}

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
    const org = await this.transmission.requireTaxpayer(organizationId);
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
      const taken = await events.findOne({ where: { ...sameStretch, status: In([...TAKEN_BY_THE_AUTHORITY]) }, order: { createdAt: 'DESC' } });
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
          ...DGII_EVENT_ORIGIN,
          declaredBy: request.declaredBy ?? null,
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
    const due = await this.events.find({
      where: {
        organizationId,
        kind: FiscalDocumentEventKind.NUMBER_RANGE_VOID,
        stretchClosedAt: Not(IsNull()),
        status: In([...OWED_TO_THE_AUTHORITY]),
      },
      order: { createdAt: 'ASC' },
      take: limit,
    });
    if (!due.length) return 0;
    const org = await this.transmission.requireTaxpayer(organizationId);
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
  private async declareVoid(org: DgiiTaxpayer, event: FiscalDocumentEvent, claimed: boolean): Promise<FiscalDocumentEvent> {
    if (!claimed && !(await this.transmission.claim(event))) {
      throw new ConflictError('einvoicing.do.range_void_in_flight', { from: String(event.sequenceFrom), to: String(event.sequenceTo) });
    }
    const message = await this.transmission.current(event);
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
      const certificate = await this.transmission.certificateOf(org);
      const xml = this.builder.buildSequenceVoid({
        rnc: digitsOf(org.taxId),
        fechaHoraAnulacion: dayFirstTimestamp(organizationTimeZone(org)),
        ranges: [stretch],
      });

      await this.schema.assertValidUnsigned(xml, 'ANECF v.1.0.xsd', 'ANECF');
      const signedXml = this.signer.sign(xml, certificate, 'ANECF');
      const recorded = await this.transmission.transmit(message, signedXml, certificate, (token) =>
        this.transport.voidSequenceRange(org.id, token, signedXml),
      );
      if (recorded.status !== FiscalSubmissionStatus.REJECTED) {
        this.logger.log(`Declarados a la DGII ${stretch.desde}–${stretch.hasta}.`);
      }
      return recorded;
    } catch (error) {
      // The numbers stay closed: the declaration is what failed, and it is sent again.
      return this.transmission.recordFailure(message, error);
    }
  }

  /** The number as the market writes it (`E31` + ten digits), by the market's own mask. */
  private fiscalNumberOf(countryCode: string, documentType: string, sequence: number): string {
    const format = knownMarket(countryCode)?.documents.numbering.format;
    const point = { establishment: null, emissionPoint: null };
    return format ? format({ sequence, series: '', documentType }, point) : String(sequence);
  }
}
