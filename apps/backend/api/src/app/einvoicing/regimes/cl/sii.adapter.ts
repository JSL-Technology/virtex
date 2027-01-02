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
} from '../fiscal-regime.types';
import { RegimeAdapterBase } from '../regime-adapter.base';
import { documentBuyerOf } from '../document-buyer';
import { SiiBuilder, SiiIssuer, SiiOrigin } from './sii.builder';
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
 * 1. The **timbre** (`TED`) is sealed with the RSA key inside the CAF — the folio authorisation
 *    the SII issued. That is what makes the folio verifiable offline from a printed document.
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
 * The SII rejects a decimal point in an amount. `SiiBuilder` writes them as integers already; what
 * matters here is that the same rounding reaches the timbre, since `MNT` is inside the sealed `DD`
 * and a mismatch between the sealed total and the document's total invalidates the timbre.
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
  ) {
    super({ regime: certificateRegimeFor('CL') }, vault);
  }

  async build(context: FiscalRegimeContext): Promise<SealedFiscalDocument> {
    const organization = await this.organizationOf(context);
    const settings = await this.settingsOf(context.manager, context.organizationId, 'CL');
    const issuer = this.issuerOf(organization);
    const origin = this.originOf(organization, settings?.originCity ?? null);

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

    const cafXml = await this.ranges.secretOfRange(range);
    const { xml } = this.builder.build({
      invoice: context.invoice,
      organization,
      buyer: documentBuyerOf(context.invoice),
      // On a nota de crédito/débito: the DTE it refers to, with the SII's CodRef for why.
      modifies: await modifiedDocumentOf(context.manager, context.invoice, 'CL'),
      caf: {
        folio,
        rangeFrom: Number(range.startsAt),
        rangeTo: Number(range.endsAt),
        authorizedOn: authorizationDateOf(cafXml),
        privateKeyPem: privateKeyOf(cafXml, this.regime),
        rawCafXml: cafXml,
      },
      issuer,
      origin,
    });

    // The timbre is sealed HERE, not in `seal`, and the reason is a security property rather than
    // convenience: the CAF's private key is in scope only inside this method, decrypted from the
    // range. Carrying it out to `seal` would mean a private key riding on an object that is passed
    // around, logged and serialised. It is also the right order — the taxpayer's signature covers
    // `Documento`, and the timbre lives inside it, so sealing the timbre afterwards would
    // invalidate the digest that signature just computed.
    const sealed = this.sealTimbre(xml, privateKeyOf(cafXml, this.regime));

    // The SII assigns nothing at build time: the folio is the document's identity, and it came
    // from the CAF.
    return {
      payload: sealed,
      contentType: 'application/xml',
      documentKey: `${documentType}-${folio}`,
    };
  }

  /**
   * The taxpayer's own signature, over `Documento` by id.
   *
   * The timbre was already sealed in `build` with the CAF's key — a different key, a different
   * algorithm, and a different verifier at the SII. This is the second of the two.
   */
  seal(document: SealedFiscalDocument, certificate: LoadedCertificate): SealedFiscalDocument {
    const documentId = /<Documento\s+ID="([^"]+)"/.exec(document.payload)?.[1];
    if (!documentId) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.dte_document_id');
    }

    return {
      ...document,
      payload: this.signatures.sign(document.payload, certificate, {
        appendTo: 'DTE',
        // By id, not the envelope: the SII recomputes the digest over `Documento` and a signature
        // over the whole DTE is a rejection naming a reference.
        referenceUri: `#${documentId}`,
      }),
    };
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

  /**
   * The `FRMT` — the timbre's own seal, over the `DD`, with the CAF's key.
   *
   * SHA1withRSA, which is what the SII specifies. It is not a choice: the verifier the SII runs
   * uses SHA-1 for the timbre regardless of what the rest of the document is signed with, and a
   * SHA-256 seal here is rejected as an invalid timbre.
   *
   * The key is passed in rather than read back out of the document, and that is deliberate: the
   * CAF's private key must never appear in the transmitted XML. What the document carries is the
   * CAF's public half — the `<DA>` the SII authorised and its `<FRMA>` — and anything more would
   * publish the taxpayer's folio-signing key to every recipient of every invoice.
   */
  private sealTimbre(payload: string, cafPrivateKeyPem: string): string {
    const ddMatch = /<DD>[\s\S]*?<\/DD>/.exec(payload);
    if (!ddMatch) throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.cl.stamp_dd_block');

    const signature = this.signatures.sealSha1(ddMatch[0], cafPrivateKeyPem);
    return payload.replace(
      /<FRMT algoritmo="SHA1withRSA"\s*\/?>(<\/FRMT>)?/,
      `<FRMT algoritmo="SHA1withRSA">${signature}</FRMT>`,
    );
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

/**
 * The RSA private key the SII put inside the CAF, as PEM.
 *
 * The CAF carries it as `<RSASK>` in PEM already, so this extracts rather than converts. Written
 * as a function rather than a method because it is a property of the CAF file format, not of the
 * adapter, and the timbre sealing needs it from a fragment rather than the whole file.
 */
function privateKeyOf(cafXml: string, regime: string): string {
  const key = /<RSASK>([\s\S]*?)<\/RSASK>/.exec(cafXml)?.[1]?.trim();
  if (!key) throw new RegimeNotConfigured(regime, 'einvoicing.missing.cl.caf_private_key');
  return key;
}

/** `<FA>` — the date the SII authorised the folio range, `YYYY-MM-DD`. */
function authorizationDateOf(cafXml: string): string {
  return /<FA>([^<]+)<\/FA>/.exec(cafXml)?.[1]?.trim() ?? '';
}
