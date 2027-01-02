// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { ChecksumAlgorithm, FiscalFieldOption, MarketIdentity, MarketIdentityDocument, TaxpayerKindValue } from '../contracts';
import { DGII_TERRITORIAL_CODES, isValidDominicanTaxId } from '@virtex/shared/ecf';
import { numericOnly } from '../kit/check-digits';
import { TAX_REGIME_FIELD } from './taxes/simplified-regime';

/**
 * The places a Dominican company may declare as its municipality: every municipality and distrito
 * municipal of the DGII's catalogue, each within its province (the two-digit division of the
 * address, `profile.address.divisions`), and each once.
 *
 * The catalogue lists the seat of a municipality as its first distrito municipal (`PPMM01`), the
 * same place under a second code, sometimes under a longer name (`150501` «Pepillo Salcedo
 * (Manzanillo)» beside `150500` «Pepillo Salcedo»). A seat is left out when its municipality is
 * listed, or when a lower code of the province already names it: Neiba is `030001`, with no
 * `030100`, and `030101` repeats it. The municipality is what the product declares for its seat, as
 * it did when it guessed from the city. A name alone identifies nothing: `170102` Matanzas is a
 * distrito municipal of Baní, and `170300` the municipality of Matanzas. So a distrito municipal is
 * labelled with its municipality, and only a seat is ever left out.
 */
const MUNICIPALITIES: readonly FiscalFieldOption[] = (() => {
  const places = DGII_TERRITORIAL_CODES.filter(([code]) => !code.endsWith('0000'));
  const names = new Map(places);
  const municipalityOf = (code: string): string | undefined => names.get(`${code.slice(0, 4)}00`);
  const repeatsAnother = (code: string, name: string): boolean =>
    code.endsWith('01') &&
    (municipalityOf(code) !== undefined ||
      places.some(([other, otherName]) => other < code && other.startsWith(code.slice(0, 2)) && otherName === name));
  return places
    .filter(([code, name]) => !repeatsAnother(code, name))
    .map(([code, name]) => {
      const municipality = code.endsWith('00') ? undefined : municipalityOf(code);
      return { code, label: municipality ? `${name} (${municipality})` : name, division: code.slice(0, 2) };
    });
})();

/**
 * Dominican Republic: the identity documents the market issues, and the arithmetic that checks them.
 */

// The check digits are shared with the till, which verifies a buyer's identifier before it signs a
// comprobante without the server.
export { isValidDominicanTaxId };

/** The two documents the Dominican authorities issue, by the catalogue's code. */
export type DominicanDocument = 'RNC' | 'CEDULA';

/** A number as the Dominican document it is: its digits, and which document they are. */
export interface DominicanIdentifier {
  readonly number: string;
  readonly document: DominicanDocument;
}

/**
 * A party's identifier as the Dominican document it is, read from what the record says it is: the
 * catalogue's code and the state that issued it, frozen with the number (L-8b, L-8c). Null for
 * another state's document, an unknown one, none, or a number that fails its own document's check
 * digit. The number's length never decides which document it is: a cédula keyed where an RNC was
 * is not an RNC, and a foreign number of nine digits is not one either.
 */
export function dominicanIdentifierOf(
  taxId: string | null | undefined,
  documentType: string | null | undefined,
  documentCountry: string | null | undefined,
): DominicanIdentifier | null {
  if ((documentCountry ?? '').trim().toUpperCase() !== 'DO') return null;
  const code = (documentType ?? '').trim().toUpperCase();
  const spec = DOCUMENTS.find((entry) => entry.code === code);
  const number = numericOnly(taxId ?? '');
  if (!spec || !number) return null;
  const checksum = spec.checksum ? identity.checksums?.[spec.checksum] : undefined;
  return checksum?.(number) ? { number, document: spec.code as DominicanDocument } : null;
}

/**
 * The document a Dominican taxpayer of this kind is identified by: an RNC for a company, a cédula
 * for a person (`appliesTo` above). A company states its kind with its number
 * (`CK_organizations_taxpayer_kind`), so this is which document the company's own number is.
 */
export function dominicanDocumentForKind(kind: TaxpayerKindValue | null | undefined): DominicanDocument | null {
  const spec = kind ? DOCUMENTS.find((entry) => entry.appliesTo === kind && entry.usedFor.includes('registration')) : undefined;
  return (spec?.code as DominicanDocument | undefined) ?? null;
}

/**
 * Whether an identifier is a PERSON's: a cédula, or the RNC the DGII gives a foreign person, which
 * starts with 5. It is what the DGII's own 606 tool asks of the supplier of a comprobante de compras
 * («Solo permite si es RNC persona física extranjera», «Debe ser Cédula para Tipo del NCF
 * Proveedores Informales»), so both the E41 and the 606 ask it.
 */
export function isPersonalDominicanIdentifier(identifier: DominicanIdentifier | null): boolean {
  if (!identifier) return false;
  return identifier.document === 'CEDULA' || identifier.number.startsWith('5');
}

/**
 * The Dominican identifier is one algorithm over two lengths — 9 digits weighted mod-11 for an RNC,
 * 11 digits Luhn for a cédula — and `isValidDominicanTaxId` dispatches on length. The catalogue
 * needs them apart, because a cédula in the RNC field is an error even though the combined function
 * accepts both.
 */
const dominicanOfLength = (length: number): ChecksumAlgorithm =>
  (value) => (numericOnly(value) ?? '').length === length && isValidDominicanTaxId(value);

const DOCUMENTS: readonly MarketIdentityDocument[] = [
  {
    code: 'CEDULA', labelKey: 'identity_document.do.cedula', labelVerbatim: 'Cédula',
    example: '001-1234567-3', pattern: '^\\d{3}-?\\d{7}-?\\d$|^\\d{11}$', checksum: 'do_cedula_luhn10',
    canonicalForm: 'digits', appliesTo: 'individual', requirement: 'required',
    usedFor: ['payroll', 'invoicing', 'registration'], isDefault: true, issuingAuthority: 'JCE', sortOrder: 10,
  },
  {
    code: 'RNC', labelKey: 'identity_document.do.rnc', labelVerbatim: 'RNC',
    example: '131-12345-7', pattern: '^\\d{3}-?\\d{5}-?\\d$|^\\d{9}$', checksum: 'do_rnc_mod11',
    canonicalForm: 'digits', appliesTo: 'company', requirement: 'required',
    usedFor: ['invoicing', 'registration'], isDefault: true, issuingAuthority: 'DGII', sortOrder: 20,
  },
];

export const identity: MarketIdentity = {
  documents: DOCUMENTS,
  checksums: {
    do_rnc_mod11: dominicanOfLength(9),
    do_cedula_luhn10: dominicanOfLength(11),
  },
  structuralChecks: [],
  fiscalFields: [
    {
      key: 'tipoIngreso',
      label: 'Tipo de ingreso',
      labelKey: 'fiscal.labels.income_type',
      required: true,
      type: 'select',
      options: [
        { code: '01', label: 'Ingresos por operaciones (no financieros)', labelKey: 'fiscal.do.income_type.operations' },
        { code: '02', label: 'Ingresos financieros', labelKey: 'fiscal.do.income_type.financial' },
        { code: '03', label: 'Ingresos extraordinarios', labelKey: 'fiscal.do.income_type.extraordinary' },
        { code: '04', label: 'Ingresos por arrendamientos', labelKey: 'fiscal.do.income_type.leasing' },
        { code: '05', label: 'Ingresos por venta de activo depreciable', labelKey: 'fiscal.do.income_type.depreciable_asset_sale' },
        { code: '06', label: 'Otros ingresos', labelKey: 'fiscal.do.income_type.other' },
      ],
      help: 'La DGII lo requiere en el e-CF y en el reporte 607.',
      helpKey: 'fiscal.help.do_income_type',
      // `TipoIngresos` is an element of each e-CF's IdDoc and field 5 of each 607 record.
      documentLevel: true,
    },
    {
      // `ActividadEconomica` of the e-CF's Emisor (Formato e-CF v1.0: alphanumeric, up to 100). It
      // is the activity registered with the DGII in the RNC, not a marketing description: it used to
      // be filled from `organizations.industry`, a product category (audit 2026-12-13, I-05).
      // Optional, as in the format: absent, the element is not sent.
      key: 'actividadEconomica',
      label: 'Actividad económica',
      labelKey: 'fiscal.labels.economic_activity',
      required: false,
      type: 'text',
      pattern: '^.{3,100}$',
      example: 'Venta al por menor en colmados',
      help: 'La actividad registrada en el RNC. La DGII la recibe en cada e-CF.',
      helpKey: 'fiscal.help.do_economic_activity',
    },
    {
      // `Municipio` of the e-CF's Emisor: a code of the schema's `ProvinciaMunicipioType`, chosen
      // from the DGII's catalogue within the company's province. It used to be guessed from the
      // city's free text, a name compared without accents or a code typed in its place (L-7):
      // a city the catalogue spells otherwise was omitted, and nothing said so. Optional, as in
      // the format: absent, the element is not sent.
      key: 'municipio',
      label: 'Municipio',
      labelKey: 'fiscal.labels.municipality',
      required: false,
      type: 'select',
      options: MUNICIPALITIES,
      help: 'El municipio o distrito municipal del domicilio fiscal, según el catálogo de la DGII.',
      helpKey: 'fiscal.help.do_municipality',
    },
    TAX_REGIME_FIELD,
  ],
  buyerFiscalFields: [],
  supranationalRegimeCodes: {},
};
