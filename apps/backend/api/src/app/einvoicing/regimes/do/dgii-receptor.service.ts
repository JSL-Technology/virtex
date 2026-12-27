import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { announce } from '../../../common/events/domain-event';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Not, Repository } from 'typeorm';
import { type CursorQueryDto, cursorPage } from '../../../common/public-api/cursor-page';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import {
  ReceivedFiscalDocument,
  ReceivedFiscalDocumentKind,
  ReceivedFiscalDocumentStatus,
} from '../../entities/received-fiscal-document.entity';
import { Invoice } from '../../../invoices/entities/invoice.entity';
import { FiscalRegimeSettings } from '../../entities/fiscal-regime-settings.entity';
import { FiscalSubmission } from '../../entities/fiscal-submission.entity';
import { certificatePolicyFor, certificateRegimeFor } from '../../contracts/certificate-policy';
import { CertificateVaultService, LoadedCertificate } from '../../services/certificate-vault.service';
import { withTenant } from '../../../shared/tenancy/tenant-job';
import { dayFirstTimestamp, organizationTimeZone } from '../../../shared/fiscal-clock';
import { BadRequestError, NotFoundError, TooManyRequestsError } from '../../../i18n/localized.exception';
import { EcfSignerService } from './ecf-signer.service';
import { DgiiReceptorAuthService } from './dgii-receptor-auth.service';
import { DgiiEventXmlBuilder } from './dgii-event-xml.builder';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { ecfSchemaName, isEcfType } from './dgii-xsd';
import { isDevLikeEnvironment } from '../../../config/environment';
import { loadTrustAnchors } from '../../services/certificate-trust';
import { assessSigner, certificatesOf, dominicanSigningTime, SignerVerdict } from '../../services/signer-identity';
import { CUSTOMER_REFUSED_DOCUMENT, CustomerRefusedDocumentEvent } from '../../../contracts/business-events/customer-answer.events';
import { declaresDocumentType, elementTexts, readText } from './xml-scan';
import type * as forge from 'node-forge';

const COUNTRY = 'DO';
const RNC = /^(\d{9}|\d{11})$/;
const ENCF = /^E\d{12}$/;

/** ARECF `CodigoMotivoNoRecibido`. */
export const enum NotReceivedMotive {
  SPECIFICATION = 1,
  SIGNATURE = 2,
  DUPLICATE = 3,
  BUYER_MISMATCH = 4,
}

/** What the settings screen shows a Dominican company about its own receptor. */
export interface ReceptorServices {
  ready: boolean;
  inboundAuthentication: boolean;
  /** Up to `/fe`, exclusive: what the DGII's portal asks for. Null without an RNC or a public URL. */
  baseUrl: string | null;
  authenticationUrl: string | null;
  receptionUrl: string | null;
  commercialApprovalUrl: string | null;
}

interface Receptor {
  organizationId: string;
  rnc: string;
  timeZone: string;
  /** Decrypted only when an answer has to be signed (audit 2026-12-12, H-03). */
  certificate: () => Promise<LoadedCertificate>;
}

/**
 * The company as an electronic RECEPTOR (audit 2026-12-10, C-04).
 *
 * The DGII requires every electronic issuer to expose «Recepción» and «Aprobación comercial» to its
 * counterparties (*Descripción Técnica Servicios Emisores Electrónicos*): a supplier posts the e-CF
 * it issued to the company and expects a signed acuse de recibo (ARECF); a customer posts its
 * verdict (ACECF) on an e-CF the company issued. This service is both, for every tenant, addressed
 * by the tenant's RNC.
 *
 * ## What it checks, in the order the ARECF motives are listed
 *
 * 1. the e-CF conforms to its type's XSD (motive 1, especificación);
 * 2. it carries a valid enveloped signature over the whole document (motive 2);
 * 4. it is addressed to this company, `RNCComprador` = the tenant's RNC (motive 4);
 * 3. it was not already received (motive 3, duplicado).
 *
 * Every attempt is kept with the answer given. The ARECF is signed with the tenant's own DGII
 * certificate; a company without one cannot be a receptor and is not found.
 *
 * ## What it does not do
 *
 * - Authentication (`/fe/autenticacion`) is offered (`DgiiReceptorAuthService`) and enforced only
 *   for a company that declared it (`inbound_authentication`): the DGII makes it optional, and a
 *   requirement the counterparties were never told about would refuse every document they send.
 * - A received e-CF is kept as evidence and listed; turning it into a supplier bill is still the
 *   accounts-payable capture's job.
 */
@Injectable()
export class DgiiReceptorService {
  private readonly logger = new Logger(DgiiReceptorService.name);

  constructor(
    @InjectRepository(ReceivedFiscalDocument)
    private readonly received: Repository<ReceivedFiscalDocument>,
    @InjectRepository(SigningCertificate)
    private readonly certificates: Repository<SigningCertificate>,
    @InjectRepository(Invoice)
    private readonly invoices: Repository<Invoice>,
    @InjectRepository(FiscalRegimeSettings)
    private readonly settings: Repository<FiscalRegimeSettings>,
    private readonly authentication: DgiiReceptorAuthService,
    private readonly vault: CertificateVaultService,
    private readonly signer: EcfSignerService,
    private readonly builder: DgiiEventXmlBuilder,
    private readonly schema: DgiiSchemaValidatorService,
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly events: EventEmitter2,
  ) {}

  /** «Recepción»: keep the e-CF and answer with the signed ARECF. */
  async receiveEcf(rnc: string, xml: string, authorization?: string): Promise<string> {
    this.admit();
    refuseDeclarations(xml);
    const receptor = await this.receptor(rnc);
    await this.assertAuthenticated(receptor, authorization);

    const issuer = digitsOf(tagOf(xml, 'RNCEmisor'));
    const eNcf = tagOf(xml, 'eNCF') ?? '';
    // Without these an acuse de recibo cannot even say what it answers.
    if (!RNC.test(issuer) || !ENCF.test(eNcf)) throw new BadRequestError('einvoicing.do.received_document_unreadable');

    return withTenant(this.dataSource, receptor.organizationId, async () => {
      const tipo = tagOf(xml, 'TipoeCF') ?? '';
      const buyer = digitsOf(tagOf(xml, 'RNCComprador'));
      let motive: NotReceivedMotive | null = null;
      // Who signed is kept on the row (`signer_tax_id`): the issuer, or a person signing for it.
      let signer: SignerVerdict | null = null;
      if (!isEcfType(tipo) || (await this.schema.validate(xml, ecfSchemaName(tipo))).length > 0) motive = NotReceivedMotive.SPECIFICATION;
      else if (!this.signer.verify(xml) || !(signer = this.signedBy(xml, issuer)).accepted) motive = NotReceivedMotive.SIGNATURE;
      else if (buyer !== receptor.rnc) motive = NotReceivedMotive.BUYER_MISMATCH;
      else if (await this.alreadyHeld(receptor.organizationId, ReceivedFiscalDocumentKind.FISCAL_DOCUMENT, issuer, eNcf)) {
        motive = NotReceivedMotive.DUPLICATE;
      }

      const record = (answer: NotReceivedMotive | null, acknowledgement: string) =>
        this.received.save(
          this.received.create({
            organizationId: receptor.organizationId,
            countryCode: COUNTRY,
            kind: ReceivedFiscalDocumentKind.FISCAL_DOCUMENT,
            issuerTaxId: issuer,
            issuerName: readText(xml, 'RazonSocialEmisor')?.slice(0, 255) ?? null,
            buyerTaxId: RNC.test(buyer) ? buyer : null,
            documentNumber: eNcf,
            documentType: isEcfType(tipo) ? tipo : null,
            issueDate: isoDateOf(tagOf(xml, 'FechaEmision')),
            total: amountOf(tagOf(xml, 'MontoTotal')),
            status: answer ? ReceivedFiscalDocumentStatus.NOT_RECEIVED : ReceivedFiscalDocumentStatus.RECEIVED,
            reasonCode: answer,
            payload: xml,
            acknowledgement,
            signerTaxId: signer?.accepted ? signer.holderTaxId : null,
            signerVerified: signer?.accepted ? signer.holderKind === 'company' : false,
          }),
        );

      let acknowledgement = await this.acknowledge(receptor, issuer, eNcf, motive);
      try {
        await record(motive, acknowledgement);
      } catch (error) {
        // The same e-CF arrived twice at once and the other copy was kept first.
        if ((error as { code?: string })?.code !== '23505') throw error;
        acknowledgement = await this.acknowledge(receptor, issuer, eNcf, NotReceivedMotive.DUPLICATE);
        await record(NotReceivedMotive.DUPLICATE, acknowledgement);
      }
      return acknowledgement;
    });
  }

  /**
   * «Aprobación comercial»: a customer's verdict on an e-CF this company issued. Answered with
   * success or refusal only, as the DGII's service description defines it.
   */
  async receiveCommercialApproval(rnc: string, xml: string, authorization?: string): Promise<void> {
    this.admit();
    refuseDeclarations(xml);
    const receptor = await this.receptor(rnc);
    await this.assertAuthenticated(receptor, authorization);
    const issuer = digitsOf(tagOf(xml, 'RNCEmisor'));
    const buyer = digitsOf(tagOf(xml, 'RNCComprador'));
    const eNcf = tagOf(xml, 'eNCF') ?? '';
    const estado = tagOf(xml, 'Estado');

    if ((await this.schema.validate(xml, 'ACECF v.1.0.xsd')).length > 0 || !ENCF.test(eNcf)) {
      throw new BadRequestError('einvoicing.do.received_document_fails_schema', { schema: 'ACECF' });
    }
    if (!this.signer.verify(xml)) throw new BadRequestError('einvoicing.do.received_document_signature_invalid');
    if (issuer !== receptor.rnc) throw new BadRequestError('einvoicing.do.commercial_approval_not_for_this_issuer');
    // The verdict is the BUYER's: its certificate, not anyone's, must have signed it (H-02). A
    // natural person's certificate proves the person, not that the person represents the buyer —
    // the DGII keeps that delegation and the certificate does not say it — so such a verdict is
    // kept as unverified: received, shown, and never taken for the buyer's own.
    const signer = RNC.test(buyer) ? this.signedBy(xml, buyer) : null;
    if (!signer?.accepted) {
      throw new BadRequestError('einvoicing.do.received_document_signer_not_counterparty');
    }
    const verified = signer.holderKind === 'company';
    if (!verified) {
      this.logger.warn(`ACECF de ${eNcf} firmado por la persona ${signer.holderTaxId}, no por el RNC ${buyer}: se guarda sin verificar.`);
    }

    const refused = await withTenant(this.dataSource, receptor.organizationId, async (): Promise<CustomerRefusedDocumentEvent | null> => {
      const issued = await this.issuedDocument(receptor.organizationId, eNcf);
      if (!issued) throw new BadRequestError('einvoicing.do.commercial_approval_unknown_document', { eNcf });
      // The buyer, the date and the total must be the ones of the e-CF filed (*Formato Aprobación
      // Comercial* v1.0, fields 4 to 6). Without this, any taxpayer with a certificate of its own
      // could answer for the buyer, and its verdict took the place of the buyer's (QA-16).
      if (issued.payload && !answersDocument(xml, issued.payload)) {
        throw new BadRequestError('einvoicing.do.commercial_approval_does_not_match', { eNcf });
      }
      // A verdict is given once; the same message sent again is not an error.
      if (verified && (await this.alreadyHeld(receptor.organizationId, ReceivedFiscalDocumentKind.COMMERCIAL_APPROVAL, issuer, eNcf))) return null;
      try {
        await this.received.save(
          this.received.create({
            organizationId: receptor.organizationId,
            countryCode: COUNTRY,
            kind: ReceivedFiscalDocumentKind.COMMERCIAL_APPROVAL,
            issuerTaxId: issuer,
            buyerTaxId: RNC.test(buyer) ? buyer : null,
            documentNumber: eNcf,
            documentType: eNcf.substring(1, 3),
            issueDate: isoDateOf(tagOf(xml, 'FechaEmision')),
            total: amountOf(tagOf(xml, 'MontoTotal')),
            status: estado === '1' ? ReceivedFiscalDocumentStatus.ACCEPTED : ReceivedFiscalDocumentStatus.REJECTED,
            rejectionReason: estado === '2' ? readText(xml, 'DetalleMotivoRechazo') : null,
            payload: xml,
            signerTaxId: signer.holderTaxId,
            signerVerified: verified,
          }),
        );
      } catch (error) {
        if ((error as { code?: string })?.code !== '23505') throw error;
        return null;
      }
      if (estado !== '2' || !verified) return null;
      return {
        organizationId: receptor.organizationId,
        documentNumber: eNcf,
        customerTaxId: buyer,
        customerName: issued.payload ? readText(issued.payload, 'RazonSocialComprador') : null,
        reason: readText(xml, 'DetalleMotivoRechazo'),
        invoiceId: issued.invoiceId,
      };
    });
    // A refused e-CF stands until its issuer annuls it with a credit note: somebody has to know.
    if (refused) announce(this.events, CUSTOMER_REFUSED_DOCUMENT, refused);
  }

  /**
   * The e-CF this company issued under that number, as it was filed: an invoice's, or a till's, whose
   * customers used to be answered that it did not exist. An invoice whose document was not filed from
   * here has no payload to compare with.
   */
  private async issuedDocument(organizationId: string, eNcf: string): Promise<{ invoiceId: string | null; payload: string | null } | null> {
    const filed = await this.dataSource.getRepository(FiscalSubmission).findOne({
      where: { organizationId, fiscalNumber: eNcf },
      select: { id: true, invoiceId: true, payload: true },
      order: { createdAt: 'DESC' },
    });
    if (filed) return { invoiceId: filed.invoiceId ?? null, payload: filed.payload ?? null };
    const invoice = await this.invoices.findOne({ where: { organizationId, fiscalNumber: eNcf }, select: { id: true } });
    return invoice ? { invoiceId: invoice.id, payload: null } : null;
  }

  /**
   * The addresses the company registers with its authority as an electronic receptor, and whether
   * it declared authentication. `null` for a company outside this market. `ready` says whether the
   * services answer today: they need the company's RNC and an active certificate to sign with.
   */
  async services(organizationId: string): Promise<ReceptorServices | null> {
    const [organization]: Array<{ country: string | null; tax_id: string | null }> = await this.dataSource.query(
      `SELECT country, tax_id FROM organizations WHERE id = $1`,
      [organizationId],
    );
    if ((organization?.country ?? '').toUpperCase() !== COUNTRY) return null;
    const rnc = digitsOf(organization?.tax_id ?? null);
    let ready = false;
    if (RNC.test(rnc)) {
      ready = await this.receptor(rnc).then(
        (found) => found.organizationId === organizationId,
        () => false,
      );
    }
    const settings = await this.settings.findOne({
      where: { organizationId, countryCode: COUNTRY },
      select: { id: true, inboundAuthentication: true },
    });
    // `API_PUBLIC_URL` is the API's address as the outside reaches it, prefix included
    // (DEPLOYMENT.md §3, and every other link the API builds): adding `API_PREFIX` to it again
    // handed the tenant `/api/v1/api/v1/…` to register with its authority, which answers 404.
    const publicUrl = (this.config.get<string>('API_PUBLIC_URL') ?? '').trim().replace(/\/+$/, '');
    const base = RNC.test(rnc) && publicUrl ? `${publicUrl}/einvoicing/do/receptor/${rnc}` : null;
    return {
      ready,
      inboundAuthentication: settings?.inboundAuthentication ?? false,
      baseUrl: base,
      authenticationUrl: base && `${base}/fe/autenticacion`,
      receptionUrl: base && `${base}/fe/recepcion/api/ecf`,
      commercialApprovalUrl: base && `${base}/fe/aprobacioncomercial/api/ecf`,
    };
  }

  /** What the company received, newest first, a page at a time. */
  list(organizationId: string, { kind, ...page }: CursorQueryDto & { kind?: ReceivedFiscalDocumentKind } = {}) {
    const found = this.received.createQueryBuilder('received').where('received.organizationId = :organizationId', { organizationId });
    if (kind) found.andWhere('received.kind = :kind', { kind });
    return cursorPage(found, page, 'receivedAt');
  }

  /**
   * `GET semilla`, for a company that can act as a receptor. Answered whether or not the company
   * declared authentication: a counterparty that authenticates anyway loses nothing.
   */
  async authenticationSeed(rnc: string): Promise<string> {
    this.admit();
    await this.receptor(rnc);
    return this.authentication.seed(rnc);
  }

  /** `POST validacioncertificado`. */
  async authenticate(rnc: string, signedSeed: string) {
    this.admit();
    refuseDeclarations(signedSeed);
    await this.receptor(rnc);
    return this.authentication.exchange(rnc, signedSeed);
  }

  // ── internals ────────────────────────────────────────────────────────────────

  /**
   * A ceiling on the public endpoints across every company and every caller, per process
   * (`RECEPTOR_GLOBAL_LIMIT_PER_MINUTE`, default 600). The per-route throttles count per client;
   * requests spread over many addresses passed them all, and each one costs a schema validation
   * and a signature check (audit 2026-12-12, H-03). A sliding window of one minute, in buckets of
   * a second: O(60) memory, no clock drift between buckets.
   */
  private admit(now = Date.now()): void {
    const limit = Number(this.config.get('RECEPTOR_GLOBAL_LIMIT_PER_MINUTE') ?? 600) || 600;
    const second = Math.floor(now / 1000);
    for (const key of this.window.keys()) if (key <= second - 60) this.window.delete(key);
    let used = 0;
    for (const count of this.window.values()) used += count;
    if (used >= limit) {
      this.logger.warn(`Receptor: límite global de ${limit} solicitudes por minuto alcanzado.`);
      throw new TooManyRequestsError('einvoicing.do.receptor_busy');
    }
    this.window.set(second, (this.window.get(second) ?? 0) + 1);
  }

  private readonly window = new Map<number, number>();

  /** The bearer token, when the company declared authentication; nothing otherwise. */
  private async assertAuthenticated(receptor: Receptor, authorization: string | undefined): Promise<void> {
    const declared = await withTenant(this.dataSource, receptor.organizationId, () =>
      this.settings.findOne({
        where: { organizationId: receptor.organizationId, countryCode: COUNTRY },
        select: { id: true, inboundAuthentication: true },
      }),
    );
    if (declared?.inboundAuthentication) await this.authentication.assertAuthorized(receptor.rnc, authorization);
  }


  /**
   * The company this RNC names, if it can act as a receptor: a Dominican company with an active,
   * unexpired DGII certificate to sign the acuse de recibo with. The company table carries no
   * row-level policy; its certificates do, so each candidate is asked inside its own tenant.
   */
  private async receptor(rnc: string): Promise<Receptor> {
    if (!RNC.test(rnc)) throw new NotFoundError('einvoicing.do.receptor_not_found');
    const candidates: Array<{ id: string; timezone: string | null; country: string | null }> = await this.dataSource.query(
      `SELECT id, timezone, country FROM organizations
        WHERE upper(country) = $1 AND regexp_replace(coalesce(tax_id, ''), '\\D', '', 'g') = $2`,
      [COUNTRY, rnc],
    );
    for (const candidate of candidates) {
      const stored = await withTenant(this.dataSource, candidate.id, () =>
        this.certificates.findOne({
          where: { organizationId: candidate.id, regime: certificateRegimeFor(COUNTRY), isActive: true },
          order: { createdAt: 'DESC' },
        }),
      );
      if (!stored || (stored.notAfter && stored.notAfter.getTime() < Date.now())) continue;
      return {
        organizationId: candidate.id,
        rnc,
        timeZone: organizationTimeZone({ country: candidate.country ?? COUNTRY, timezone: candidate.timezone ?? undefined }),
        certificate: () => this.vault.load(stored),
      };
    }
    throw new NotFoundError('einvoicing.do.receptor_not_found');
  }

  /**
   * Whether the certificate that signed `xml` chains to an authority the DGII accepts and belongs
   * to `taxId` (or to a natural person, the representative the DO allows). Every refusal is logged
   * with its reason; the counterparty only learns «error de firma digital».
   */
  private signedBy(xml: string, taxId: string): SignerVerdict {
    const policy = certificatePolicyFor(COUNTRY);
    if (!policy) return { accepted: false, reason: 'no_trust_store' };
    const now = new Date();
    const verdict = assessSigner(certificatesOf(elementTexts(xml, 'X509Certificate')), {
      country: COUNTRY,
      taxId,
      policy,
      anchors: this.trustAnchors(),
      signedAt: dominicanSigningTime(tagOf(xml, 'FechaHoraFirma'), now),
      now,
      developmentWithoutStore: isDevLikeEnvironment() && this.trustAnchors().length === 0,
      allowTestCertificates: this.vault.testCertificatesAllowed(),
    });
    if (!verdict.accepted) {
      this.logger.warn(`Firma de ${taxId} rechazada en recepción: ${verdict.reason}${verdict.detail ? ` (${verdict.detail})` : ''}.`);
    }
    return verdict;
  }

  private anchors?: forge.pki.Certificate[];

  private trustAnchors(): forge.pki.Certificate[] {
    this.anchors ??= loadTrustAnchors(COUNTRY, (name) => this.config.get<string>(name));
    return this.anchors;
  }

  private async alreadyHeld(organizationId: string, kind: ReceivedFiscalDocumentKind, issuer: string, eNcf: string): Promise<boolean> {
    const held = await this.received.findOne({
      where: {
        organizationId,
        kind,
        issuerTaxId: issuer,
        documentNumber: eNcf,
        status: Not(ReceivedFiscalDocumentStatus.NOT_RECEIVED),
        // A verdict signed by an unverified person does not take the buyer's place.
        ...(kind === ReceivedFiscalDocumentKind.COMMERCIAL_APPROVAL ? { signerVerified: true } : {}),
      },
      select: { id: true },
    });
    return Boolean(held);
  }

  /** The ARECF, checked against its XSD and signed with the receptor's certificate. */
  private async acknowledge(receptor: Receptor, issuer: string, eNcf: string, motive: NotReceivedMotive | null): Promise<string> {
    const xml = this.builder.buildReceiptAcknowledgement({
      rncEmisor: issuer,
      rncComprador: receptor.rnc,
      eNCF: eNcf,
      estado: motive ? 1 : 0,
      codigoMotivoNoRecibido: motive ?? undefined,
      fechaHoraAcuseRecibo: dayFirstTimestamp(receptor.timeZone),
    });
    await this.schema.assertValidUnsigned(xml, 'ARECF v1.0.xsd', 'ARECF');
    if (motive) this.logger.log(`e-CF ${eNcf} de ${issuer}: no recibido (motivo ${motive}).`);
    return this.signer.sign(xml, await receptor.certificate(), 'ARECF');
  }
}

/** Whether a verdict states the buyer, the date and the total of the e-CF it answers, as it was filed. */
function answersDocument(verdict: string, filed: string): boolean {
  const total = (xml: string) => Number(tagOf(xml, 'MontoTotal') ?? NaN);
  return (
    digitsOf(tagOf(verdict, 'RNCComprador')) === digitsOf(tagOf(filed, 'RNCComprador')) &&
    isoDateOf(tagOf(verdict, 'FechaEmision')) === isoDateOf(tagOf(filed, 'FechaEmision')) &&
    Math.abs(total(verdict) - total(filed)) < 0.005
  );
}

function tagOf(xml: string, name: string): string | null {
  return new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1]?.trim() ?? null;
}

function digitsOf(value: string | null): string {
  return (value ?? '').replace(/\D/g, '');
}

/** `DD-MM-YYYY` → `YYYY-MM-DD`, or null. */
function isoDateOf(value: string | null): string | null {
  const match = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(value ?? '');
  return match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : null;
}

function amountOf(value: string | null): string | null {
  return value && /^-?\d{1,16}(\.\d{1,2})?$/.test(value) ? value : null;
}

/**
 * Refuse, before anything reads it, a document that declares a document type or an entity (R-23):
 * no e-CF, approval or seed of the DGII's exchange declares one, and a declaration is what an
 * entity expansion or an external-entity read needs. The issuer is answered that the document is
 * malformed; nothing is kept and no acuse is signed for it.
 */
function refuseDeclarations(xml: string): void {
  if (declaresDocumentType(xml ?? '')) throw new BadRequestError('einvoicing.do.received_document_declares_doctype');
}
