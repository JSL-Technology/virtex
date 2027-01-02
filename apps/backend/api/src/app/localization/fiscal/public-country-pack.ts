import type { CountryPackFiscalField, FiscalReturnGenerator, TenantCountryPackResponse } from '@virtex/shared/types';
import { type FiscalFieldSpec, marketFor, partyTaxRegimesFor } from '../../markets';

/**
 * A field an authority asks about, as the browser reads it: what to label it, whether it is
 * required, and the only answers the server will accept. The form draws itself from this, so a
 * market that asks for something new asks for it on the screen too, with no screen changed.
 */
function publicFiscalField(field: FiscalFieldSpec): CountryPackFiscalField {
  return {
    key: field.key,
    label: field.label,
    labelKey: field.labelKey ?? null,
    help: field.help ?? null,
    helpKey: field.helpKey ?? null,
    required: field.required,
    type: field.type,
    multiple: field.multiple ?? false,
    options: (field.options ?? []).map((option) => ({
      code: option.code,
      label: option.label,
      labelKey: option.labelKey ?? null,
      appliesTo: option.appliesTo ? [...option.appliesTo] : null,
      exclusive: option.exclusive === true,
      onlyWith: option.onlyWith ? { key: option.onlyWith.key, codes: [...option.onlyWith.codes] } : null,
    })),
    hideCodes: field.hideCodes ?? false,
    pattern: field.pattern ?? null,
    example: field.example ?? null,
    appliesTo: field.appliesTo ? [...field.appliesTo] : null,
    requiredOf: field.requiredOf ?? null,
    dependsOn: field.dependsOn
      ? { key: field.dependsOn.key, requiredFor: [...field.dependsOn.requiredFor], refusedFor: [...field.dependsOn.refusedFor] }
      : null,
  };
}

/**
 * What the browser reads about the tenant's market (`GET /localization/country-pack`): the
 * capabilities and presentation its screens branch on, never the seeds provisioning writes — the
 * browser reads the rows, not the recipe.
 */
export function publicCountryPack(countryCode: string | null | undefined): TenantCountryPackResponse {
  const market = marketFor(countryCode);
  const profile = market.profile;
  return {
    countryCode: market.code,
    fiscalAuthority: profile?.fiscalAuthority ?? null,
    documents: {
      fiscalNumbering: market.documents.fiscalNumbering,
      supplierFiscalNumber: market.purchases.supplierFiscalNumber,
      supplierDocumentNumberKey: market.purchases.receivedDocument.labelKey,
      supplierDocumentExample: market.purchases.receivedDocument.example ?? null,
      supplierElectronicDocument: !!market.purchases.receivedDocument.read,
      purchaseClassification: market.purchases.purchaseClassification,
    },
    purchases: {
      fiscalAttributes: market.purchases.fiscalAttributes.map(publicFiscalField),
      selfIssuedDocuments: (market.purchases.selfIssuedDocuments ?? []).map(({ code, labelKey, counterparty, carriesConsumptionTax }) => ({
        code,
        labelKey,
        counterparty,
        carriesConsumptionTax,
      })),
    },
    customers: { fiscalAttributes: market.identity.buyerFiscalFields.map(publicFiscalField) },
    products: { fiscalAttributes: (market.taxes.excise?.productFields ?? []).map(publicFiscalField) },
    withholding: {
      applies: market.taxes.withholding.applies,
      partyTaxRegimes: partyTaxRegimesFor(market.code).map(({ code, label, labelKey }) => ({ code, label, labelKey })),
    },
    taxes: { model: market.taxes.model, nameKey: market.taxes.nameKey, principalName: market.taxes.principalTaxName },
    paymentMethods: { catalogue: market.payments.catalogue, authority: market.payments.authority },
    payroll: { statutoryParameters: market.payroll.statutoryParameters },
    einvoicing: {
      regime: market.einvoicing.regime,
      required: market.einvoicing.required,
      channel: market.einvoicing.channel,
      settingsFields: [...market.einvoicing.settingsFields],
      rangeSecret: market.einvoicing.rangeSecret,
    },
    fiscalReturns: {
      generator: market.returns.generator as FiscalReturnGenerator | null,
      dueDay: market.returns.dueDay,
      prepareWith: [...market.returns.prepareWith],
    },
    examples: profile ? { ...profile.examples } : { city: '', postalCode: null, phone: '' },
    divisionLabel: profile?.address.divisionLabel ?? null,
    divisions: (profile?.address.divisions ?? []).map(({ code, name }) => ({ code, name })),
    // The line's name only, as the shared contract declares it: the market's catalogue of
    // localities is the server's to judge addresses by, not a field of the pack.
    locality: profile?.address.locality ? { label: profile.address.locality.label, labelKey: profile.address.locality.labelKey } : null,
  };
}
