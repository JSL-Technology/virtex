/**
 * What a GS1 2D code (DataMatrix, GS1 QR) or GS1-128 barcode carries, as the till reads it from a
 * scanner (doc 15, V6).
 *
 * A medicine box, a pack of meat or a phone's carton carries more than the product: its GTIN (01),
 * the lot (10), the expiry date (17) and the serial (21). Read whole, one scan fills the line: the
 * product by its GTIN, and the serial of a product sold by serial without asking for it.
 *
 * A scanner sends the code as text. Between a variable-length field and the next it sends the
 * separator GS (ASCII 29), unless it is told not to; it may lead with the symbology identifier
 * (`]d2`, `]Q3`, `]C1`); a person types it in the human-readable form `(01)…(17)…`. All three are
 * read. Without separators a variable-length field runs to the end, which is how labels are
 * printed (fixed fields first) and is the only reading that is not a guess.
 */
export interface Gs1Reading {
  /** The GTIN, as 14 digits (a GTIN-13 carries a leading zero). */
  gtin?: string;
  lot?: string;
  serial?: string;
  /** YYYY-MM-DD. A day of 00 is the month's last day (GS1 §3.4.7). */
  expiry?: string;
  /** YYYY-MM-DD. */
  bestBefore?: string;
  productionDate?: string;
  /** Count of trade items (30). */
  count?: number;
  /** Net weight in kilograms (310n). */
  netWeightKg?: number;
}

const GS = '\u001d';

/** The fixed lengths of the application identifiers the till uses (data only, without the AI). */
const FIXED: Readonly<Record<string, number>> = {
  '00': 18,
  '01': 14,
  '02': 14,
  '11': 6,
  '13': 6,
  '15': 6,
  '17': 6,
};
/** Variable-length identifiers, with their maximum length. */
const VARIABLE: Readonly<Record<string, number>> = { '10': 20, '21': 20, '30': 8, '37': 8 };

/** A six-digit GS1 date (YYMMDD) as an ISO day; the century by GS1's sliding window (§7.12). */
export function gs1Date(yymmdd: string, today: Date = new Date()): string | null {
  if (!/^\d{6}$/.test(yymmdd)) return null;
  const yy = Number(yymmdd.slice(0, 2));
  const month = Number(yymmdd.slice(2, 4));
  let day = Number(yymmdd.slice(4, 6));
  if (month < 1 || month > 12) return null;
  const current = today.getUTCFullYear();
  const centuryNow = Math.floor(current / 100) * 100;
  const diff = yy - (current % 100);
  const year = diff >= 51 ? centuryNow - 100 + yy : diff <= -50 ? centuryNow + 100 + yy : centuryNow + yy;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day === 0) day = last;
  if (day > last) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** What a scanner writes before a code to say which GS1 symbol it read. */
const SYMBOLOGY = /^\](d2|Q3|C1|e0)/;

/**
 * Whether a scanned text looks like a GS1 element string rather than a plain barcode: a symbology
 * identifier of a GS1 symbol, the human-readable form, or a GTIN field followed by more data.
 */
export function looksLikeGs1(code: string): boolean {
  const text = code.trim();
  return SYMBOLOGY.test(text) || /^\(\d{2,4}\)/.test(text) || (/^01\d{14}./.test(text) && text.length > 16);
}

/**
 * The element string's fields, or null when it is not one the till can read (an identifier it
 * does not know before the end, a field too long, a date that does not exist).
 */
export function readGs1ElementString(code: string, today: Date = new Date()): Gs1Reading | null {
  let text = code.trim().replace(SYMBOLOGY, '');
  if (text.startsWith('(')) {
    // Human-readable: each field in parentheses; the parentheses are the separators.
    const parts = [...text.matchAll(/\((\d{2,4})\)([^(]*)/g)];
    if (!parts.length || parts.map((m) => m[0]).join('') !== text) return null;
    text = parts.map(([, ai, data]) => ai + data + (FIXED[ai] === undefined ? GS : '')).join('');
  }
  const reading: Gs1Reading = {};
  let i = 0;
  while (i < text.length) {
    if (text[i] === GS) {
      i++;
      continue;
    }
    const two = text.slice(i, i + 2);
    const four = text.slice(i, i + 4);
    if (FIXED[two] !== undefined) {
      const data = text.slice(i + 2, i + 2 + FIXED[two]);
      if (data.length !== FIXED[two] || !/^\d+$/.test(data)) return null;
      if (!assign(reading, two, data, today)) return null;
      i += 2 + FIXED[two];
      continue;
    }
    if (/^310[0-6]$/.test(four)) {
      const data = text.slice(i + 4, i + 10);
      if (!/^\d{6}$/.test(data)) return null;
      reading.netWeightKg = Number(data) / 10 ** Number(four[3]);
      i += 10;
      continue;
    }
    if (VARIABLE[two] !== undefined) {
      const end = text.indexOf(GS, i + 2);
      const data = text.slice(i + 2, end === -1 ? undefined : end);
      if (!data.length || data.length > VARIABLE[two]) return null;
      if (!assign(reading, two, data, today)) return null;
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    return null;
  }
  return Object.keys(reading).length ? reading : null;
}

function assign(reading: Gs1Reading, ai: string, data: string, today: Date): boolean {
  switch (ai) {
    case '01':
    case '02':
      reading.gtin = data;
      return true;
    case '10':
      reading.lot = data;
      return true;
    case '21':
      reading.serial = data;
      return true;
    case '30':
    case '37':
      if (!/^\d+$/.test(data)) return false;
      reading.count = Number(data);
      return true;
    case '11':
    case '13':
    case '15':
    case '17': {
      const day = gs1Date(data, today);
      if (!day) return false;
      if (ai === '17') reading.expiry = day;
      else if (ai === '15') reading.bestBefore = day;
      else reading.productionDate = day;
      return true;
    }
    default:
      // (00) an SSCC: a logistic unit, not a product; read and ignored.
      return true;
  }
}

/**
 * The codes a product's barcode may be stored as that match a GTIN-14 from a 2D code: the
 * GTIN-14 itself, and the GTIN-13 / UPC-A / GTIN-8 it pads (a shop stores what is printed under the
 * bars, which for a GTIN-13 has no leading zero).
 */
export function gtinCandidates(gtin14: string): string[] {
  const out = [gtin14];
  let trimmed = gtin14;
  while (trimmed.startsWith('0') && trimmed.length > 8) {
    trimmed = trimmed.slice(1);
    if ([13, 12, 8].includes(trimmed.length)) out.push(trimmed);
  }
  return out;
}
