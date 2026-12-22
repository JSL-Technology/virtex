import { Injectable } from '@nestjs/common';
import {
  ECF_CONSUMER_TYPE,
  ECF_OFFLINE_FORMAT,
  ECF_TAXPAYER_TYPE,
  EcfBuildError,
  EcfOfflineProfile,
  EcfTillSale,
  buildTillEcf,
  builderOf,
  ecfOfTillSale,
  ecfSchemaName,
} from '@virtex/shared/ecf';
import { roundAmount } from '@virtex/shared/money';
import { EntityManager } from 'typeorm';
import { BadRequestError } from '../../../i18n/localized.exception';
import { statutoryTaxRatesOn } from '../../../localization/contracts/statutory-tax-rates.contract';
import { issuedDocumentFiscalAttributes, organizationIssuerParticulars } from '../../../organizations/contracts/fiscal-identity.contract';
import { fiscalDate, organizationTimeZone } from '../../../shared/fiscal-clock';
import type { OfflineIssuingDescription, OfflineIssuingPort } from '../offline-issuing.port';
import { declaredIncomeType } from './dgii-catalogues';
import { DgiiConfigService } from './dgii-config.service';
import { ecfIssuerOf } from './dgii-issuer';
import { DgiiSchemaValidatorService } from './dgii-schema-validator.service';
import { schemaLayout } from './dgii-xsd';
import { EcfValidationError, EcfValidatorService } from './ecf-validator.service';

/** The types a till issues, whose layouts it needs. */
const TILL_TYPES = [ECF_CONSUMER_TYPE, ECF_TAXPAYER_TYPE] as const;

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
  ) {}

  async describe({ organizationId, manager }: { organizationId: string; manager: EntityManager }): Promise<OfflineIssuingDescription> {
    const organization = await organizationIssuerParticulars(manager, organizationId);
    if (!organization) throw new BadRequestError('einvoicing.do.organization_not_found');
    const timeZone = organizationTimeZone(organization);
    const today = fiscalDate(timeZone);
    const endpoints = await this.config.endpointsFor(organizationId);
    const tipoIngresos = declaredIncomeType(await issuedDocumentFiscalAttributes(manager, organizationId, {}));
    if (!tipoIngresos) {
      throw new EcfValidationError([{ field: 'TipoIngresos', messageKey: 'einvoicing.do.document_has_no_income_type', params: { document: '—' } }]);
    }
    // Without `undefined`s: the profile is compared and rebuilt from after a trip through JSON.
    const emisor = JSON.parse(JSON.stringify(ecfIssuerOf(organization))) as EcfOfflineProfile['emisor'];
    const issuer = {
      emisor,
      tipoIngresos,
      timeZone,
      stamp: { timbre: endpoints.timbre, timbreConsumo: endpoints.timbreConsumo },
    };
    const profile: EcfOfflineProfile = {
      ...issuer,
      itbisRates: (await statutoryTaxRatesOn(manager, 'DO', today)) ?? [],
      layouts: Object.fromEntries(TILL_TYPES.map((type) => [ecfSchemaName(type), [...schemaLayout(ecfSchemaName(type))]])),
    };
    await this.rehearse(profile, today);
    return { format: ECF_OFFLINE_FORMAT, profile: { ...profile }, issuer };
  }

  /**
   * One document of each type, built from this profile as the till will build them and put to the
   * DGII's rules and XSD. A company with no address, or a province the DGII does not know, learns
   * it here and not from a queue of rejected comprobantes its customers already hold.
   */
  private async rehearse(profile: EcfOfflineProfile, today: string): Promise<void> {
    const taxRate = Math.max(0, ...profile.itbisRates);
    for (const type of TILL_TYPES) {
      const tax = roundAmount(100 * taxRate);
      const sale: EcfTillSale = {
        internalNumber: 'ENSAYO',
        fiscalNumber: `E${type}0000000001`,
        numberExpiresOn: `${Number(today.slice(0, 4)) + 1}-12-31`,
        issuedAt: new Date(),
        // The company as its own buyer: an identifier known to be good.
        buyerTaxId: type === ECF_TAXPAYER_TYPE ? profile.emisor.rnc : null,
        buyerName: type === ECF_TAXPAYER_TYPE ? profile.emisor.razonSocial : null,
        lines: [{ name: 'Ensayo', quantity: 1, price: 100, taxRate, tax, isService: false }],
        settlement: [{ method: 'cash', amount: roundAmount(100 + tax) }],
      };
      const ctx = ecfOfTillSale(profile, sale);
      this.validator.assertValid(ctx, builderOf(profile).declaredAmounts(ctx), profile.itbisRates);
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
