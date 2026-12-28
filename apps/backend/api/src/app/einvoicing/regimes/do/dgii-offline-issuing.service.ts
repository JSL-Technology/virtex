import { Injectable } from '@nestjs/common';
import {
  ECF_CONSUMER_TYPE,
  ECF_OFFLINE_FORMAT,
  ECF_TAXPAYER_TYPE,
  EcfBuildError,
  EcfOfflineProfile,
  EcfTillSale,
  assembleSignedEcf,
  buildTillEcf,
  builderOf,
  ecfDigestInput,
  ecfOfTillSale,
  ecfSchemaName,
  ecfStampUrl,
  tagOf,
} from '@virtex/shared/ecf';
import { zonedDate } from '@virtex/shared/formats';
import { shareOf, sumInCurrency } from '@virtex/shared/money';
import { EntityManager } from 'typeorm';
import { BadRequestError, ConflictError } from '../../../i18n/localized.exception';
import { issuedDocumentFiscalAttributes, organizationIssuerParticulars } from '../../../organizations/contracts/fiscal-identity.contract';
import { fiscalDate, organizationTimeZone } from '../../../shared/fiscal-clock';
import type { SealedFiscalDocument } from '../fiscal-regime.types';
import type { OfflineIssuingDescription, OfflineIssuingPort, TillSignedDocument } from '../offline-issuing.port';
import { declaredIncomeType } from './dgii-catalogues';
import { DgiiConfigService } from './dgii-config.service';
import { ecfIssuerOf } from './dgii-issuer';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { schemaLayout } from './dgii-xsd';
import { EcfSignerService } from './ecf-signer.service';
import { EcfValidationError, EcfValidatorService } from './ecf-validator.service';
import { itbisRatesOn } from './itbis-rates';
import { contentDigest } from '../../../common/security/digests';

/** The types a till issues, whose layouts it needs. */
const TILL_TYPES = [ECF_CONSUMER_TYPE, ECF_TAXPAYER_TYPE] as const;

/** What the lease keeps of the company: the profile without what the server has anyway. */
type LeasedIssuer = Omit<EcfOfflineProfile, 'layouts'> & {
  /** What the company's till sales declare (`fiscal_attributes`), which `tipoIngresos` is read from. */
  fiscalAttributes: Record<string, string>;
};

/** One given before the lease kept the ITBIS (`do.ecf.1`): its tills knew the rates of the day by heart. */
type LeasedBefore = Omit<LeasedIssuer, 'itbis'> & Partial<Pick<LeasedIssuer, 'itbis'>>;

/**
 * The Dominican e-CF issued at a till without connectivity (R-05): Decreto 587-24, art. 40.1, and
 * the DGII's *Instructivo de Contingencia de FE* let an issuer generate, sign and deliver its e-CF
 * while it has no connection, and send them within 72 hours of recovering it. Nothing is asked of
 * the DGII at the time of the sale: the number comes from the company's range and the código de
 * seguridad from its signature.
 */
@Injectable()
export class DgiiOfflineIssuingService implements OfflineIssuingPort {
  constructor(
    private readonly config: DgiiConfigService,
    private readonly validator: EcfValidatorService,
    private readonly schema: DgiiSchemaValidatorService,
    private readonly signer: EcfSignerService,
  ) {}

  async describe({ organizationId, manager }: { organizationId: string; manager: EntityManager }): Promise<OfflineIssuingDescription> {
    const organization = await organizationIssuerParticulars(manager, organizationId);
    if (!organization) throw new BadRequestError('einvoicing.do.organization_not_found');
    const timeZone = organizationTimeZone(organization);
    const today = fiscalDate(timeZone);
    const endpoints = await this.config.endpointsFor(organizationId);
    const fiscalAttributes = await issuedDocumentFiscalAttributes(manager, organizationId, {});
    const tipoIngresos = declaredIncomeType(fiscalAttributes);
    if (!tipoIngresos) {
      throw new EcfValidationError([{ field: 'TipoIngresos', messageKey: 'einvoicing.do.document_has_no_income_type', params: { document: '—' } }]);
    }
    // Without `undefined`s: the profile is compared and rebuilt from after a trip through JSON.
    const emisor = JSON.parse(JSON.stringify(ecfIssuerOf(organization))) as EcfOfflineProfile['emisor'];
    const issuer: LeasedIssuer = {
      emisor,
      tipoIngresos,
      timeZone,
      stamp: { timbre: endpoints.timbre, timbreConsumo: endpoints.timbreConsumo },
      itbis: await itbisRatesOn(manager, today),
      fiscalAttributes,
    };
    const profile: EcfOfflineProfile = {
      emisor,
      tipoIngresos,
      timeZone,
      stamp: issuer.stamp,
      itbis: issuer.itbis,
      layouts: this.layouts(),
    };
    await this.rehearse(profile, today);
    return { format: ECF_OFFLINE_FORMAT, profile: { ...profile }, issuer: { ...issuer } };
  }

  /**
   * The e-CF is written again from the sale and compared whole, signature included, byte for byte:
   * its text, its layout and the signature's profile are all the same code's (`@virtex/shared/ecf`),
   * so the only thing taken from the till is the signature's value, which is then verified by the
   * same check as any received e-CF, against the certificate the key was delivered with.
   */
  async accept(
    manager: EntityManager,
    { payload, sale, issuer, certificateThumbprint }: TillSignedDocument,
  ): Promise<{ sealed: SealedFiscalDocument; fiscalAttributes: Record<string, string> }> {
    const { fiscalAttributes, ...leased } = issuer as unknown as LeasedBefore;
    const params = { document: sale.fiscalNumber };
    // The rates the till was given, not today's: a law that changed them while it was cut off must
    // not keep from the DGII a document the customer already has.
    const itbis = leased.itbis ?? (await itbisRatesOn(manager, zonedDate(leased.timeZone, sale.issuedAt)));
    const profile: EcfOfflineProfile = { ...leased, layouts: this.layouts(), itbis };
    const certificate = tagOf(payload, 'X509Certificate') ?? '';
    const value = tagOf(payload, 'SignatureValue') ?? '';
    if (sha256(Buffer.from(certificate, 'base64')).toString('hex') !== certificateThumbprint) {
      throw new BadRequestError('einvoicing.do.offline_document_certificate_differs', params);
    }
    let expected: string;
    try {
      const unsigned = buildTillEcf(profile, sale);
      expected = assembleSignedEcf(unsigned, { digest: sha256(ecfDigestInput(unsigned)).toString('base64'), value, certificate });
    } catch (error) {
      if (error instanceof EcfBuildError) throw new ConflictError('einvoicing.do.offline_document_differs', params);
      throw error;
    }
    if (expected !== payload) throw new ConflictError('einvoicing.do.offline_document_differs', params);
    if (!this.signer.verify(payload)) throw new BadRequestError('einvoicing.do.offline_document_signature_invalid', params);

    const securityCode = this.signer.securityCode(payload);
    return {
      sealed: {
        payload,
        contentType: 'application/xml',
        documentKey: securityCode,
        // The environment the till issued in, which is the one its QR names.
        verificationUrl: ecfStampUrl(payload, securityCode, leased.stamp),
        signedAt: tagOf(payload, 'FechaHoraFirma'),
      },
      fiscalAttributes,
    };
  }

  private layouts(): EcfOfflineProfile['layouts'] {
    return Object.fromEntries(TILL_TYPES.map((type) => [ecfSchemaName(type), [...schemaLayout(ecfSchemaName(type))]]));
  }

  /**
   * One document of each type, built from this profile as the till will build them and put to the
   * DGII's rules and XSD. A company with no address, or a province the DGII does not know, learns
   * it here and not from a queue of rejected comprobantes its customers already hold.
   */
  private async rehearse(profile: EcfOfflineProfile, today: string): Promise<void> {
    const taxRate = profile.itbis.general;
    for (const type of TILL_TYPES) {
      const tax = shareOf(100, taxRate, 'DOP');
      const sale: EcfTillSale = {
        internalNumber: 'ENSAYO',
        fiscalNumber: `E${type}0000000001`,
        numberExpiresOn: `${Number(today.slice(0, 4)) + 1}-12-31`,
        issuedAt: new Date(),
        // The company as its own buyer: an identifier known to be good.
        buyerTaxId: type === ECF_TAXPAYER_TYPE ? profile.emisor.rnc : null,
        buyerName: type === ECF_TAXPAYER_TYPE ? profile.emisor.razonSocial : null,
        lines: [{ name: 'Ensayo', quantity: 1, price: 100, taxRate, tax, isService: false }],
        settlement: [{ method: 'cash', amount: sumInCurrency([100, tax], 'DOP') }],
      };
      const ctx = ecfOfTillSale(profile, sale);
      this.validator.assertValid(ctx, builderOf(profile).declaredAmounts(ctx));
      let xml: string;
      try {
        xml = buildTillEcf(profile, sale);
      } catch (error) {
        if (error instanceof EcfBuildError) {
          throw new EcfValidationError([{ field: error.field, messageKey: error.messageKey, params: error.params }]);
        }
        throw error;
      }
      await this.schema.assertValidUnsigned(xml, ecfSchemaName(type), 'ECF');
    }
  }
}

function sha256(data: Uint8Array): Buffer {
  return Buffer.from(contentDigest(data), 'hex');
}
