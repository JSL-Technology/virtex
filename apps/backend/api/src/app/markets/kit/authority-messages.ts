// Market kit — what market packages share. See docs/ARQUITECTURA_MERCADOS.md.

/**
 * The text an authority message is recognised by: accents removed, typographic hyphens and quotes
 * made plain, spaces collapsed, surrounding quotes and spaces dropped — nothing else. Letter case is
 * the pattern's to ignore (`i`).
 *
 * The authorities' own documents print hyphens as typographic ones (U+2010) and quote their
 * messages with «“…”»; the services answer with whatever their developers typed. Both are the same
 * message.
 */
export function comparableAuthorityText(text: string): string {
  return comparable(text).text;
}

/**
 * Whether a pattern recognises an authority's message, and what its named groups read — taken from
 * the message as the authority wrote it, accents and all, not from the text the pattern compared:
 * «validación» is handed to the translation as «validación».
 */
export function readAuthorityMessage(pattern: RegExp, text: string): Record<string, string> | null {
  const { text: compared, origins } = comparable(text);
  const match = withIndices(pattern).exec(compared);
  if (!match) return null;
  const params: Record<string, string> = {};
  for (const [name, span] of Object.entries(match.indices?.groups ?? {})) {
    if (!span || span[1] <= span[0]) continue;
    const value = text.slice(origins[span[0]], origins[span[1] - 1] + lengthAt(text, origins[span[1] - 1])).trim();
    if (value !== '') params[name] = value;
  }
  return params;
}

/** Each pattern once with the `d` flag, which reports where each group matched. */
const INDEXED = new WeakMap<RegExp, RegExp>();
function withIndices(pattern: RegExp): RegExp {
  let indexed = INDEXED.get(pattern);
  if (!indexed) {
    indexed = new RegExp(pattern.source, pattern.flags.replace(/[dgy]/g, '') + 'd');
    INDEXED.set(pattern, indexed);
  }
  return indexed;
}

/** The length of the character that starts at an index: two for a character outside the BMP. */
function lengthAt(text: string, index: number): number {
  return (text.codePointAt(index) ?? 0) > 0xffff ? 2 : 1;
}

/**
 * The comparable text, character by character, with where in the original each of its characters
 * came from — so what a pattern captures is read back from the original.
 */
function comparable(text: string): { text: string; origins: number[] } {
  let out = '';
  const origins: number[] = [];
  for (let index = 0; index < text.length; ) {
    const character = String.fromCodePoint(text.codePointAt(index) ?? 0);
    const plain = character
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\u2010-\u2015\u2212]/g, '-')
      .replace(/[\u201c\u201d\u201e\u00ab\u00bb]/g, '"')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/\s/g, ' ');
    for (const piece of plain) {
      if (piece === ' ' && (out === '' || out.endsWith(' '))) continue;
      out += piece;
      origins.push(index);
    }
    index += character.length;
  }
  // Surrounding quotes and spaces. A closing quote may come before the full stop or after it
  // («“… del detalle”.», «“… del detalle.”»), and is taken for one only where the message opened
  // with a quote: «… child element 'Versión'.» ends with the quote of a word it cites.
  const opening = /^[ ]*(["'][ ]*)*/.exec(out)?.[0] ?? '';
  const lead = opening.length;
  const quoted = /["']/.test(opening);
  const tail = (quoted ? /["' ]*(\.?)["' ]*$/ : /[ ]*()$/).exec(out.slice(lead));
  let body = out.slice(lead, out.length - (tail?.[0].length ?? 0));
  let bodyOrigins = origins.slice(lead, out.length - (tail?.[0].length ?? 0));
  if (tail?.[1]) {
    body += '.';
    bodyOrigins = [...bodyOrigins, origins[out.length - tail[0].length + tail[0].indexOf('.')]];
  }
  return { text: body, origins: bodyOrigins };
}

/** A parameter of a published sentence: `{taxId}` in the sentence, read by this expression. */
export type WordingParameters = Readonly<Record<string, string>>;

const LEADING_ARTICLE = /^(?:el|la|los|las)\s+/i;

/**
 * The expression that recognises a sentence as the authority publishes it, and only that sentence.
 *
 * Written from the published words rather than by hand, so the catalogue reads as the authority's
 * own text and a reviewer compares it with the document line by line. The sentence is matched
 * whole — a message that says more than the published sentence is not this message, and is shown
 * as the authority wrote it rather than translated in part — with what an answer is known to vary
 * on allowed:
 *
 * - accents, case, typographic hyphens and runs of spaces (`comparableAuthorityText`);
 * - a hyphen inside a word (`e-mail`, `email`) and a space beside punctuation;
 * - a leading article («El emisor no existe» and «Emisor no existe»);
 * - the closing full stop.
 *
 * `{name}` in the sentence is a parameter, read by `parameters[name]` (any text where none is
 * given) and handed to the translation under the same name: «… para el emisor: {taxId}».
 */
export function publishedWording(sentence: string, parameters: WordingParameters = {}): RegExp {
  const words = comparableAuthorityText(sentence).replace(/[\s.]+$/, '').replace(LEADING_ARTICLE, '');
  const source = words
    .split(/(\{[a-zA-Z]+\})/)
    .map((part) => {
      const name = /^\{([a-zA-Z]+)\}$/.exec(part)?.[1];
      if (name) return `(?<${name}>${parameters[name] ?? '.+?'})`;
      return escapeWords(part);
    })
    .join('');
  return new RegExp(`^(?:(?:el|la|los|las)\\s+)?${source}\\s*\\.?$`, 'i');
}

/** A literal run of the sentence: its spaces flexible, its hyphens optional, the rest exact. */
function escapeWords(text: string): string {
  return (
    text
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      // A hyphen inside a word may be written or not: «e-mail», «email».
      .replace(/-/g, '-?')
      // Punctuation may stand apart from its word or close up to the next: «XML ,», «correctamente.Con».
      .replace(/ ?(\\\.|[,;:]) ?/g, '\\s*$1\\s*')
      .replace(/ /g, '\\s+')
  );
}
