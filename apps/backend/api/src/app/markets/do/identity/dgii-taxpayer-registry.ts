import { isValidDominicanTaxId as hasDominicanCheckDigit } from '@virtex/shared/ecf';
import { TaxpayerRegistryFormatError } from '../../contracts';
import type { MarketTaxpayerRegistry, PublishedTaxpayer, RegisteredTaxpayerKind, RegistryPublication, RegistryRefusal, TaxpayerStatus } from '../../contracts';

/**
 * «Listado de RNC», the registry the DGII publishes, one line per taxpayer in every state, in two
 * files: a CSV of six quoted columns and a text between bars (ADR-0034).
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

/** What the DGII states of a taxpayer, in whichever file: each value with the column it came in. */
interface Stated {
  readonly taxId: string;
  readonly name: string;
  readonly activity: string;
  readonly startedOn: string;
  readonly status: string;
  readonly regime: string;
}

function read(stated: Stated, column: Readonly<Record<keyof Stated, number>>): PublishedTaxpayer {
  const { taxId, name, activity, startedOn, status, regime } = stated;
  const refuse = (reason: RegistryRefusal, field: keyof Stated) => new TaxpayerRegistryFormatError(reason, { column: column[field] });
  // One RNC of eight digits is still published. It fits no DGII format, so no document will take
  // it, but it is in the registry and the registry says so.
  if (!/^\d{8,9}$|^\d{11}$/.test(taxId)) throw refuse('invalid_number', 'taxId');
  const legalName = correct(name);
  if (!legalName) throw refuse('missing_name', 'name');
  if (name.length > MAX_TEXT) throw refuse('value_too_long', 'name');
  if (activity.length > MAX_TEXT) throw refuse('value_too_long', 'activity');
  if (startedOn.length > 20) throw refuse('value_too_long', 'startedOn');
  if (!Object.hasOwn(STATUSES, status)) throw refuse('unknown_status', 'status');
  if (!Object.hasOwn(REGIMES, regime)) throw refuse('unknown_regime', 'regime');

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
}

const FILES = 'https://dgii.gov.do/app/WebApps/Consultas/RNC';

/** `RNC_CONTRIBUYENTES.zip`: one CSV of six quoted columns, every value whole. The one preferred. */
const contributors: RegistryPublication = {
  code: 'DGII_RNC',
  title: 'RNC_CONTRIBUYENTES.zip',
  url: `${FILES}/RNC_CONTRIBUYENTES.zip`,
  layout: { kind: 'quoted', header: COLUMNS },
  encodings: ['iso-8859-1', 'utf-8'],
  activityWidth: null,
  read: ([taxId, name, activity, startedOn, status, regime]) =>
    read({ taxId, name, activity, startedOn, status, regime }, { taxId: 1, name: 2, activity: 3, startedOn: 4, status: 5, regime: 6 }),
};

/** What follows the activity in the text file: four fields of address left empty, the day, the state and the regime. */
const AFTER_ACTIVITY = 7;

/**
 * `DGII_RNC.zip`: a text of eleven fields between bars, with no header: number, name, trade name,
 * activity cut at thirty letters, four of address left empty, day, state and regime. Names come
 * with runs of spaces the other file does not have.
 *
 * Nothing escapes a bar inside a name, and some seventy names have one: which of the pieces is the
 * name cannot be told, so the first is taken and marked for a person, and the activity is left out.
 *
 * The trade name is not kept: the preferred file does not have it, and a value that came and went
 * with the file read that day would be worse than none.
 */
const listing: RegistryPublication = {
  code: 'DGII_RNC_TXT',
  title: 'DGII_RNC.zip',
  url: `${FILES}/DGII_RNC.zip`,
  layout: { kind: 'separated', separator: '|' },
  encodings: ['iso-8859-1'],
  activityWidth: 30,
  read(fields) {
    const last = fields.length;
    if (last < 4 + AFTER_ACTIVITY) throw new TaxpayerRegistryFormatError('wrong_column_count', { column: last });
    const tidy = (value: string) => value.replace(/\s+/g, ' ').trim();
    const [startedOn, status, regime] = fields.slice(-3).map(tidy);
    const between = fields.slice(1, last - AFTER_ACTIVITY).map(tidy);
    const whole = between.length === 3;
    const row = read(
      { taxId: tidy(fields[0]), name: between[0], activity: whole ? between[2] : '', startedOn, status, regime },
      { taxId: 1, name: 2, activity: 4, startedOn: last - 2, status: last - 1, regime: last },
    );
    return whole ? row : { ...row, sourceName: between.join('|').slice(0, MAX_TEXT), nameInDoubt: true };
  },
};

export const dgiiTaxpayerRegistry: MarketTaxpayerRegistry = {
  authority: 'DGII',
  publication: 'Listado de RNC',
  publishedAt: 'https://dgii.gov.do/herramientas/consultas/Paginas/RNC.aspx',
  files: [contributors, listing],
  readerVersion: 2,
  rulesVersion: 1,
  documentTypes: ['RNC', 'CEDULA'],
  regimes: REGIMES,
};
