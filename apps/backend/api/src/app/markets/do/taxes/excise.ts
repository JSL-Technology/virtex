import type {
  FiscalFieldSpec,
  MarketExcise,
  MarketExciseComponent,
  MarketExciseInput,
  MarketExciseResult,
  MarketExciseTax,
} from '../../contracts';
import { toPercent } from '../../kit/money';
import { exciseCatalogueCoverage, officialSpecificExcise } from './excise-specific-amounts';

/**
 * The additional taxes of a Dominican e-CF line: Table I of the «Formato Comprobante Fiscal
 * Electrónico (e-CF) v1.0» (`docs/fiscal/do-republica-dominicana/04-formatos-xml/`), and the way
 * fields 104–109 of that format say each one is computed. The DGII recomputes every amount from the
 * item's own fields and rejects a comprobante whose amounts do not come out of them, so the formulas
 * below are the format's, in its own order, and the attributes the line states are the ones it uses.
 *
 * ## The codes
 *
 * - `001` propina legal: not here. It is the document's service charge, which the e-CF builder
 *   apportions over the lines itself.
 * - `002`–`005`: a percentage of the item's amount (CDT 2 %, ISC on insurance 16 % and on
 *   telecommunications 10 %, first registration of a vehicle 17 %), outside the ITBIS base.
 * - `006`–`022`: ISC específico, an amount per litre of absolute alcohol (`006`–`018`) or per pack of
 *   cigarettes (`019`–`022`), adjusted for inflation. The amount in force on the issue date comes
 *   from the DGII's published amounts (`excise-specific-amounts.ts`), printed as
 *   `TasaImpuestoAdicional`, which the DGII checks against the rate in force on that date. For a
 *   date that catalogue does not cover, the FIXED tax the product names.
 * - `023`–`039`: ISC ad valorem, 10 % on alcohol and 20 % on cigarettes, of a base derived from
 *   the retail price (PVP) stated on the line.
 *
 * Only `006`–`039` are part of the ITBIS base (field 101: «Solo forman parte de la base imponible
 * del ITBIS los impuestos selectivos al consumo con códigos desde 006 hasta 039»).
 *
 * ## The formulas (fields 107 and 108)
 *
 * - Alcohol, específico: `CantidadReferencia × GradosAlcohol% × Tasa × Subcantidad × Cantidad`.
 * - Cigarettes, específico: `Cantidad × CantidadReferencia × Tasa`.
 * - Alcohol, ad valorem: `((PrecioUnitarioReferencia / (1 + ITBIS)) − ISC específico unitario) /
 *   (1 + tasa) × Cantidad × CantidadReferencia × tasa`, where the specific unit is the specific
 *   amount over `Cantidad × CantidadReferencia` (note 26).
 * - Cigarettes, ad valorem: the same with the specific rate itself in place of the unit.
 * - Bulk (unit of measure `18`, granel): no specific tax; the ad valorem is
 *   `PrecioUnitarioItem × 1.30 × Cantidad × tasa`.
 *
 * Notes 23 and 24: where a line carries an ad valorem code it must carry the specific one as well,
 * except in bulk; a comprobante with one and not the other is rejected. Every ISC applies to the
 * sale «a nivel de productor o fabricante» (note 22): a reseller's price already contains it.
 */

/** The 30 % the format adds to a bulk item's unit price to reach the list price (field 108 b). */
const BULK_MARKUP = 1.3;
/** Table IV: `18` granel. */
const BULK_UNIT_CODES = new Set(['18', 'GRAN', 'GRANEL']);
/** Table IV: `24` litro, the unit the absolute alcohol of a subquantity is expressed in (note 58). */
const LITRE_UNIT = '24';
/** Table IV: `43` unidad, the unit a cigarette is counted in. */
const UNIT_UNIT = '43';
/** A specific code and the ad valorem code of the same product are seventeen apart in Table I. */
const AD_VALOREM_OFFSET = 17;

const BASIS = 'Ley 11-92 (Código Tributario), Título IV; Formato e-CF v1.0, Tabla I y campos 104–109';
const BASIS_SERVICES = 'Ley 11-92 (Código Tributario), Título IV; Formato e-CF v1.0, Tabla I y campo 109';

const ALCOHOL_PRODUCTS = [
  'Cerveza',
  'Vinos de uva',
  'Vermut y demás vinos de uvas frescas',
  'Demás bebidas fermentadas',
  'Alcohol etílico sin desnaturalizar (mayor o igual a 80 %)',
  'Alcohol etílico sin desnaturalizar (inferior a 80 %)',
  'Aguardientes de uva',
  'Whisky',
  'Ron y demás aguardientes de caña',
  'Gin y ginebra',
  'Vodka',
  'Licores',
  'Los demás (bebidas y alcoholes)',
] as const;

const TOBACCO_PRODUCTS = [
  { label: 'Cigarrillos que contengan tabaco, cajetilla de 20 unidades', units: 20 },
  { label: 'Los demás cigarrillos que contengan 20 unidades', units: 20 },
  { label: 'Cigarrillos que contengan 10 unidades', units: 10 },
  { label: 'Los demás cigarrillos que contengan 10 unidades', units: 10 },
] as const;

const code3 = (n: number) => String(n).padStart(3, '0');

const TAXES: readonly MarketExciseTax[] = [
  { code: '002', label: 'Contribución al Desarrollo de las Telecomunicaciones (Ley 153-98, art. 45)', kind: 'PERCENT_OF_PRICE', family: 'SERVICE', rate: 0.02, inConsumptionTaxBase: false, legalBasis: 'Ley 153-98, art. 45; Formato e-CF v1.0, Tabla I' },
  // statutory-rates-allow: the ISC on insurance, whose rate the ITBIS's reduced one happens to equal.
  { code: '003', label: 'ISC — servicios de seguros en general', kind: 'PERCENT_OF_PRICE', family: 'SERVICE', rate: 0.16, inConsumptionTaxBase: false, legalBasis: BASIS_SERVICES },
  { code: '004', label: 'ISC — servicios de telecomunicaciones', kind: 'PERCENT_OF_PRICE', family: 'SERVICE', rate: 0.1, inConsumptionTaxBase: false, legalBasis: BASIS_SERVICES },
  { code: '005', label: 'Impuesto sobre el primer registro de vehículos (primera placa)', kind: 'PERCENT_OF_PRICE', family: 'VEHICLE', rate: 0.17, inConsumptionTaxBase: false, legalBasis: 'Formato e-CF v1.0, Tabla I y campo 109' },
  ...ALCOHOL_PRODUCTS.map((label, i): MarketExciseTax => ({ code: code3(6 + i), label: `ISC específico — ${label}`, kind: 'SPECIFIC', family: 'ALCOHOL', inConsumptionTaxBase: true, legalBasis: BASIS })),
  ...TOBACCO_PRODUCTS.map((p, i): MarketExciseTax => ({ code: code3(19 + i), label: `ISC específico — ${p.label}`, kind: 'SPECIFIC', family: 'TOBACCO', inConsumptionTaxBase: true, legalBasis: BASIS })),
  ...ALCOHOL_PRODUCTS.map((label, i): MarketExciseTax => ({ code: code3(23 + i), label: `ISC ad valorem — ${label}`, kind: 'AD_VALOREM', family: 'ALCOHOL', rate: 0.1, inConsumptionTaxBase: true, legalBasis: BASIS })),
  ...TOBACCO_PRODUCTS.map((p, i): MarketExciseTax => ({ code: code3(36 + i), label: `ISC ad valorem — ${p.label}`, kind: 'AD_VALOREM', family: 'TOBACCO', rate: 0.2, inConsumptionTaxBase: true, legalBasis: BASIS })),
];

const BY_CODE = new Map(TAXES.map((tax) => [tax.code, tax]));

/** The keys under which a product stores its excise attributes in `products.fiscal_codes`. */
export const EXCISE_KEYS = {
  specificCode: 'iscSpecificCode',
  adValoremCode: 'iscAdValoremCode',
  otherCode: 'additionalTaxCode',
  alcoholDegrees: 'alcoholDegrees',
  referenceQuantity: 'referenceQuantity',
  referenceUnit: 'referenceUnit',
  subquantity: 'subquantity',
  subquantityUnit: 'subquantityUnit',
  referenceUnitPrice: 'referenceUnitPrice',
} as const;

const options = (kind: MarketExciseTax['kind'] | 'OTHER') =>
  TAXES.filter((tax) => (kind === 'OTHER' ? tax.kind === 'PERCENT_OF_PRICE' : tax.kind === kind)).map((tax) => ({
    code: tax.code,
    label: `${tax.code} — ${tax.label}`,
  }));

const DECIMAL = '\\d{1,16}(\\.\\d{1,3})?';
const UNIT_CODE = '\\d{1,2}';

const PRODUCT_FIELDS: readonly FiscalFieldSpec[] = [
  { key: EXCISE_KEYS.specificCode, label: 'ISC específico (Tabla I)', labelKey: 'invoices.excise.do.field.specific_code', helpKey: 'invoices.excise.do.help.specific_code', required: false, type: 'select', options: options('SPECIFIC') },
  { key: EXCISE_KEYS.adValoremCode, label: 'ISC ad valorem (Tabla I)', labelKey: 'invoices.excise.do.field.ad_valorem_code', helpKey: 'invoices.excise.do.help.ad_valorem_code', required: false, type: 'select', options: options('AD_VALOREM') },
  { key: EXCISE_KEYS.otherCode, label: 'Otro impuesto adicional (Tabla I)', labelKey: 'invoices.excise.do.field.other_code', helpKey: 'invoices.excise.do.help.other_code', required: false, type: 'select', options: options('OTHER') },
  { key: EXCISE_KEYS.alcoholDegrees, label: 'Grados de alcohol (%)', labelKey: 'invoices.excise.do.field.alcohol_degrees', required: false, type: 'text', pattern: '\\d{1,3}(\\.\\d{1,2})?', example: '5.00' },
  { key: EXCISE_KEYS.referenceQuantity, label: 'Cantidad de referencia', labelKey: 'invoices.excise.do.field.reference_quantity', helpKey: 'invoices.excise.do.help.reference_quantity', required: false, type: 'text', pattern: '\\d{1,16}(\\.\\d{1,2})?', example: '24' },
  { key: EXCISE_KEYS.referenceUnit, label: 'Unidad de referencia (Tabla IV)', labelKey: 'invoices.excise.do.field.reference_unit', required: false, type: 'text', pattern: UNIT_CODE, example: '5' },
  { key: EXCISE_KEYS.subquantity, label: 'Subcantidad', labelKey: 'invoices.excise.do.field.subquantity', helpKey: 'invoices.excise.do.help.subquantity', required: false, type: 'text', pattern: DECIMAL, example: '0.355' },
  { key: EXCISE_KEYS.subquantityUnit, label: 'Unidad de la subcantidad (Tabla IV)', labelKey: 'invoices.excise.do.field.subquantity_unit', required: false, type: 'text', pattern: UNIT_CODE, example: LITRE_UNIT },
  { key: EXCISE_KEYS.referenceUnitPrice, label: 'Precio unitario de referencia (PVP, RD$)', labelKey: 'invoices.excise.do.field.reference_unit_price', helpKey: 'invoices.excise.do.help.reference_unit_price', required: false, type: 'text', pattern: '\\d{1,16}(\\.\\d{1,2})?', example: '150.00' },
];

type Refusal = { messageKey: string; params?: Record<string, string | number> };

interface Attributes {
  specific: MarketExciseTax | null;
  adValorem: MarketExciseTax | null;
  other: MarketExciseTax | null;
  degrees: number | null;
  referenceQuantity: number | null;
  referenceUnit: string | null;
  subquantity: number | null;
  subquantityUnit: string | null;
  referenceUnitPrice: number | null;
}

function str(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function num(value: unknown): number | null | 'invalid' {
  const text = str(value);
  if (text === null) return null;
  if (!/^\d+(\.\d+)?$/.test(text)) return 'invalid';
  const n = Number(text);
  return Number.isFinite(n) ? n : 'invalid';
}

/** The attributes, read and checked against each other. A refusal names the first inconsistency. */
function read(raw: Readonly<Record<string, unknown>>): Attributes | Refusal {
  const pick = (key: string, kind: MarketExciseTax['kind']): MarketExciseTax | null | Refusal => {
    const code = str(raw[key]);
    if (code === null) return null;
    const tax = BY_CODE.get(code.padStart(3, '0'));
    if (!tax || tax.kind !== kind) return { messageKey: 'invoices.excise.do.unknown_code', params: { code } };
    return tax;
  };
  const specific = pick(EXCISE_KEYS.specificCode, 'SPECIFIC');
  const adValorem = pick(EXCISE_KEYS.adValoremCode, 'AD_VALOREM');
  const other = pick(EXCISE_KEYS.otherCode, 'PERCENT_OF_PRICE');
  for (const picked of [specific, adValorem, other]) {
    if (picked && 'messageKey' in picked) return picked;
  }

  const numbers: Record<string, number | null> = {};
  for (const key of [EXCISE_KEYS.alcoholDegrees, EXCISE_KEYS.referenceQuantity, EXCISE_KEYS.subquantity, EXCISE_KEYS.referenceUnitPrice]) {
    const value = num(raw[key]);
    if (value === 'invalid') return { messageKey: 'invoices.excise.do.attribute_not_a_number', params: { field: key } };
    numbers[key] = value;
  }
  const units: Record<string, string | null> = {};
  for (const key of [EXCISE_KEYS.referenceUnit, EXCISE_KEYS.subquantityUnit]) {
    const value = str(raw[key]);
    if (value !== null && !/^\d{1,2}$/.test(value)) return { messageKey: 'invoices.excise.do.attribute_not_a_unit', params: { field: key } };
    units[key] = value;
  }

  const attributes: Attributes = {
    specific: specific as MarketExciseTax | null,
    adValorem: adValorem as MarketExciseTax | null,
    other: other as MarketExciseTax | null,
    degrees: numbers[EXCISE_KEYS.alcoholDegrees],
    referenceQuantity: numbers[EXCISE_KEYS.referenceQuantity],
    referenceUnit: units[EXCISE_KEYS.referenceUnit],
    subquantity: numbers[EXCISE_KEYS.subquantity],
    subquantityUnit: units[EXCISE_KEYS.subquantityUnit],
    referenceUnitPrice: numbers[EXCISE_KEYS.referenceUnitPrice],
  };
  const refusal = consistency(attributes);
  return refusal ?? attributes;
}

function consistency(a: Attributes): Refusal | null {
  const { specific, adValorem } = a;
  if (specific && adValorem) {
    if (specific.family !== adValorem.family || Number(adValorem.code) - Number(specific.code) !== AD_VALOREM_OFFSET) {
      return { messageKey: 'invoices.excise.do.codes_do_not_match', params: { specific: specific.code, adValorem: adValorem.code } };
    }
  }
  // Notes 23 and 24: the ad valorem is computed after the specific, which must be stated as well.
  if (adValorem && !specific) {
    return { messageKey: 'invoices.excise.do.ad_valorem_needs_specific', params: { code: adValorem.code, specific: code3(Number(adValorem.code) - AD_VALOREM_OFFSET) } };
  }
  const family = (specific ?? adValorem)?.family;
  const missing = (field: string): Refusal => ({ messageKey: 'invoices.excise.do.attribute_required', params: { field, code: (specific ?? adValorem)?.code ?? '—' } });
  if (family) {
    if (!(a.referenceQuantity && a.referenceQuantity > 0)) return missing(EXCISE_KEYS.referenceQuantity);
  }
  if (family === 'ALCOHOL') {
    if (!(a.degrees && a.degrees > 0)) return missing(EXCISE_KEYS.alcoholDegrees);
    if (a.degrees > 100) return { messageKey: 'invoices.excise.do.alcohol_degrees_out_of_range', params: { degrees: a.degrees } };
    if (!(a.subquantity && a.subquantity > 0)) return missing(EXCISE_KEYS.subquantity);
  }
  if (adValorem && !(a.referenceUnitPrice && a.referenceUnitPrice > 0)) return missing(EXCISE_KEYS.referenceUnitPrice);
  return null;
}

function isRefusal(value: Attributes | Refusal): value is Refusal {
  return 'messageKey' in value;
}

function appliesTo(raw: Readonly<Record<string, unknown>> | null | undefined): boolean {
  if (!raw) return false;
  return [EXCISE_KEYS.specificCode, EXCISE_KEYS.adValoremCode, EXCISE_KEYS.otherCode].some((key) => str(raw[key]) !== null);
}

function validateAttributes(raw: Readonly<Record<string, unknown>>): Refusal | null {
  if (!appliesTo(raw)) return null;
  const read_ = read(raw);
  return isRefusal(read_) ? read_ : null;
}

function isBulk(unit: string | null): boolean {
  const key = (unit ?? '').trim().toUpperCase();
  return BULK_UNIT_CODES.has(key);
}

/**
 * Computes the line's additional taxes in the books' currency (the peso, the currency of the
 * rates and of the reference price) and hands each to the engine as an amount per unit in the
 * document's: the engine multiplies by the quantity and rounds once, so the amount comes out of the
 * same product of the same factors the DGII multiplies.
 */
function compute(input: MarketExciseInput): MarketExciseResult {
  const parsed = read(input.attributes);
  if (isRefusal(parsed)) return { ok: false, ...parsed };
  if (!(input.exchangeRate > 0) || !Number.isFinite(input.exchangeRate)) {
    return { ok: false, messageKey: 'invoices.excise.do.exchange_rate_invalid' };
  }
  const toDocument = (amountInBooks: number) => amountInBooks / input.exchangeRate;
  const bulk = isBulk(input.unitOfMeasure);
  const components: MarketExciseComponent[] = [];
  const stated: Record<string, string | number> = {};
  const { specific, adValorem, other } = parsed;
  const referenceQuantity = parsed.referenceQuantity ?? 0;

  let specificPerReferenceUnit = 0;
  if (specific && !bulk) {
    // The DGII's amount for the issue date, where the catalogue has it (audit 2026-12-13, R-07); the
    // company's own fixed tax only for a date the catalogue does not reach.
    const rate = officialSpecificExcise(specific.code, input.date)?.amount ?? input.specificRate;
    if (rate === null || !(rate > 0)) {
      return { ok: false, messageKey: 'invoices.excise.do.specific_rate_missing', params: { code: specific.code, line: input.line ?? 1 } };
    }
    // Per reference unit (a bottle, a pack): the format's product without the quantity.
    specificPerReferenceUnit =
      specific.family === 'ALCOHOL' ? ((parsed.degrees ?? 0) / 100) * rate * (parsed.subquantity ?? 0) : rate;
    components.push({
      code: specific.code,
      printedRate: rate,
      rateOnBase: 0,
      perUnitAmount: toDocument(specificPerReferenceUnit * referenceQuantity),
      inConsumptionTaxBase: specific.inConsumptionTaxBase,
    });
  }

  if (adValorem) {
    const rate = adValorem.rate ?? 0;
    let perUnitInDocument: number;
    if (bulk) {
      // Field 108 b: the item's own unit price, raised by 30 %, in the document's currency already.
      perUnitInDocument = input.unitPrice * BULK_MARKUP * rate;
    } else {
      // Field 108 c and d: the retail price without its ITBIS (the general rate of the date), less the specific tax per reference
      // unit, without the ad valorem itself, is the base of a reference unit.
      const base = ((parsed.referenceUnitPrice ?? 0) / (1 + input.generalTaxRate) - specificPerReferenceUnit) / (1 + rate);
      if (!(base > 0)) {
        return { ok: false, messageKey: 'invoices.excise.do.reference_price_too_low', params: { code: adValorem.code, line: input.line ?? 1 } };
      }
      perUnitInDocument = toDocument(base * referenceQuantity * rate);
    }
    components.push({
      code: adValorem.code,
      printedRate: toPercent(rate),
      rateOnBase: 0,
      perUnitAmount: perUnitInDocument,
      inConsumptionTaxBase: adValorem.inConsumptionTaxBase,
    });
  }

  if (other) {
    components.push({
      code: other.code,
      printedRate: toPercent(other.rate ?? 0),
      rateOnBase: other.rate ?? 0,
      perUnitAmount: 0,
      inConsumptionTaxBase: other.inConsumptionTaxBase,
    });
  }

  // The XSD admits two additional taxes per item (TablaImpuestoAdicional/ImpuestoAdicional).
  if (components.length > 2) {
    return { ok: false, messageKey: 'invoices.excise.do.too_many_taxes', params: { line: input.line ?? 1 } };
  }

  // What the item states for the DGII to recompute from: the fields of the item a code requires.
  const family = (specific ?? adValorem)?.family;
  if (family) {
    stated.CantidadReferencia = referenceQuantity;
    stated.UnidadReferencia = parsed.referenceUnit ?? (family === 'ALCOHOL' ? '5' : '7');
    const subquantity = family === 'ALCOHOL' ? parsed.subquantity : (parsed.subquantity ?? tobaccoUnits((specific ?? adValorem) as MarketExciseTax));
    if (subquantity) {
      stated.Subcantidad = subquantity;
      stated.CodigoSubcantidad = parsed.subquantityUnit ?? (family === 'ALCOHOL' ? LITRE_UNIT : UNIT_UNIT);
    }
    if (family === 'ALCOHOL' && parsed.degrees) stated.GradosAlcohol = parsed.degrees;
    if (adValorem && parsed.referenceUnitPrice) stated.PrecioUnitarioReferencia = parsed.referenceUnitPrice;
  }

  return { ok: true, components, attributes: stated };
}

/** The cigarettes in a pack, by the Table I code's own description. */
function tobaccoUnits(tax: MarketExciseTax): number {
  const offset = tax.kind === 'SPECIFIC' ? 19 : 36;
  return TOBACCO_PRODUCTS[Number(tax.code) - offset]?.units ?? 20;
}

export const excise: MarketExcise = {
  taxes: TAXES,
  productFields: PRODUCT_FIELDS,
  appliesTo,
  validateAttributes,
  compute,
  specificCoverage: exciseCatalogueCoverage,
};
