/**
 * The XML of a comprobante, written and canonicalised without a DOM.
 *
 * Every e-CF is a tree of elements with text at its leaves: no attributes, no namespaces, no
 * comments. That is what makes this small enough to run in a till and to be checked by eye. It
 * writes what the `xmlbuilder` package wrote before it, byte for byte (proved in the API's
 * `ecf-shared-builder.spec`).
 */

/** Characters XML 1.0 has no way to carry (https://www.w3.org/TR/xml/#charsets). */
// eslint-disable-next-line no-control-regex -- exactly those characters are what is looked for
const NOT_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** A value XML cannot carry, in an element whose content must not be altered (an identifier). */
export class XmlCharacterError extends Error {
  constructor(public readonly element: string) {
    super(`${element} holds a character XML cannot carry`);
    this.name = 'XmlCharacterError';
  }
}

/**
 * Free text as a document can carry it: without the invisible control characters a pasted
 * description brings (nobody can read them, and they stopped the sale with an internal error), and
 * with the line ends every XML parser reads back, so a signature is over what the reader will see.
 */
export function xmlText(value: string): string {
  return value.replace(/\r\n?/g, '\n').replace(NOT_XML, '');
}

function escaped(value: unknown, element: string): string {
  const text = String(value);
  if (text.search(NOT_XML) !== -1) throw new XmlCharacterError(element);
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;');
}

function element(name: string, value: unknown): string {
  if (Array.isArray(value)) return value.map((entry) => element(name, entry)).join('');
  const content =
    value !== null && typeof value === 'object'
      ? Object.entries(value).map(([child, childValue]) => element(child, childValue)).join('')
      : escaped(value ?? '', name);
  return content === '' ? `<${name}/>` : `<${name}>${content}</${name}>`;
}

/** The document, on one line: the DGII signs and verifies with whitespace not preserved. */
export function serializeXml(root: string, tree: Record<string, unknown>): string {
  return `<?xml version="1.0" encoding="UTF-8"?>${element(root, tree)}`;
}

/**
 * The inclusive canonical form (REC-xml-c14n-20010315) of a document {@link serializeXml} wrote:
 * no declaration, and an empty element as a start and an end tag. With no attributes, namespaces,
 * comments or references of its own to rewrite, nothing else in it can differ.
 */
export function canonicalXml(xml: string): string {
  return xml.replace(/^<\?xml[^>]*\?>/, '').replace(/<([A-Za-z]\w*)\/>/g, '<$1></$1>');
}

/** The text of the first `<name>` element of a document, or null. */
export function tagOf(xml: string, name: string): string | null {
  return new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? null;
}
