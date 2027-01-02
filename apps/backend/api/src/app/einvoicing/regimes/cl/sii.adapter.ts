import { escapeXmlText } from '../xml-text';
import { certificateRegimeFor } from '../../contracts/certificate-policy';
import { Injectable } from '@nestjs/common';
import { CertificateVaultService, LoadedCertificate } from '../../services/certificate-vault.service';
import { XmlSignatureService } from '../xml-signature.service';
import { RegimeTransportService } from '../regime-transport.service';
import { FiscalRangeService } from '../../services/fiscal-range.service';
import { modifiedDocumentOf } from '../modified-document';
import { FiscalRangeSecretKind } from '../../entities/fiscal-document-range.entity';
import {
  FiscalRegimeAdapter,
  FiscalRegimeContext,
  FiscalTransmissionResult,
  RegimeNotConfigured,
  SealedFiscalDocument,
  StoredSeal,
} from '../fiscal-regime.types';
import { RegimeAdapterBase } from '../regime-adapter.base';
import { documentBuyerOf } from '../document-buyer';
import { SiiSchemaValidatorService } from './sii-schema-validator.service';
import { SiiBuilder, SiiIssuer, SiiOrigin, siiDocumentId, siiDocumentKey } from './sii.builder';
import { assertAuthorises, readAuthorisedFolios } from './authorised-folios';
import { siiRut } from './sii-rut';
import { isoLocalTimestamp } from '../../../shared/fiscal-clock';
import { BadRequestError } from '../../../i18n/localized.exception';
import type {
  OrganizationFiscalIdentity,
  OrganizationIssuerParticulars,
} from '../../../organizations/contracts/fiscal-identity.contract';
import { validateFiscalFields } from '../../../markets';

/**
 * The longest `DirOrigen`, `CmnaOrigen` and `CiudadOrigen` the SII's schema takes
 * (`docs/fiscal/cl-chile/02-xsd/schema_dte_extraido/DTE_v10.xsd`, of 06/02/2026: 70, and
 * `ComunaType` and `CiudadType` of `SiiTypes_v10.xsd`, 20). The Formato DTE's table says 60 for the
 * address; the schema is what the SII validates a document against.
 */
const ORIGIN_ADDRESS_MAX = 70;
const ORIGIN_COMUNA_MAX = 20;
const ORIGIN_CITY_MAX = 20;

/**
 * Chile — Documento Tributario Electrónico, SII.
 *
 * ## Two signatures, two keys, and they are not interchangeable
 *
 * A Chilean DTE is signed twice:
 *
 * 1. The **timbre** (`TED`) is sealed with the RSA key the SII delivered with the range's
 *    authorisation (`RSASK`, beside the CAF and never inside a document). That is what makes the
 *    folio verifiable offline from a printed document.
 * 2. The **document** is signed with the taxpayer's own certificate, referencing the `Documento`
 *    element by id rather than the envelope.
 *
 * Sealing the timbre with the taxpayer's certificate, or signing the envelope instead of the
 * `Documento`, both produce a document the SII rejects — and each with a message about a
 * signature, which is the least informative kind of rejection to diagnose. So the CAF's key is
 * read from the range the folio came from and never confused with the certificate.
 *
 * ## The peso has no minor unit
 *
 * The SII rejects a decimal point in an amount. `SiiBuilder` writes whole pesos and refuses an
 * amount with cents, in the timbre's `MNT` and in the document alike: the sealed total and the
 * document's are the same reading of the same column.
 */
@Injectable()
export class SiiRegimeAdapter extends RegimeAdapterBase implements FiscalRegimeAdapter {
  readonly countryCode = 'CL';
  readonly regime = 'SII DTE';

  private readonly builder = new SiiBuilder();

  constructor(
    vault: CertificateVaultService,
    private readonly signatures: XmlSignatureService,
    private readonly transport: RegimeTransportService,
    private readonly ranges: FiscalRangeService,
    private readonly schema: SiiSchemaValidatorService,
  ) {
    super({ regime: certificateRegimeFor('CL') }, vault);
  }

  async build(context: FiscalRegimeContext): Promise<SealedFiscalDocument> {
    const organization = await this.organizationOf(context);
    const settings = await this.settingsOf(context.manager, context.organizationId, 'CL');
    const issuer = this.issuerOf(organization);
    const origin = this.originOf(organization, settings?.originCity ?? null);
    const issuerRut = siiRut(organization.taxId);
    if (!issuerRut) throw new BadRequestError('einvoicing.cl.organization_has_no_rut_sii_does');

    const folio = this.assignedNumber(context, this.regime);
    const documentType = this.builder.documentType(context.invoice);
    const range = await this.ranges.rangeContaining(context.manager, {
      organizationId: context.organizationId,
      countryCode: 'CL',
      documentType,
      number: folio,
      series: context.invoice.fiscalSeries ?? undefined,
    });

    if (range.secretKind !== FiscalRangeSecretKind.AUTHORISED_FOLIOS || !range.encryptedSecret) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.caf_for_folio');
    }

    // The authorisation the range was registered with, read whole and checked again: the company's,
    // for this type and exactly these folios. Registration checked the same (`range-secrets.ts`);
    // asking again here is what keeps a range edited afterwards from sealing with another's key.
    const { privateKeyPem, ...authorisation } = readAuthorisedFolios(await this.ranges.secretOfRange(range));
    assertAuthorises(authorisation, { issuerRut, documentType, from: Number(range.startsAt), to: Number(range.endsAt) });

    const input = {
      invoice: context.invoice,
      organization,
      buyer: documentBuyerOf(context.invoice),
      // On a nota de crédito/débito: the DTE it refers to, with the SII's CodRef for why.
      modifies: await modifiedDocumentOf(context.manager, context.invoice, 'CL'),
      folio,
      authorisation,
      issuer,
      origin,
      // One reading of the company's clock for the timbre's TSTED and the document's TmstFirma. It
      // was the issue date at noon, a time nobody signed at, and the timbre carried none.
      signedAt: isoLocalTimestamp(organization.timezone),
    };

    // The timbre is sealed HERE, not in `seal`, and the reason is a security property rather than
    // convenience: the CAF's private key is in scope only inside this method, decrypted from the
    // range. It is also the right order — the taxpayer's signature covers `Documento`, and the
    // timbre lives inside it. The data sealed is the string the document is built around: nothing
    // is searched for in the document afterwards, or replaced in it.
    const dd = this.builder.timbreData(input);
    const frmt = this.signatures.sealSha1Latin1(dd, privateKeyPem);

    // The SII assigns nothing at build time: the folio is the document's identity, and it came
    // from the CAF.
    return {
      payload: this.builder.build(input, { dd, frmt }),
      contentType: 'application/xml',
      documentKey: siiDocumentKey(documentType, folio),
      signedAt: input.signedAt,
    };
  }

  /**
   * The DTE sealed on the first attempt, sent again as it was (audit 2026-12-13, F-10).
   *
   * Its timbre and signature are dated and its folio is spent: a buyer may already hold the printed
   * document, whose PDF417 is that timbre. Sealing it again would date a second timbre for the
   * same folio, and the SII would hold two documents under one number.
   */
  restoreSealed(stored: StoredSeal): SealedFiscalDocument {
    return {
      payload: stored.payload,
      contentType: 'application/xml',
      documentKey: stored.documentKey,
      signedAt: stored.signedAt,
    };
  }

  /**
   * The taxpayer's own signature, over `Documento` by id.
   *
   * The timbre was already sealed in `build` with the CAF's key — a different key, a different
   * algorithm, and a different verifier at the SII. This is the second of the two.
   *
   * Then the DTE is checked against the SII's own schema (`DTE_v10.xsd`), which requires the
   * signature and so can only judge the document once it is signed: one it refuses is a fault of its
   * data (`FiscalDocumentRefusedError`), named before it is stored and sent (F-48).
   */
  async seal(document: SealedFiscalDocument, certificate: LoadedCertificate): Promise<SealedFiscalDocument> {
    // The id `build` gave `Documento`, from the document's own key, rather than searched for in it.
    if (!document.documentKey) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.dte_document_id');
    }
    const documentId = siiDocumentId(document.documentKey);

    // By id, not the envelope: the SII recomputes the digest over `Documento` and a signature over
    // the whole DTE is a rejection naming a reference. In the SII's profile, which its schema fixes:
    // SHA-1, one transform, the key and the certificate (`signForSii`).
    const payload = this.signatures.signForSii(document.payload, certificate, { appendTo: 'DTE', elementId: documentId });
    await this.schema.assertValid(payload, 'DTE_v10.xsd');
    return { ...document, payload };
  }

  /**
   * `GiroEmis` and `Acteco`: what the company declared to the SII when it registered, in its fiscal
   * profile (`organizations.fiscal_profile`), checked by the market's own rule for those fields
   * (`markets/cl/identity.ts`). The giro was read from the company's industry — a product field
   * about which screens to show, written as an empty `GiroEmis` when unset — and the activity code
   * from a second copy on the e-invoicing settings that nothing kept equal to the first (L-8b3c).
   */
  private issuerOf(organization: Pick<OrganizationFiscalIdentity, 'taxpayerKind'> & Pick<OrganizationIssuerParticulars, 'fiscalProfile'>): SiiIssuer {
    const problems = validateFiscalFields('CL', organization.taxpayerKind ?? undefined, organization.fiscalProfile ?? {});
    const giro = organization.fiscalProfile?.['giro']?.trim();
    const activityCode = organization.fiscalProfile?.['codigoActividadEconomica']?.trim();
    if (!giro || problems.some((problem) => problem.key === 'giro')) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.giro');
    }
    if (!activityCode || problems.some((problem) => problem.key === 'codigoActividadEconomica')) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.acteco');
    }
    return { giro, activityCode };
  }

  /**
   * `DirOrigen` and `CmnaOrigen`, obligatory on a factura (Formato DTE v2.5, fields 44 and 45): the
   * company's own address and its comuna — the locality of a Chilean
   * address (`markets/cl/profile.ts`). The comuna was a second field of the e-invoicing settings,
   * beside an address read from the company, and the address was written empty when there was none.
   * `CiudadOrigen` is optional, and written when the settings state it.
   */
  private originOf(organization: Pick<OrganizationIssuerParticulars, 'address' | 'city'>, city: string | null): SiiOrigin {
    const address = organization.address?.trim() ?? '';
    const comuna = organization.city?.trim() ?? '';
    if (!address || [...address].length > ORIGIN_ADDRESS_MAX) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.origin_address', { maxLength: ORIGIN_ADDRESS_MAX });
    }
    if (!comuna || [...comuna].length > ORIGIN_COMUNA_MAX) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.origin_commune', { maxLength: ORIGIN_COMUNA_MAX });
    }
    const stated = city?.trim() || null;
    if (stated && [...stated].length > ORIGIN_CITY_MAX) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.origin_city', { maxLength: ORIGIN_CITY_MAX });
    }
    return { address, comuna, city: stated };
  }

  async transmit(
    document: SealedFiscalDocument,
    context: FiscalRegimeContext,
  ): Promise<FiscalTransmissionResult> {
    const result = await this.transport.send('CL', document.payload, {
      organizationId: context.organizationId, purpose: 'submit', contentType: 'application/xml',
      trackingKeys: ['TRACKID', 'trackid', 'TrackId'],
    });

    // The SII receives an envío and answers with a track id; whether the DTE inside it was
    // accepted is a separate query, so a received envío is not an accepted document.
    return result.status === 'ACCEPTED' ? { ...result, status: 'PENDING' } : result;
  }

  async checkStatus(
    trackingId: string,
    context: FiscalRegimeContext,
  ): Promise<FiscalTransmissionResult> {
    return this.transport.send('CL', `<getEstUp><TRACKID>${escapeXmlText(trackingId)}</TRACKID></getEstUp>`, {
      organizationId: context.organizationId, purpose: 'status', contentType: 'application/xml',
      trackingKeys: ['ESTADO', 'estado'],
    });
  }

  loadCertificate(context: FiscalRegimeContext): Promise<LoadedCertificate> {
    return this.certificateFor(context, this.regime, 'einvoicing.missing.cl.certificate');
  }
}
