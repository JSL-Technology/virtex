/**
 * The DGII's character rule for the text of a document it receives.
 *
 * *Descripción Técnica Emisores Electrónicos*, «Restricciones de Contenido y/o Caracteres en los
 * XML» (updated 03-04-2025): in an ALFANUM value, `"` `'` `<` `>` `&` `©` `€` and `®` must not
 * appear as themselves and are written as their standard references. A serializer already writes
 * `<`, `>` and `&` as `&lt;`, `&gt;` and `&amp;`; the other five are written here.
 *
 * - `"` and `'` become `&quot;` and `&apos;`, two of the five entities XML itself predefines.
 * - `©`, `€` and `®` become the decimal references `&#169;`, `&#8364;` and `&#174;` from the same
 *   table. The named forms it also lists (`&copy;`, `&euro;`, `&reg;`) are HTML entities: XML
 *   declares none of them, and a document carrying one is not well formed for a parser without a
 *   DTD.
 *
 * Only the text between tags changes. A tag, together with its quoted attribute values, the XML
 * declaration included, is copied as it is. A reference is the same character to a parser, and
 * canonicalisation (C14N) writes the character back, so a signature over the document still
 * verifies and its digest does not change.
 */
const REFERENCES: Record<string, string> = {
  '"': '&quot;',
  "'": '&apos;',
  '©': '&#169;',
  '€': '&#8364;',
  '®': '&#174;',
};

/** A tag, processing instruction, comment or CDATA section: everything up to its closing `>`, quoted values included. */
const MARKUP = /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<(?:[^>"']|"[^"]*"|'[^']*')*>/g;

export function withDgiiCharacterReferences(xml: string): string {
  let out = '';
  let last = 0;
  for (const match of xml.matchAll(MARKUP)) {
    out += referenced(xml.slice(last, match.index)) + match[0];
    last = match.index + match[0].length;
  }
  return out + referenced(xml.slice(last));
}

function referenced(text: string): string {
  return text.replace(/["'©€®]/g, (ch) => REFERENCES[ch]);
}
