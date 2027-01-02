import { DOMParser } from '@xmldom/xmldom';
import { escapeXmlText } from '../xml-text';
import { declaresDocumentType } from '../xml-scan';

/**
 * The SII's web services, as they are spoken (F-48): Axis services, SOAP 1.1 rpc/encoded, every
 * parameter and every answer an `xsd:string`, with `soapAction=""` (the WSDLs of `CrSeed.jws`,
 * `GetTokenFromSeed.jws`, `QueryEstUp.jws` and `QueryEstDte.jws`). An answer is a string holding a
 * second XML document, `SII:RESPUESTA`, with its header (`ESTADO`, `GLOSA`, …) and its body.
 *
 * Everything the SII answers is read strictly: a document xmldom had to repair, or one that
 * declares a document type or an entity, is not the SII's answer and is refused.
 */
const SOAP_ENV = 'http://schemas.xmlsoap.org/soap/envelope/';

/** A request envelope: the operation in the service's namespace, each parameter an `xsd:string`. */
export function soapRequest(
  namespace: string,
  operation: string,
  params: ReadonlyArray<readonly [string, string]> = [],
): string {
  const body = params
    .map(
      ([name, value]) =>
        `<${name} xsi:type="xsd:string">${escapeXmlText(value)}</${name}>`,
    )
    .join('');
  const call = body
    ? `<m:${operation} xmlns:m="${namespace}">${body}</m:${operation}>`
    : `<m:${operation} xmlns:m="${namespace}"/>`;
  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    `<SOAP-ENV:Envelope xmlns:SOAP-ENV="${SOAP_ENV}" xmlns:SOAP-ENC="http://schemas.xmlsoap.org/soap/encoding/"` +
    ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema"' +
    ' SOAP-ENV:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<SOAP-ENV:Body>${call}</SOAP-ENV:Body></SOAP-ENV:Envelope>`
  );
}

/** What the SII answered could not be read as its answer: a page, a truncated body, a fault. */
export class SiiAnswerUnreadable extends Error {}

/** The string an operation returned (`{operation}Return`), unescaped: itself an XML document. */
export function soapReturn(envelope: string, operation: string): string {
  const doc = strictDocument(envelope);
  const body = descendants(
    doc.documentElement,
    (node) => node.localName === 'Body' && node.namespaceURI === SOAP_ENV,
  )[0];
  if (!body)
    throw new SiiAnswerUnreadable(
      `The answer to ${operation} is not a SOAP envelope.`,
    );
  const fault = descendants(body, (node) => node.localName === 'Fault')[0];
  if (fault) {
    const reason = descendants(
      fault,
      (node) => node.localName === 'faultstring',
    )[0]?.textContent?.trim();
    throw new SiiAnswerUnreadable(
      `SOAP fault from ${operation}: ${reason || 'no faultstring'}`,
    );
  }
  const returned = descendants(
    body,
    (node) => node.localName === `${operation}Return`,
  )[0];
  const text = returned?.textContent ?? '';
  if (!text.trim())
    throw new SiiAnswerUnreadable(
      `The answer to ${operation} carries no ${operation}Return.`,
    );
  return text;
}

/**
 * The SII's `RESPUESTA`: its header fields, by name (the first of each), and its body fields in the
 * order written — a `QueryEstUp` body repeats its counts once per document type.
 */
export interface SiiAnswer {
  header: Readonly<Record<string, string>>;
  body: ReadonlyArray<readonly [string, string]>;
}

export function siiAnswer(xml: string): SiiAnswer {
  const doc = strictDocument(xml);
  const root = doc.documentElement;
  if (root.localName !== 'RESPUESTA')
    throw new SiiAnswerUnreadable(
      `The SII answered ${root.localName}, not RESPUESTA.`,
    );
  const section = (name: string) =>
    children(root).find((child) => child.localName === name);
  return {
    header: fieldsOf(section('RESP_HDR')),
    body: entriesOf(section('RESP_BODY')),
  };
}

/** The first value of a body field, or null. */
export function bodyField(answer: SiiAnswer, name: string): string | null {
  return answer.body.find(([field]) => field === name)?.[1] ?? null;
}

/**
 * The text of an HTTP body, in the charset it says it is in: its `Content-Type`, else its XML
 * declaration, else UTF-8 when it is valid UTF-8 and ISO-8859-1 otherwise — the two the SII writes.
 * A wrong guess would turn an «Ñ» of the SII's words into two characters.
 */
export function decodedBody(
  bytes: Buffer,
  contentType?: string | null,
): string {
  const declared =
    /charset\s*=\s*"?([\w-]+)/i.exec(contentType ?? '')?.[1] ??
    /^\s*<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i.exec(
      bytes.subarray(0, 200).toString('latin1'),
    )?.[1];
  const charset = (declared ?? '').toLowerCase();
  if (
    charset === 'iso-8859-1' ||
    charset === 'latin1' ||
    charset === 'windows-1252'
  )
    return bytes.toString('latin1');
  if (charset === 'utf-8' || charset === 'utf8')
    return new TextDecoder('utf-8').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8: the SII's other encoding, in which every byte is a character.
    return bytes.toString('latin1');
  }
}

/**
 * An XML text read as written, or refused: no DOCTYPE or entity, and nothing xmldom had to repair
 * (it reports a repair as a warning). What the SII answers, and what this product sent it, are read
 * through this alone.
 */
export function strictDocument(xml: string): Document {
  if (declaresDocumentType(xml))
    throw new SiiAnswerUnreadable(
      'The answer declares a document type or an entity.',
    );
  let failure: string | null = null;
  const doc = new DOMParser({
    errorHandler: {
      // xmldom repairs what it cannot read and reports it as a warning: a repaired answer is not the SII's.
      warning: (message: string) => (failure ??= message),
      error: (message: string) => (failure ??= message),
      fatalError: (message: string) => (failure ??= message),
    },
  }).parseFromString(
    xml.replace(/^\uFEFF/, '').trim(),
    'text/xml',
  ) as unknown as Document;
  if (
    failure ||
    !doc?.documentElement ||
    doc.documentElement.nodeName === 'parsererror'
  ) {
    throw new SiiAnswerUnreadable(
      `The answer is not well-formed XML: ${failure ?? 'no root element'}`,
    );
  }
  return doc;
}

function children(node: Element | undefined): Element[] {
  return node
    ? Array.from(node.childNodes).filter(
        (child): child is Element => child.nodeType === 1,
      )
    : [];
}

function descendants(
  node: Element,
  match: (element: Element) => boolean,
): Element[] {
  const found: Element[] = [];
  for (const child of children(node)) {
    if (match(child)) found.push(child);
    found.push(...descendants(child, match));
  }
  return found;
}

function fieldsOf(section: Element | undefined): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [name, value] of entriesOf(section)) fields[name] ??= value;
  return fields;
}

function entriesOf(section: Element | undefined): Array<[string, string]> {
  return children(section).map((child) => [
    child.localName ?? child.nodeName,
    (child.textContent ?? '').trim(),
  ]);
}
