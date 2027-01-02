import { Provider, WritableSignal, computed, signal } from '@angular/core';
import type { CountryPackFiscalField, TenantCountryPackResponse } from '@virtex/shared/types';
import { CountryPackService } from './country-pack.service';

/** The Dominican pack: what the forms were written for, and what their tests assume. */
export const DOMINICAN_TEST_PACK: TenantCountryPackResponse = {
  countryCode: 'DO',
  fiscalAuthority: 'DGII',
  documents: {
    fiscalNumbering: true,
    supplierFiscalNumber: true,
    supplierDocumentNumberKey: 'localization.country_pack.supplier_document.ncf',
    supplierDocumentExample: 'B0100000001',
    supplierElectronicDocument: true,
    purchaseClassification: true,
  },
  products: { fiscalAttributes: [] },
  // The DGII asks nothing of a buyer beyond its name, document and address.
  customers: { fiscalAttributes: [] },
  purchases: {
    fiscalAttributes: [
      {
        key: 'purchaseCategory',
        // The market's own wording travels in `labelKey`; this fallback is only read when a
        // market declares no key, and the catalogue is where interface text belongs.
        label: 'Kind of goods and services bought',
        labelKey: 'localization.country_pack.purchase_attribute.purchase_category',
        help: null,
        helpKey: 'localization.country_pack.purchase_attribute.purchase_category_help',
        required: true,
        type: 'select',
        multiple: false,
        options: [
          { code: '06', label: 'Other admitted deductions', labelKey: 'accounts_payable.purchase_category.other_admitted_deductions', appliesTo: null, exclusive: false, onlyWith: null },
          { code: '09', label: 'Purchases and expenses forming part of the cost of sales', labelKey: 'accounts_payable.purchase_category.cost_of_sales', appliesTo: null, exclusive: false, onlyWith: null },
        ],
        hideCodes: false,
        pattern: null,
        example: null,
        appliesTo: null,
        requiredOf: null,
        dependsOn: null,
      },
    ],
    selfIssuedDocuments: [
      { code: 'E41', labelKey: 'fiscal.do.E41', counterparty: 'UNREGISTERED', carriesConsumptionTax: true },
      { code: 'E43', labelKey: 'fiscal.do.E43', counterparty: 'NONE', carriesConsumptionTax: false },
      { code: 'E47', labelKey: 'fiscal.do.E47', counterparty: 'FOREIGN', carriesConsumptionTax: false },
    ],
  },
  withholding: { applies: true, partyTaxRegimes: [{ code: 'RST', label: 'Simplified regime', labelKey: 'localization.do.party_tax_regime.rst' }] },
  einvoicing: {
    regime: 'DGII e-CF',
    required: true,
    // The DGII publishes its own endpoints and authenticates with the taxpayer's certificate.
    channel: 'CERTIFICATE',
    settingsFields: [],
    rangeSecret: null,
  },
  taxes: { model: 'NATIONAL_RATES', nameKey: 'invoices.new.tax_column_header', principalName: 'Impuesto' },
  paymentMethods: { catalogue: 'AUTHORITY_FIXED', authority: 'DGII' },
  payroll: { statutoryParameters: 'PLATFORM' },
  fiscalReturns: { generator: 'DGII', dueDay: 15, prepareWith: [] },
  examples: { city: 'Santo Domingo', postalCode: '10101', phone: '809 555 0100' },
  divisionLabel: 'Provincia',
  divisions: [],
  locality: null,
};

/** Another market's pack, for a test about a market that is not the Dominican Republic. */
/** What AFIP has every comprobante state about its buyer (RG 5616), as the Argentine pack publishes it, abridged. */
export const AR_RECEIVER_VAT_CONDITION: CountryPackFiscalField = {
  key: 'condicionIva',
  // The wording travels in `labelKey`, as for the Dominican field above; the codes' labels are AFIP's own.
  label: 'VAT condition',
  labelKey: 'fiscal.labels.vat_condition',
  help: null,
  helpKey: 'fiscal.help.ar_receiver_vat_condition',
  required: true,
  type: 'select',
  multiple: false,
  options: [
    { code: '1', label: 'IVA Responsable Inscripto', labelKey: null, appliesTo: null, exclusive: false, onlyWith: null },
    { code: '5', label: 'Consumidor Final', labelKey: null, appliesTo: null, exclusive: false, onlyWith: null },
    { code: '6', label: 'Responsable Monotributo', labelKey: null, appliesTo: null, exclusive: false, onlyWith: null },
  ],
  hideCodes: false,
  pattern: null,
  example: null,
  appliesTo: null,
  requiredOf: null,
  dependsOn: null,
};

/**
 * What the SII has a factura state about its receptor (GiroRecep), as the Chilean pack publishes
 * it: required of a buyer that states a RUT, and of no one else (L-8b3c).
 */
export const CL_BUYER_LINE_OF_BUSINESS: CountryPackFiscalField = {
  key: 'giro',
  label: 'Giro comercial',
  labelKey: 'fiscal.labels.line_of_business',
  help: null,
  helpKey: 'fiscal.help.cl_buyer_line_of_business',
  required: true,
  type: 'text',
  multiple: false,
  options: [],
  hideCodes: false,
  pattern: '^.{3,40}$',
  example: 'Comercio mayorista',
  appliesTo: null,
  requiredOf: 'identified',
  dependsOn: null,
};

/**
 * What the NF-e states of its destinatário, as the Brazilian pack publishes it, abridged (L-8b3d):
 * its standing before the ICMS, and its Inscrição Estadual as that standing requires.
 */
export const BR_RECIPIENT_IE_INDICATOR: CountryPackFiscalField = {
  key: 'indicadorIE',
  // The wording travels in `labelKey`, as for the fields above; the codes' labels are the SEFAZ's own.
  label: 'Indicador da IE',
  labelKey: 'fiscal.labels.br_recipient_ie_indicator',
  help: null,
  helpKey: 'fiscal.help.br_recipient_ie_indicator',
  required: true,
  type: 'select',
  multiple: false,
  options: [
    { code: '1', label: 'Contribuinte ICMS', labelKey: null, appliesTo: null, exclusive: false, onlyWith: null },
    { code: '2', label: 'Contribuinte isento', labelKey: null, appliesTo: null, exclusive: false, onlyWith: null },
    { code: '9', label: 'Não Contribuinte', labelKey: null, appliesTo: null, exclusive: false, onlyWith: null },
  ],
  hideCodes: false,
  pattern: null,
  example: null,
  appliesTo: null,
  requiredOf: 'identified',
  dependsOn: null,
};

export const BR_RECIPIENT_STATE_REGISTRATION: CountryPackFiscalField = {
  key: 'inscricaoEstadual',
  label: 'Inscrição Estadual',
  labelKey: 'fiscal.labels.br_state_registration',
  help: null,
  helpKey: 'fiscal.help.br_recipient_state_registration',
  required: false,
  type: 'text',
  multiple: false,
  options: [],
  hideCodes: false,
  pattern: '^(?:[.\\-/]*[0-9]){2,14}[.\\-/]*$',
  example: '110.042.490.114',
  appliesTo: null,
  requiredOf: null,
  dependsOn: { key: 'indicadorIE', requiredFor: ['1'], refusedFor: ['2'] },
};

export function testCountryPack(overrides: Partial<TenantCountryPackResponse>): TenantCountryPackResponse {
  return { ...DOMINICAN_TEST_PACK, ...overrides };
}

/**
 * A `CountryPackService` for page tests: the company's market, by default the Dominican Republic.
 *
 * Document forms read the pack to decide which fields the market has. A page test that is not about
 * the market should neither see that request nor have the fields hidden while it "loads"; one that
 * is passes the pack it wants.
 */
export function provideTestCountryPack(pack: TenantCountryPackResponse | null = DOMINICAN_TEST_PACK): Provider {
  return providePackState(signal<TenantCountryPackResponse | null>(pack));
}

/**
 * The same, over a pack the test can change: for a page whose behaviour is the market's, exercised
 * market by market without rebuilding the testing module.
 */
export function provideMutableTestCountryPack(): {
  provider: Provider;
  set: (pack: TenantCountryPackResponse | null) => void;
} {
  const state = signal<TenantCountryPackResponse | null>(DOMINICAN_TEST_PACK);
  return { provider: providePackState(state), set: (pack) => state.set(pack) };
}

function providePackState(state: WritableSignal<TenantCountryPackResponse | null>): Provider {
  const stub: Pick<
    CountryPackService,
    | 'pack'
    | 'withholding'
    | 'partyTaxRegimes'
    | 'fiscalNumbering'
    | 'purchaseFiscalFields'
    | 'selfIssuedPurchaseDocuments'
    | 'productFiscalFields'
    | 'buyerFiscalFields'
    | 'einvoicingRegime'
  > = {
    pack: state.asReadonly(),
    withholding: computed(() => state()?.withholding.applies ?? false),
    partyTaxRegimes: computed(() => state()?.withholding.partyTaxRegimes ?? []),
    fiscalNumbering: computed(() => state()?.documents.fiscalNumbering ?? false),
    purchaseFiscalFields: computed(() => state()?.purchases.fiscalAttributes ?? []),
    selfIssuedPurchaseDocuments: computed(() => state()?.purchases.selfIssuedDocuments ?? []),
    productFiscalFields: computed(() => state()?.products?.fiscalAttributes ?? []),
    buyerFiscalFields: computed(() => state()?.customers?.fiscalAttributes ?? []),
    einvoicingRegime: computed(() => state()?.einvoicing ?? null),
  };
  return { provide: CountryPackService, useValue: stub };
}
