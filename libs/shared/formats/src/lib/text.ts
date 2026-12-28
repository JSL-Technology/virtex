/** A text without its accents: «Peñón» → «Penon». */
export function withoutAccents(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '');
}

/**
 * A text as two are compared when neither capitals, accents nor spacing should tell them apart: what
 * a person types in a search, a heading of a file, a name written twice.
 */
export function comparable(text: string): string {
  return withoutAccents(text).toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * A text made into a name for an address, a file or a code: `separator` between words, and nothing
 * but letters without accents and digits. «Factura Nº 12» → `factura-n-12`. Empty when nothing of it
 * can be written that way.
 */
export function slugOf(text: string, separator: '-' | '_' | '' = '-', maxLength = Number.POSITIVE_INFINITY): string {
  return wordsOf(text).join(separator).slice(0, maxLength).replace(/[-_]$/, '');
}

/** The words of a text in lower case, each written as it is, with its accents: «Café, 500 g» → `café`, `500`, `g`. */
export function wordsAsWritten(text: string): string[] {
  return text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** The words of a text, compared as {@link comparable} does and made of letters without accents and digits. */
export function wordsOf(text: string): string[] {
  return comparable(text).split(/[^a-z0-9]+/).filter(Boolean);
}

/** A code without the spaces people write in it, in capitals: `« de89 3704 »` → `DE893704`. */
export function compact(text: string): string {
  return text.replace(/\s+/g, '').toUpperCase();
}

/**
 * The digits of a number written with the separators people use —space, hyphen, dot, slash,
 * parentheses—, or `null` when there is anything else in it.
 *
 * Taking separators away is not ignoring what is there: a value with a letter is not a badly written
 * number but another value, and dropping the letter made `900123456K` pass for the NIT `900123456`.
 */
export function digitsOf(text: string): string | null {
  return /^[0-9\s.\-/()]+$/.test(text) && /\d/.test(text) ? text.replace(/\D/g, '') : null;
}

/** A text to be looked for as it is inside a regular expression. */
export function escapeRegExp(text: string): string {
  return text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
}

/** Whether a value is a decimal number written as text, the form in which money and quantities travel: `-12.50`. */
export function isDecimalText(value: unknown): value is string {
  return typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value);
}

/** Characters that change how a text is shown without being seen: control ones and the marks that turn its direction. */
export function withoutHiddenCharacters(text: string): string {
  return text.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '');
}
