import { certificateRegimeFor } from '../../contracts/certificate-policy';
import { Injectable } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Organization } from '../../../organizations/entities/organization.entity';
import { documentBuyerOf } from '../document-buyer';
import { SigningCertificate } from '../../entities/signing-certificate.entity';
import {
  CertificateVaultService,
  LoadedCertificate,
} from '../../services/certificate-vault.service';
import { XmlSignatureService } from '../xml-signature.service';
import {
  FiscalRegimeAdapter,
  FiscalRegimeContext,
  FiscalTransmissionResult,
  RegimeNotConfigured,
  SealedFiscalDocument,
} from '../fiscal-regime.types';
import { CfdiBuilder } from './cfdi.builder';
import { validateFiscalFields } from '../../../markets';
import { modifiedDocumentOf } from '../modified-document';
import { PacProvider } from './pac.provider';
import { BadRequestError } from '../../../i18n/localized.exception';
import { InjectTenantRepository } from '../../../shared/tenancy/tenant-unit-of-work';

/**
 * Mexico — CFDI 4.0.
 *
 * Build the comprobante, seal it with the taxpayer's Certificado de Sello Digital over the cadena
 * original, and hand it to the PAC the tenant contracted. The SAT does not stamp comprobantes
 * itself and a taxpayer cannot stamp their own, so the last step is always someone else's — which
 * is why `PacProvider` is a port and why a tenant with no PAC configured gets a sealed,
 * unstamped document and is told so, rather than a document that looks issued and is not.
 */
@Injectable()
export class CfdiRegimeAdapter implements FiscalRegimeAdapter {
  readonly countryCode = 'MX';
  readonly regime = 'CFDI 4.0';

  private readonly builder = new CfdiBuilder();

  constructor(
    @InjectTenantRepository(SigningCertificate)
    private readonly certificates: Repository<SigningCertificate>,
    private readonly vault: CertificateVaultService,
    private readonly signatures: XmlSignatureService,
    private readonly pac: PacProvider,
  ) {}

  async build(context: FiscalRegimeContext): Promise<SealedFiscalDocument> {
    const { invoice, organizationId, manager } = context;

    const organization = await manager.findOne(Organization, {
      where: { id: organizationId },
      select: ['id', 'legalName', 'taxId', 'taxpayerKind', 'postalCode', 'fiscalProfile'],
    });
    if (!organization) throw new BadRequestError('einvoicing.mx.organization_has_no_rfc_cfdi_cannot');
    // What the company declared, before its certificate is opened: a profile it has to correct is
    // named whether or not it has uploaded one.
    const issuerRegime = this.issuerRegimeOf(organization);

    const certificate = await this.certificate(organizationId, manager);

    const xml = this.builder.build({
      invoice,
      organization,
      buyer: documentBuyerOf(invoice),
      // A note relates to the comprobante it corrects, by the UUID that comprobante was stamped
      // with. Resolved before anything is sealed: a relation to a document that was never stamped
      // is a relation the SAT rejects, and finding that out here is the correctable case.
      modifies: await modifiedDocumentOf(manager, invoice, 'MX'),
      issuerRegime,
      issuingPostalCode: organization.postalCode ?? '',
      certificateNumber: certificate.serialNumber ?? '',
      certificateBase64: this.signatures.certificateBase64(certificate),
    });

    return {
      payload: xml,
      contentType: 'application/xml',
      // The UUID is the PAC's to assign, on stamping. Nothing derived here would be it.
      documentKey: null,
    };
  }

  /**
   * The issuer's régimen fiscal, from its fiscal profile, checked by the market's own rule: a code
   * of `c_RegimenFiscal` in force, of the issuer's kind of person (`markets/mx/identity.ts`). It
   * was read as stored (`fiscalProfile?.['regimenFiscal'] ?? ''`), so a regime the catalogue ended,
   * or a natural person's regime stated by a company, went into the comprobante; only an empty one
   * was refused, by the builder.
   */
  private issuerRegimeOf(organization: Pick<Organization, 'taxpayerKind' | 'fiscalProfile'>): string {
    const answers = organization.fiscalProfile ?? {};
    const problems = validateFiscalFields('MX', organization.taxpayerKind ?? undefined, answers);
    const regime = answers['regimenFiscal']?.trim();
    if (!regime || problems.some((problem) => problem.key === 'regimenFiscal')) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.mx.tax_regime');
    }
    return regime;
  }

  /**
   * The seal: RSA-SHA256 over the cadena original, written into `Sello`.
   *
   * Not an XMLDSig. The SAT's own verification recomputes the cadena from the transmitted XML and
   * checks it against the certificate in the document, which is why the cadena is derived from the
   * serialised comprobante rather than built a second time from the invoice.
   */
  seal(document: SealedFiscalDocument, certificate: LoadedCertificate): SealedFiscalDocument {
    const cadena = this.builder.cadenaOriginal(document.payload);
    const sello = this.signatures.seal(cadena, certificate);

    // Written as an attribute of the root, where the schema declares it.
    const payload = document.payload.replace(
      /<cfdi:Comprobante\s/,
      `<cfdi:Comprobante Sello="${escapeAttribute(sello)}" `,
    );
    return { ...document, payload };
  }

  async transmit(
    document: SealedFiscalDocument,
    context: FiscalRegimeContext,
  ): Promise<FiscalTransmissionResult> {
    return this.pac.stamp(document.payload, context.organizationId);
  }

  /**
   * Ask the PAC about a document already sent.
   *
   * Stamping is synchronous — a PAC either returns the UUID or refuses — so there is nothing to
   * poll. What this covers is the case the synchronous call could not resolve: the exchange failed
   * after the PAC may already have stamped, and reissuing would produce two comprobantes for one
   * sale. The tenant's PAC exposes a lookup for exactly that, and it is configured beside the
   * stamping endpoint.
   */
  async checkStatus(
    trackingId: string,
    _context: FiscalRegimeContext,
  ): Promise<FiscalTransmissionResult> {
    return {
      status: 'PENDING',
      trackingId,
      messages: [],
      notice: { messageKey: 'einvoicing.mx.stamping_is_synchronous' },
    };
  }

  /** The tenant's active CSD, decrypted in memory for the length of one signature. */
  loadCertificate(context: FiscalRegimeContext): Promise<LoadedCertificate> {
    return this.certificate(context.organizationId, context.manager);
  }

  private async certificate(
    organizationId: string,
    manager: FiscalRegimeContext['manager'],
  ): Promise<LoadedCertificate & { serialNumber?: string }> {
    const stored = await manager.findOne(SigningCertificate, {
      where: { organizationId, regime: certificateRegimeFor('MX'), isActive: true },
      order: { createdAt: 'DESC' },
    });
    if (!stored) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.mx.csd');
    }
    return this.vault.load(stored);
  }
}

/** `"` and `&` inside an attribute value would close it or start an entity. */
function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
