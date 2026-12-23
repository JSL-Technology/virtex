// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { ChecksumAlgorithm, MarketIdentity, MarketIdentityDocument } from '../contracts';
import { isValidDominicanTaxId as hasDominicanCheckDigit } from '@virtex/shared/ecf';
import { numericOnly } from '../kit/check-digits';
import { isListedDespiteCheckDigit } from '../kit/listed-numbers';
import { dgiiTaxpayerRegistry } from './identity/dgii-taxpayer-registry';
import { TAX_REGIME_FIELD } from './taxes/simplified-regime';

/**
 * Dominican Republic: the identity documents the market issues, and the arithmetic that checks them.
 */

/**
 * An RNC (9 digits) or a cédula (11) the DGII would take: its check digit is right, or the DGII
 * itself lists the number with one that is not. Forty-five taxpayers are in that case in the registry
 * of 2026-12-19, thirty-six of them active, and arithmetic alone refused every one (ADR-0034).
 *
 * The arithmetic is shared with the till, which verifies a buyer's identifier before it signs a
 * comprobante without the server.
 */
export function isValidDominicanTaxId(value: string): boolean {
  if (hasDominicanCheckDigit(value)) return true;
  const digits = numericOnly(value);
  return digits !== null && (digits.length === 9 || digits.length === 11) && isListedDespiteCheckDigit('DO', digits);
}

/**
 * Whether a tax id is a PERSON's: a cédula, or the RNC the DGII gives a foreign person, which starts
 * with 5. It is what the DGII's own 606 tool asks of the supplier of a comprobante de compras
 * («Solo permite si es RNC persona física extranjera», «Debe ser Cédula para Tipo del NCF
 * Proveedores Informales»), so both the E41 and the 606 ask it.
 */
export function isPersonalDominicanTaxId(value: string): boolean {
  const digits = numericOnly(value);
  return digits !== null && isValidDominicanTaxId(digits) && (digits.length === 11 || digits.startsWith('5'));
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
    TAX_REGIME_FIELD,
  ],
  supranationalRegimeCodes: {},
  taxpayerRegistry: dgiiTaxpayerRegistry,
};
