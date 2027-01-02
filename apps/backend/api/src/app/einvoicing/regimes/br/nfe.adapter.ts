import { escapeXmlText } from '../xml-text';
import { certificateRegimeFor } from '../../contracts/certificate-policy';
import { Injectable } from '@nestjs/common';
import { CertificateVaultService, LoadedCertificate } from '../../services/certificate-vault.service';
import { XmlSignatureService } from '../xml-signature.service';
import { RegimeTransportService } from '../regime-transport.service';
import { FiscalRangeService } from '../../services/fiscal-range.service';
import {
  FiscalRegimeAdapter,
  FiscalRegimeContext,
  FiscalTransmissionResult,
  RegimeNotConfigured,
  SealedFiscalDocument,
} from '../fiscal-regime.types';
import { RegimeAdapterBase } from '../regime-adapter.base';
import { documentBuyerOf } from '../document-buyer';
import { NfeBuilder, NfeIssuer, NfeTaxRegime } from './nfe.builder';
import type {
  OrganizationFiscalIdentity,
  OrganizationIssuerParticulars,
} from '../../../organizations/contracts/fiscal-identity.contract';
import { validateFiscalFields } from '../../../markets';
import { modifiedDocumentOf } from '../modified-document';

/**
 * Brazil — NF-e 4.00, SEFAZ.
 *
 * ## The signature references `infNFe`, not the envelope
 *
 * The `Id` attribute of `infNFe` is `NFe` followed by the 44-digit chave de acesso, and the
 * signature's reference URI is `#` plus exactly that. A signature over the whole `NFe` element
 * validates as XML and is rejected by the SEFAZ with rejection 297 (*assinatura difere do
 * calculado*) — which says nothing about what is actually wrong. It is the single most common way
 * a Brazilian integration fails, so the reference is derived from the document rather than
 * assumed.
 *
 * ## The SEFAZ is a state authority, not a federal one
 *
 * Each state runs its own web service, and several delegate to another state's. So there is no
 * national endpoint to hardcode even if hardcoding were acceptable: the endpoint is configuration,
 * and a tenant whose state is not configured gets `NOT_CONFIGURED` rather than a document sent to
 * the wrong state and refused.
 *
 * *Verificar con contabilidad/legal*: `NCM`, `CFOP` and the ICMS situation code (`CST`) classify
 * what is sold and how the operation is taxed. They come from the product and the operation, and
 * the builder writes what the tenant configured rather than guessing.
 */
@Injectable()
export class NfeRegimeAdapter extends RegimeAdapterBase implements FiscalRegimeAdapter {
  readonly countryCode = 'BR';
  readonly regime = 'NF-e 4.00';

  private readonly builder = new NfeBuilder();

  constructor(
    vault: CertificateVaultService,
    private readonly signatures: XmlSignatureService,
    private readonly transport: RegimeTransportService,
    private readonly ranges: FiscalRangeService,
  ) {
    super({ regime: certificateRegimeFor('BR') }, vault);
  }

  async build(context: FiscalRegimeContext): Promise<SealedFiscalDocument> {
    const organization = await this.organizationOf(context);
    const settings = await this.settingsOf(context.manager, context.organizationId, 'BR');

    if (!settings?.stateCode || !settings.municipalityCode) {
      throw new RegimeNotConfigured(
        this.regime,
        'einvoicing.missing.br.ibge_codes',
      );
    }
    if (!settings.numericCode) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.numeric_code');
    }

    const range = await this.seriesOf(context);
    const issuer = this.issuerOf(organization);

    const { xml, accessKey } = this.builder.build({
      invoice: context.invoice,
      organization,
      buyer: documentBuyerOf(context.invoice),
      // A devolução or a complementar refers to the NF-e it corrects, by the chave de acesso that
      // NF-e was built with and authorised under.
      modifies: await modifiedDocumentOf(context.manager, context.invoice, 'BR'),
      stateCode: settings.stateCode,
      municipalityCode: settings.municipalityCode,
      // `1` produção, `2` homologação — and it is part of the chave de acesso, so building for the
      // wrong one produces a different 44-digit key.
      environment: this.environmentCode(settings, { production: '1', certification: '2' }) as
        | '1'
        | '2',
      series: range,
      numericCode: settings.numericCode,
      issuer,
    });

    return { payload: xml, contentType: 'application/xml', documentKey: accessKey };
  }

  /**
   * `IE` and `CRT`: what the company declared to its state and to the Receita, in its fiscal profile
   * (`organizations.fiscal_profile`), checked by the market's own rule for those fields
   * (`markets/br/identity.ts`). The builder wrote an empty IE when there was none and read the CRT
   * from a key the market never asks, defaulting it to `3` (L-8b3d). The IE goes in digits, or as
   * `ISENTO` (`TIe`).
   */
  private issuerOf(organization: Pick<OrganizationFiscalIdentity, 'taxpayerKind'> & Pick<OrganizationIssuerParticulars, 'fiscalProfile'>): NfeIssuer {
    const profile = organization.fiscalProfile ?? {};
    const problems = validateFiscalFields('BR', organization.taxpayerKind ?? undefined, profile);
    const taxRegime = profile['regimeTributario']?.trim();
    const stateRegistration = profile['inscricaoEstadual']?.trim();
    if (!taxRegime || problems.some((problem) => problem.key === 'regimeTributario')) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.br.tax_regime');
    }
    if (!stateRegistration || problems.some((problem) => problem.key === 'inscricaoEstadual')) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.br.state_registration');
    }
    return {
      taxRegime: taxRegime as NfeTaxRegime,
      stateRegistration: stateRegistration === 'ISENTO' ? 'ISENTO' : stateRegistration.replace(/\D/g, ''),
    };
  }

  /** The série the document's number was drawn from. */
  private async seriesOf(context: FiscalRegimeContext): Promise<string> {
    const range = await this.ranges.rangeContaining(context.manager, {
      organizationId: context.organizationId,
      countryCode: 'BR',
      documentType: this.builder.documentType(context.invoice),
      number: this.assignedNumber(context, this.regime),
      series: context.invoice.fiscalSeries ?? undefined,
    });
    return range.series;
  }

  /**
   * XMLDSig referencing `infNFe` by its `Id`, appended to the `NFe` element, in the profile the
   * NF-e's own signature schema fixes: RSA-SHA1, enveloped-signature and C14N, the certificate alone
   * in `KeyInfo` (`XmlSignatureService.signSha1EnvelopedById`, F-53a). It was signed with SHA-256,
   * which the schema refuses before the signature is checked.
   *
   * The reference is read out of the document rather than recomputed, so the signed element and
   * the reference cannot disagree.
   */
  seal(document: SealedFiscalDocument, certificate: LoadedCertificate): SealedFiscalDocument {
    const infId = /<infNFe[^>]*\sId="([^"]+)"/.exec(document.payload)?.[1];
    if (!infId) {
      throw new RegimeNotConfigured(this.regime, 'einvoicing.missing.br.infnfe_id');
    }

    return {
      ...document,
      payload: this.signatures.signSha1EnvelopedById(document.payload, certificate, { appendTo: 'NFe', elementId: infId }),
    };
  }

  async transmit(
    document: SealedFiscalDocument,
    context: FiscalRegimeContext,
  ): Promise<FiscalTransmissionResult> {
    const result = await this.transport.send('BR', document.payload, {
      organizationId: context.organizationId, purpose: 'submit', contentType: 'application/soap+xml',
      // `nProt` is the protocol number, which is the authorisation; `nRec` is the receipt of an
      // asynchronous batch, which still has to be looked up.
      trackingKeys: ['nProt', 'nRec'],
    });

    return {
      ...result,
      authorization: result.trackingId ?? null,
      trackingId: result.trackingId ?? document.documentKey,
    };
  }

  async checkStatus(
    trackingId: string,
    context: FiscalRegimeContext,
  ): Promise<FiscalTransmissionResult> {
    return this.transport.send('BR', `<consSitNFe><chNFe>${escapeXmlText(trackingId)}</chNFe></consSitNFe>`, {
      organizationId: context.organizationId, purpose: 'status', contentType: 'application/soap+xml',
      trackingKeys: ['nProt'],
    });
  }

  loadCertificate(context: FiscalRegimeContext): Promise<LoadedCertificate> {
    return this.certificateFor(context, this.regime, 'einvoicing.missing.br.certificate');
  }
}
