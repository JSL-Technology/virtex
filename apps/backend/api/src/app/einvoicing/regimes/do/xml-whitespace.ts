import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { declaresDocumentType } from '../xml-scan';

/**
 * The DGII signs and verifies with whitespace NOT preserved.
 *
 * *Descripción Técnica Emisores Electrónicos*, «Firmado de XML»: «Debe realizarse la firma sin la
 * preservación de los espacios preservewhitespace = false». Its reference implementations load the
 * document that way before signing (`XmlDocument.PreserveWhitespace = false` in .NET,
 * `setPreserveWhitespace(false)` in Java, `preserveWhiteSpace = false` in PHP: *Firmado de e-CF*).
 * A verifier that loads like that drops the indentation between elements before canonicalising, so
 * a signature computed over an indented document — the seed the DGII itself serves is indented —
 * never matches.
 *
 * This removes exactly what such a loader drops: comments, and text nodes made only of whitespace
 * that sit between elements (an element with element children). A leaf's own text is never
 * touched, whitespace included, so no value can change.
 *
 * A document that declares a type or an entity is not parsed at all (R-23, `declaresDocumentType`).
 *
 * @throws Error when the input is not well-formed XML, or declares a document type.
 */
export function compactXml(xml: string): string {
  if (declaresDocumentType(xml)) throw new Error('XML declares a document type or an entity: not parsed');
  let failure: string | null = null;
  const doc = new DOMParser({
    errorHandler: {
      // xmldom reports a mismatched or unclosed tag only as a warning, and then repairs it. Signing
      // a repaired document would sign something nobody wrote, so any complaint is fatal; none of
      // the 114 well-formed samples under docs/ raises one.
      warning: (message: string) => (failure ??= message),
      error: (message: string) => (failure ??= message),
      fatalError: (message: string) => (failure ??= message),
    },
  }).parseFromString(xml.replace(/^\uFEFF/, ''), 'text/xml');
  if (failure || !doc?.documentElement || doc.documentElement.nodeName === 'parsererror') {
    throw new Error(`XML mal formado: ${failure ?? 'sin elemento raíz'}`);
  }
  strip(doc as unknown as Node);
  return new XMLSerializer().serializeToString(doc as unknown as Node);
}

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const COMMENT_NODE = 8;

function strip(node: Node): void {
  const children = Array.from(node.childNodes);
  const hasElementChild = children.some((child) => child.nodeType === ELEMENT_NODE);
  for (const child of children) {
    if (child.nodeType === COMMENT_NODE) {
      node.removeChild(child);
    } else if (child.nodeType === TEXT_NODE && (hasElementChild || node.nodeType === 9) && !/\S/.test(child.nodeValue ?? '')) {
      node.removeChild(child);
    } else if (child.nodeType === ELEMENT_NODE) {
      strip(child);
    }
  }
}
