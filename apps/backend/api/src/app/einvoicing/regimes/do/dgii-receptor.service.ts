import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Not, Repository } from 'typeorm';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import {
  ReceivedFiscalDocument,
  ReceivedFiscalDocumentKind,
  ReceivedFiscalDocumentStatus,
} from '../../entities/received-fiscal-document.entity';
import { Invoice } from '../../../invoices/entities/invoice.entity';
import { certificateRegimeFor } from '../../contracts/certificate-policy';
import { CertificateVaultService, LoadedCertificate } from '../../services/certificate-vault.service';
import { withTenant } from '../../../shared/tenancy/tenant-job';
import { dayFirstTimestamp, organizationTimeZone } from '../../../shared/fiscal-clock';
import { BadRequestError, NotFoundError } from '../../../i18n/localized.exception';
import { EcfSignerService } from './ecf-signer.service';
import { DgiiEventXmlBuilder } from './dgii-event-xml.builder';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { ecfSchemaName, isEcfType } from './dgii-xsd';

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

interface Receptor {
  organizationId: string;
  rnc: string;
  timeZone: string;
  certificate: LoadedCertificate;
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
 * - The optional authentication service (`/fe/autenticacion`) is not offered: the DGII makes it
 *   optional, and integrity rests on the signature checked above.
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
    private readonly vault: CertificateVaultService,
    private readonly signer: EcfSignerService,
    private readonly builder: DgiiEventXmlBuilder,
    private readonly schema: DgiiSchemaValidatorService,
    private readonly dataSource: DataSource,
  ) {}

  /** «Recepción»: keep the e-CF and answer with the signed ARECF. */
  async receiveEcf(rnc: string, xml: string): Promise<string> {
    const issuer = digitsOf(tagOf(xml, 'RNCEmisor'));
    const eNcf = tagOf(xml, 'eNCF') ?? '';
    // Without these an acuse de recibo cannot even say what it answers.
    if (!RNC.test(issuer) || !ENCF.test(eNcf)) throw new BadRequestError('einvoicing.do.received_document_unreadable');

    const receptor = await this.receptor(rnc);
    return withTenant(this.dataSource, receptor.organizationId, async () => {
      const tipo = tagOf(xml, 'TipoeCF') ?? '';
      const buyer = digitsOf(tagOf(xml, 'RNCComprador'));
      let motive: NotReceivedMotive | null = null;
      if (!isEcfType(tipo) || (await this.schema.validate(xml, ecfSchemaName(tipo))).length > 0) motive = NotReceivedMotive.SPECIFICATION;
      else if (!this.signer.verify(xml)) motive = NotReceivedMotive.SIGNATURE;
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
            buyerTaxId: RNC.test(buyer) ? buyer : null,
            documentNumber: eNcf,
            documentType: isEcfType(tipo) ? tipo : null,
            issueDate: isoDateOf(tagOf(xml, 'FechaEmision')),
            total: amountOf(tagOf(xml, 'MontoTotal')),
            status: answer ? ReceivedFiscalDocumentStatus.NOT_RECEIVED : ReceivedFiscalDocumentStatus.RECEIVED,
            reasonCode: answer,
            payload: xml,
            acknowledgement,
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
  async receiveCommercialApproval(rnc: string, xml: string): Promise<void> {
    const receptor = await this.receptor(rnc);
    const issuer = digitsOf(tagOf(xml, 'RNCEmisor'));
    const buyer = digitsOf(tagOf(xml, 'RNCComprador'));
    const eNcf = tagOf(xml, 'eNCF') ?? '';
    const estado = tagOf(xml, 'Estado');

    if ((await this.schema.validate(xml, 'ACECF v.1.0.xsd')).length > 0 || !ENCF.test(eNcf)) {
      throw new BadRequestError('einvoicing.do.received_document_fails_schema', { schema: 'ACECF' });
    }
    if (!this.signer.verify(xml)) throw new BadRequestError('einvoicing.do.received_document_signature_invalid');
    if (issuer !== receptor.rnc) throw new BadRequestError('einvoicing.do.commercial_approval_not_for_this_issuer');

    await withTenant(this.dataSource, receptor.organizationId, async () => {
      const issued = await this.invoices.findOne({
        where: { organizationId: receptor.organizationId, fiscalNumber: eNcf },
        select: { id: true },
      });
      if (!issued) throw new BadRequestError('einvoicing.do.commercial_approval_unknown_document', { eNcf });
      // A verdict is given once; the same message sent again is not an error.
      if (await this.alreadyHeld(receptor.organizationId, ReceivedFiscalDocumentKind.COMMERCIAL_APPROVAL, issuer, eNcf)) return;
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
            rejectionReason: estado === '2' ? tagOf(xml, 'DetalleMotivoRechazo') : null,
            payload: xml,
          }),
        );
      } catch (error) {
        if ((error as { code?: string })?.code !== '23505') throw error;
      }
    });
  }

  /** What the company received, newest first. */
  list(organizationId: string, kind?: ReceivedFiscalDocumentKind): Promise<ReceivedFiscalDocument[]> {
    return this.received.find({
      where: { organizationId, ...(kind ? { kind } : {}) },
      order: { receivedAt: 'DESC' },
      take: 500,
    });
  }

  // ── internals ────────────────────────────────────────────────────────────────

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
        certificate: this.vault.load(stored),
      };
    }
    throw new NotFoundError('einvoicing.do.receptor_not_found');
  }

  private async alreadyHeld(organizationId: string, kind: ReceivedFiscalDocumentKind, issuer: string, eNcf: string): Promise<boolean> {
    const held = await this.received.findOne({
      where: { organizationId, kind, issuerTaxId: issuer, documentNumber: eNcf, status: Not(ReceivedFiscalDocumentStatus.NOT_RECEIVED) },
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
    return this.signer.sign(xml, receptor.certificate, 'ARECF');
  }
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
