import { isValidDominicanTaxId as hasDominicanCheckDigit } from '@virtex/shared/ecf';
import { TaxpayerRegistryFormatError } from '../../contracts';
import type { MarketTaxpayerRegistry, PublishedTaxpayer, RegisteredTaxpayerKind, TaxpayerStatus } from '../../contracts';

/**
 * «Listado de RNC», the registry the DGII publishes as a ZIP with one CSV: six quoted columns,
 * ISO-8859-1, one line per taxpayer in every state (docs/plataforma/padron-rnc).
 *
 * The reader is strict: a header, a state, a regime or a number it does not know refuses the file
 * instead of guessing, because what it says decides what every company of the market is told.
 */
const COLUMNS = ['RNC', 'RAZÓN SOCIAL', 'ACTIVIDAD ECONÓMICA', 'FECHA DE INICIO OPERACIONES', 'ESTADO', 'RÉGIMEN DE PAGO'] as const;

const STATUSES: Readonly<Record<string, TaxpayerStatus>> = {
  ACTIVO: 'ACTIVE',
  SUSPENDIDO: 'SUSPENDED',
  'CESE TEMPORAL': 'TEMPORARY_CLOSURE',
  'DADO DE BAJA': 'DEREGISTERED',
  ANULADO: 'ANNULLED',
  RECHAZADO: 'REJECTED',
};

const REGIMES: Readonly<Record<string, string>> = {
  NORMAL: 'taxpayer_registry.regime.do.normal',
  RST: 'taxpayer_registry.regime.do.rst',
};

/** The widest name and activity kept (`taxpayer_registry_entries`). The longest published have 130. */
const MAX_TEXT = 300;

/**
 * Letters the DGII's own export wrote in the wrong code page: `COMPA¥IA` for `COMPAÑIA`. The three
 * are unequivocal —none is a letter, and each stands for one— so they are put right; the value as
 * published is kept beside. What cannot be told apart is left as it came and marked for a person.
 */
const WRONG_CODE_PAGE: Readonly<Record<string, string>> = { '\u00a5': 'Ñ', '\u00a4': 'ñ', '\u0090': 'É' };

/** Characters a registered name is made of; anything else is a letter lost along the way. */
const NAME = /^[\p{Script=Latin}\d\s&.,;:\-()/'"#+@!?¿¡%$*°ºª´`’‘“”]*$/u;
/** Within those, what gives away a lost letter: one no name here uses, or a sign inside a word (`MU#OZ`). */
const MISREAD = /[ÃÂÐÞßãâðþ]|[?¿]\p{L}|\p{L}[#$%?¿]\p{L}/u;

function correct(value: string): string {
  return value.replace(/[\u00a5\u00a4\u0090]/g, (character) => WRONG_CODE_PAGE[character]).replace(/\u00a0/g, ' ').trim();
}

/** `DD/MM/YYYY` as a calendar day, or null for a day that never was. */
function calendarDay(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const real = date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
  return real && Number(year) >= 1900 && Number(year) <= 2100 ? `${year}-${month}-${day}` : null;
}

/** An RNC that starts with 1 or 4 is a company's; one that starts with 5, and every cédula, a person's. */
function kindOf(taxId: string): RegisteredTaxpayerKind {
  return taxId.length === 11 || taxId.startsWith('5') ? 'INDIVIDUAL' : 'COMPANY';
}

export const dgiiTaxpayerRegistry: MarketTaxpayerRegistry = {
  code: 'DGII_RNC',
  authority: 'DGII',
  publication: 'Listado de RNC',
  publishedAt: 'https://dgii.gov.do/herramientas/consultas/Paginas/RNC.aspx',
  readerVersion: 1,
  rulesVersion: 1,
  documentTypes: ['RNC', 'CEDULA'],
  columns: COLUMNS,
  encodings: ['iso-8859-1', 'utf-8'],
  regimes: REGIMES,

  read([taxId, name, activity, startedOn, status, regime]): PublishedTaxpayer {
    // One RNC of eight digits is still published. It fits no DGII format, so no document will take
    // it, but it is in the registry and the registry says so.
    if (!/^\d{8,9}$|^\d{11}$/.test(taxId)) throw new TaxpayerRegistryFormatError('invalid_number', { column: 1 });
    const legalName = correct(name);
    if (!legalName) throw new TaxpayerRegistryFormatError('missing_name', { column: 2 });
    if (name.length > MAX_TEXT) throw new TaxpayerRegistryFormatError('value_too_long', { column: 2 });
    if (activity.length > MAX_TEXT) throw new TaxpayerRegistryFormatError('value_too_long', { column: 3 });
    if (startedOn.length > 20) throw new TaxpayerRegistryFormatError('value_too_long', { column: 4 });
    if (!Object.hasOwn(STATUSES, status)) throw new TaxpayerRegistryFormatError('unknown_status', { column: 5 });
    if (!Object.hasOwn(REGIMES, regime)) throw new TaxpayerRegistryFormatError('unknown_regime', { column: 6 });

    const day = calendarDay(startedOn);
    return {
      taxId,
      kind: kindOf(taxId),
      checkDigitValid: hasDominicanCheckDigit(taxId),
      legalName,
      sourceName: legalName === name ? null : name,
      nameInDoubt: !NAME.test(legalName) || MISREAD.test(legalName),
      activity: correct(activity) || null,
      startedOn: day,
      startedRaw: day === null && startedOn !== '' ? startedOn : null,
      status: STATUSES[status],
      regime,
    };
  },
};
