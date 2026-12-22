import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { FiscalDocumentEvent } from '../../entities/fiscal-document-event.entity';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { FiscalNotice, FiscalSubmissionStatus, noticeAfter } from '../../entities/fiscal-submission.entity';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import { Organization } from '../../../organizations/entities/organization.entity';
import { certificatePolicyFor } from '../../contracts/certificate-policy';
import { CertificateVaultService, LoadedCertificate } from '../../services/certificate-vault.service';
import { assertCertificateNotExpired } from '../../services/certificate-inspector';
import { BadRequestError, NotFoundError } from '../../../i18n/localized.exception';
import { DgiiAuthService } from './dgii-auth.service';
import { AuthorityServiceNotOfferedError } from '../fiscal-regime.types';
import { DgiiTransportError } from './dgii-delivery';
import { DgiiCredentialsRefusedError } from './dgii-error-message';
import { DgiiSession } from './dgii-session';
import type { DgiiReceptionResult } from './dgii-transport.service';
import { dgiiStatus, isTerminalStatus } from './dgii-estado';

/** What this market's signing certificates are filed under (`signing_certificates.regime`). */
const DGII_REGIME = 'DGII';

/** Whose authority these events are for: recorded on every row, as a submission records it. */
export const DGII_EVENT_ORIGIN = { countryCode: 'DO', regime: 'DGII e-CF' } as const;

/**
 * How long one transmission of a declaration may take before another may start: the session's
 * authentication and the transport's own timeouts, with room to spare.
 */
export const TRANSMISSION_LEASE_MS = 5 * 60 * 1000;

/** The states of a declaration the authority has taken: transmitted and not refused. */
export const TAKEN_BY_THE_AUTHORITY: readonly FiscalSubmissionStatus[] = [
  FiscalSubmissionStatus.SENT,
  FiscalSubmissionStatus.ACCEPTED,
  FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
];

/** The states of a declaration an outage kept from the authority: what the reconciler sends again. */
export const OWED_TO_THE_AUTHORITY: readonly FiscalSubmissionStatus[] = [
  FiscalSubmissionStatus.PENDING,
  FiscalSubmissionStatus.CONTINGENCY,
];

/** The company as a taxpayer of the DGII: what a declaration states of it, and nothing else of it. */
export type DgiiTaxpayer = Pick<Organization, 'id' | 'taxId' | 'country' | 'timezone'>;

/**
 * How a declaration ABOUT documents — a commercial verdict, a void of unused numbers — is sent to
 * the DGII and what is kept of it: who may send it and with which certificate, the lease that keeps
 * one declaration from being in flight twice, and the record of each outcome. What each
 * declaration says is its own service's.
 */
@Injectable()
export class DgiiEventTransmission {
  private readonly logger = new Logger(DgiiEventTransmission.name);

  constructor(
    @InjectRepository(FiscalDocumentEvent)
    private readonly events: Repository<FiscalDocumentEvent>,
    @InjectRepository(SigningCertificate)
    private readonly certificates: Repository<SigningCertificate>,
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    private readonly vault: CertificateVaultService,
    private readonly auth: DgiiAuthService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * The company, as a taxpayer of the regime these messages belong to. A commercial approval and an
   * annulment of sequences are messages of one regime: a company of another market has no such
   * message to send, and is told so before anything is built in its name.
   */
  async requireTaxpayer(organizationId: string): Promise<DgiiTaxpayer> {
    const org = await this.organizations.findOne({ where: { id: organizationId } });
    if (!org) throw new NotFoundError('einvoicing.do.organization_not_found');
    if (certificatePolicyFor(org.country)?.regime !== DGII_REGIME) {
      throw new BadRequestError('einvoicing.do.message_belongs_to_dgii_regime');
    }
    if (!org.taxId) {
      throw new BadRequestError('einvoicing.certificate.organization_has_no_tax_id', { label: 'RNC' });
    }
    return org;
  }

  /**
   * The company's DGII certificate in force, decrypted for one signature. A tenant that also
   * operates in another market holds that market's certificate too, and signing a DGII message with
   * it would be rejected.
   */
  async certificateOf(org: DgiiTaxpayer): Promise<LoadedCertificate> {
    const cert = await this.certificates.findOne({
      where: { organizationId: org.id, isActive: true, regime: DGII_REGIME },
      order: { createdAt: 'DESC' },
    });
    if (!cert) {
      throw new BadRequestError('einvoicing.certificate.none_active', { authority: 'DGII' });
    }
    assertCertificateNotExpired(cert.notAfter, { country: org.country ?? DGII_EVENT_ORIGIN.countryCode, timeZone: org.timezone });
    return this.vault.load(cert);
  }

  /** Take the lease of a declaration's transmission; false when one is in flight, or it was taken. */
  async claim(event: Pick<FiscalDocumentEvent, 'id' | 'organizationId'>): Promise<boolean> {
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

  /** The event as it stands now, for whoever holds its lease. */
  current(event: Pick<FiscalDocumentEvent, 'id' | 'organizationId'>): Promise<FiscalDocumentEvent> {
    return this.events.findOneByOrFail({ id: event.id, organizationId: event.organizationId });
  }

  /**
   * One transmission of a signed declaration, already claimed: counted when it opens, with the
   * bearer token renewed once if refused, and its answer recorded. A failure is the caller's to
   * record ({@link recordFailure}), with the ones of its own steps.
   */
  async transmit(
    message: FiscalDocumentEvent,
    signedXml: string,
    certificate: LoadedCertificate,
    send: (token: string) => Promise<DgiiReceptionResult>,
  ): Promise<FiscalDocumentEvent> {
    const sentBefore = message.sentAt ?? null;
    message.payload = signedXml;
    message.status = FiscalSubmissionStatus.PENDING;
    message.attempts += 1;
    // Written before the request leaves: a process that dies half-way leaves it said that the
    // authority may hold the declaration.
    message.sentAt = new Date();
    await this.events.save(message);
    let opened = false;
    try {
      const session = new DgiiSession(this.auth, message.organizationId, certificate);
      const result = await session.call((token) => {
        opened = true;
        return send(token);
      });
      return await this.recordResult(message, result);
    } catch (error) {
      // The authentication failed before anything was sent, or the request certainly never arrived.
      if (!opened || neverArrived(error)) message.sentAt = sentBefore;
      throw error;
    }
  }

  async recordFailure(message: FiscalDocumentEvent, error: unknown): Promise<FiscalDocumentEvent> {
    // An outage is retriable; a refusal is not. Conflating them either retries forever or gives up
    // on a message that would have gone through on the next attempt.
    const unreachable = error instanceof ServiceUnavailableException;
    message.status = unreachable ? FiscalSubmissionStatus.CONTINGENCY : FiscalSubmissionStatus.ERROR;
    // This application's words, apart from the authority's (QA-25): what the authority last said
    // stays as it said it. `attempts` counts transmissions, and was counted when one opened.
    message.notice = noticeAfter(message.notice, failureNotice(error, unreachable));
    message.inFlightUntil = null;
    this.logger.error(`Evento ${message.kind} (${message.documentNumber ?? message.documentType}) falló: ${(error as Error).message}`);
    return this.events.save(message);
  }

  private async recordResult(message: FiscalDocumentEvent, result: DgiiReceptionResult): Promise<FiscalDocumentEvent> {
    message.trackingId = result.trackId ?? null;
    message.response = result.raw;
    message.messages = result.mensajes;
    // The authority answered: whatever this application had noticed before is over.
    message.notice = null;
    message.inFlightUntil = null;
    message.status = result.estado ? dgiiStatus(result.estado) : FiscalSubmissionStatus.SENT;
    message.respondedAt = isTerminalStatus(message.status) ? new Date() : null;
    return this.events.save(message);
  }
}

/** Whether a transmission that was opened certainly never reached the service it was for. */
function neverArrived(error: unknown): boolean {
  if (error instanceof DgiiCredentialsRefusedError || error instanceof AuthorityServiceNotOfferedError) return true;
  return error instanceof DgiiTransportError && error.delivery === FiscalDelivery.NOT_DELIVERED;
}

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

/** The digits of a tax id, which is what the DGII expects in every RNC element. */
export function digitsOf(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}
