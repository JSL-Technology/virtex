import { PaymentMethod } from '../../../invoices/entities/invoice.entity';
import { DGII_TERRITORIAL_CODES } from './dgii-territorial-codes';
import { validateDocumentFiscalAttributes } from '../../../markets';

/**
 * The DGII's coded catalogues, as the e-CF schema requires them.
 *
 * The XML the product transmitted carried free text where the schema demands a code — most visibly
 * `<Municipio>Ciudad Probe</Municipio>`, taken straight from `organizations.city`. A comprobante
 * whose municipality is a place name rather than a catalogue code does not validate, so every
 * document would have been rejected at certification.
 *
 * Everything here is a lookup with an explicit fallback, and no fallback invents a value: where a
 * code cannot be determined the element is omitted rather than guessed, which is the difference
 * between a document the DGII rejects with a clear reason and one it accepts describing the wrong
 * place.
 */

// ── Provinces and municipalities (DGII six-digit territorial codes) ────────────

/**
 * The schema's `ProvinciaMunicipioType` is an enumeration of SIX-digit codes — `PPMMDD`: province,
 * municipality within it, distrito municipal within that. `Provincia` carries `PP0000` and
 * `Municipio` carries `PPMM00` (or `PPMMDD` for a distrito municipal).
 *
 * The previous catalogue produced two-digit provinces and four-digit municipalities, and the
 * validator demanded exactly those, so a correctly configured issuer was refused by the product
 * and an incorrectly configured one was refused by the DGII (audit 2026-12-10, C-02). The codes
 * now come from the XSD itself ({@link DGII_TERRITORIAL_CODES}), and a spec keeps the two in step.
 */
export const DGII_TERRITORIAL_CODE_SET: ReadonlySet<string> = new Set(
  DGII_TERRITORIAL_CODES.map(([code]) => code),
);

/** The province names by their two-digit prefix, e.g. `'32' → 'Santo Domingo'`. */
export const DOMINICAN_PROVINCE_CODES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    DGII_TERRITORIAL_CODES.filter(([code]) => code.endsWith('0000')).map(([code, name]) => [
      code.slice(0, 2),
      name,
    ]),
  ),
);

/**
 * Resolve a stored province value to its six-digit DGII code (`PP0000`).
 *
 * `organizations.state` holds the two-digit division code the signup form offers, so that passes
 * through as its `PP0000` form; a six-digit code is accepted as is, and a legacy row holding the
 * name is matched case- and accent-insensitively rather than dropped.
 */
export function provinceCode(value: string | null | undefined): string | null {
  const prefix = provincePrefix(value);
  return prefix ? `${prefix}0000` : null;
}

/**
 * The six-digit DGII code of a municipality (`PPMM00`) or distrito municipal (`PPMMDD`), or null.
 *
 * Null when it cannot be determined — `Municipio` is optional in the schema, and omitting it is
 * honest where declaring the province's cabecera for a company located elsewhere is not (the old
 * fallback did exactly that).
 */
export function municipalityCode(
  province: string | null | undefined,
  municipality: string | null | undefined,
): string | null {
  const prefix = provincePrefix(province);
  if (!prefix) return null;

  const raw = (municipality ?? '').trim();
  if (!raw) return null;
  // Stored codes: the six-digit DGII code, the legacy four-digit `PPMM`, or the two-digit `MM`.
  if (/^\d{6}$/.test(raw)) return raw.startsWith(prefix) && DGII_TERRITORIAL_CODE_SET.has(raw) ? raw : null;
  if (/^\d{4}$/.test(raw)) return known(raw.startsWith(prefix) ? `${raw}00` : null);
  if (/^\d{2}$/.test(raw)) return known(`${prefix}${raw}00`);

  const wanted = normalize(raw).replace(/[_\s]+/g, ' ');
  const candidates = DGII_TERRITORIAL_CODES.filter(
    ([code, name]) => code.startsWith(prefix) && !code.endsWith('0000') && normalize(name) === wanted,
  );
  // A municipality and its head distrito municipal share a name; the municipality is what is meant.
  const municipio = candidates.find(([code]) => code.endsWith('00')) ?? candidates[0];
  return municipio ? municipio[0] : null;
}

function provincePrefix(value: string | null | undefined): string | null {
  const raw = (value ?? '').trim();
  if (!raw) return null;
  if (/^\d{2}$/.test(raw)) return DOMINICAN_PROVINCE_CODES[raw] ? raw : null;
  if (/^\d{6}$/.test(raw)) return raw.endsWith('0000') && DGII_TERRITORIAL_CODE_SET.has(raw) ? raw.slice(0, 2) : null;

  const normalized = normalize(raw).replace(/^provincia /, '');
  for (const [prefix, name] of Object.entries(DOMINICAN_PROVINCE_CODES)) {
    if (normalize(name) === normalized) return prefix;
  }
  return null;
}

function known(code: string | null): string | null {
  return code && DGII_TERRITORIAL_CODE_SET.has(code) ? code : null;
}

// ── Payment methods (DGII "Forma de Pago") ───────────────────────────────────

export const DGII_PAYMENT_FORMS: Readonly<Record<PaymentMethod, string>> = Object.freeze({
  [PaymentMethod.CASH]: '01',
  [PaymentMethod.CHECK]: '02',
  [PaymentMethod.BANK_TRANSFER]: '02',
  [PaymentMethod.CREDIT_CARD]: '03',
  [PaymentMethod.DEBIT_CARD]: '03',
  [PaymentMethod.CREDIT]: '04',
  [PaymentMethod.SWAP]: '06',
  [PaymentMethod.GIFT_CARD]: '05',
  [PaymentMethod.OTHER]: '08',
});

export function paymentFormCode(method: PaymentMethod | null | undefined): string {
  return DGII_PAYMENT_FORMS[method ?? PaymentMethod.CASH] ?? '08';
}

// ── Units of measure ─────────────────────────────────────────────────────────

/**
 * DGII unit-of-measure codes (`UnidadMedidaType` of the e-CF XSD) for the units a catalogue
 * actually uses. `UnidadMedida` is optional in the schema, so an unmapped unit is omitted rather
 * than sent as an invented code.
 *
 * The previous table was not the DGII's: it sent kilograms as `1` (Barril), litres as `11`
 * (Contenedor), hours as `47` (Lata). Every value below is the schema's own enumeration.
 */
const UNIT_CODES: Readonly<Record<string, string>> = Object.freeze({
  BARRIL: '1',
  BOLSA: '2',
  BOTELLA: '5',
  CAJA: '6',
  CJ: '6',
  CAJETILLA: '7',
  CM: '8',
  CENTIMETRO: '8',
  CONJUNTO: '10',
  KIT: '10',
  DIA: '12',
  DOCENA: '13',
  DOC: '13',
  GAL: '15',
  GALON: '15',
  GL: '15',
  G: '17',
  GR: '17',
  GRAMO: '17',
  GRAN: '18',
  GRANEL: '18',
  HR: '19',
  H: '19',
  HORA: '19',
  KG: '21',
  KILOGRAMO: '21',
  KWH: '22',
  LB: '23',
  LIBRA: '23',
  L: '24',
  LT: '24',
  LITRO: '24',
  LOTE: '25',
  M: '26',
  METRO: '26',
  M2: '27',
  M3: '28',
  MIN: '30',
  MINUTO: '30',
  PAQ: '31',
  PAQUETE: '31',
  PAR: '32',
  PIE: '33',
  FT: '33',
  PZA: '34',
  PIEZA: '34',
  ROLLO: '35',
  SEG: '37',
  TON: '39',
  TONELADA: '39',
  YD: '41',
  YARDA: '41',
  UND: '43',
  UN: '43',
  U: '43',
  UNIDAD: '43',
  EA: '44',
  MILLAR: '45',
  SACO: '46',
  LATA: '47',
  QQ: '51',
  QUINTAL: '51',
  P2: '53',
  PULG: '55',
  IN: '55',
  HA: '58',
  HECTAREA: '58',
  ML: '59',
  MILILITRO: '59',
  MG: '60',
  MILIGRAMO: '60',
  OZ: '61',
  ONZA: '61',
});

export function unitOfMeasureCode(unit: string | null | undefined): string | null {
  const key = (unit ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  if (!key) return null;
  return UNIT_CODES[key] ?? null;
}

// ── Income types ─────────────────────────────────────────────────────────────

/**
 * The `TipoIngresos` a document declares: the one frozen on it when it was issued
 * (`fiscal_attributes.tipoIngreso`, audit 2026-12-13, F-06), and only if it is one of the codes the
 * market publishes (`markets/do/identity.ts`, the one catalogue). Null otherwise: the builder then
 * refuses the document, because a code put in its place would be a declaration nobody made.
 */
export function declaredIncomeType(attributes: Readonly<Record<string, string>> | null | undefined): string | null {
  const raw = (attributes?.['tipoIngreso'] ?? '').trim();
  return validateDocumentFiscalAttributes('DO', { tipoIngreso: raw }).length === 0 && raw ? raw : null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Lower-case, accent-stripped, for matching a stored name against a catalogue label. */
function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}
