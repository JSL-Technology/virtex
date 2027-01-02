/**
 * Linear scans of XML text that comes from outside: a caller's signed seed or a supplier's e-CF in
 * the Dominican regime, an authorisation of folios the SII issued in the Chilean one. Shared by the
 * regimes rather than kept in one of them, since every regime that reads XML it did not write needs
 * the same guarantees.
 *
 * The callers only need the text of a known element or to drop the prolog and the comments. A
 * regular expression with a lazy body between two tags can backtrack on crafted input (CodeQL
 * js/polynomial-redos). These helpers use `indexOf` only, so each character is visited a bounded
 * number of times.
 */

const WORD = /[\w-]/;

/** Index of the `<` that opens the tag whose name ends at `nameStart`, or -1. */
function tagStart(xml: string, nameStart: number, closing: boolean): number {
  let at = nameStart - 1;
  if (xml[at] === ':') {
    at -= 1;
    const prefixEnd = at;
    while (at >= 0 && WORD.test(xml[at])) at -= 1;
    if (at === prefixEnd) return -1;
  }
  if (closing) {
    if (xml[at] !== '/') return -1;
    at -= 1;
  }
  return xml[at] === '<' ? at : -1;
}

/** The next `<local>` or `<prefix:local>` (closing when asked) at or after `from`. */
function findTag(xml: string, local: string, from: number, closing: boolean): { start: number; end: number } | null {
  const needle = `${local}>`;
  for (let at = xml.indexOf(needle, from); at !== -1; at = xml.indexOf(needle, at + needle.length)) {
    const start = tagStart(xml, at, closing);
    if (start !== -1) return { start, end: at + needle.length };
  }
  return null;
}

/** The text inside every element with this local name, under any namespace prefix, in order. */
export function elementTexts(xml: string, local: string): string[] {
  const texts: string[] = [];
  let from = 0;
  for (;;) {
    const open = findTag(xml, local, from, false);
    if (!open) return texts;
    const close = findTag(xml, local, open.end, true);
    if (!close) return texts;
    texts.push(xml.slice(open.end, close.start));
    from = close.end;
  }
}

/**
 * The text of the first element with this local name that holds text alone, as its author wrote it:
 * the entities XML predefines and its character references read back. Null when it is absent, empty
 * or holds other elements.
 */
export function readText(xml: string, local: string): string | null {
  const raw = elementTexts(xml, local)[0];
  if (raw === undefined || raw.includes('<')) return null;
  const text = raw.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(lt|gt|quot|apos|amp));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
    if (name) return ENTITIES[name.toLowerCase()];
    const code = decimal ? Number(decimal) : parseInt(hex as string, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
  return text.trim() || null;
}

const ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** The text with a leading byte-order mark and XML declaration removed, and leading space trimmed. */
export function withoutProlog(xml: string): string {
  let text = xml.startsWith('\uFEFF') ? xml.slice(1) : xml;
  if (text.startsWith('<?xml')) {
    const end = text.indexOf('?>');
    text = end === -1 ? '' : text.slice(end + 2);
  }
  return text.trimStart();
}

/**
 * The text with every `<!-- … -->` comment removed; an unterminated comment drops the rest. Repeated
 * until nothing changes, so that removing one comment cannot leave a new `<!--` behind.
 */
export function withoutComments(xml: string): string {
  let text = xml;
  for (let next = stripComments(text); next !== text; next = stripComments(text)) text = next;
  return text;
}

function stripComments(xml: string): string {
  let out = '';
  let from = 0;
  for (let open = xml.indexOf('<!--'); open !== -1; open = xml.indexOf('<!--', from)) {
    out += xml.slice(from, open);
    const close = xml.indexOf('-->', open + 4);
    if (close === -1) return out;
    from = close + 3;
  }
  return out + xml.slice(from);
}

/**
 * Whether the text declares a document type or an entity, anywhere in it (R-23).
 *
 * No document of the DGII's exchange declares one: its schemas define every e-CF, acuse, approval
 * and seed; nor does the SII's authorisation of folios. A declaration is how an XML document gets a parser to expand entities without bound
 * («billion laughs») or to read files and addresses on the reader's side (XXE). Three parsers read
 * the XML that reaches this application from outside — xmldom, xml-crypto through it, and libxml2
 * for the schema — each with defaults of its own; a document that declares a type is refused before
 * any of them sees it, rather than trusting all three. A linear scan, like the rest of this file.
 */
export function declaresDocumentType(xml: string): boolean {
  return /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml);
}
