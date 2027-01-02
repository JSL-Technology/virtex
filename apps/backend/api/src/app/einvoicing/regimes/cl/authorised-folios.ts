import * as crypto from 'node:crypto';
import { DOMParser } from '@xmldom/xmldom';
import { BadRequestError } from '../../../i18n/localized.exception';
import { declaresDocumentType } from '../xml-scan';
import type { RangeSecretCheck } from '../range-secret';
import { siiRut } from './sii-rut';

/**
 * The SII's authorisation of folios — the `AUTORIZACION` file it delivers with every range — read
 * once, whole, and checked (F-47).
 *
 * *Instructivo Emisión DTE*, Anexo 1, «Código de Autorización de Folios»: the file holds three
 * things, in this order — the CAF itself (`<CAF version="1.0">`: the data `DA` the SII signed, and
 * its signature `FRMA`), the private key the SII generated for the range (`RSASK`), and that key's
 * public half (`RSAPUBK`). The CAF travels inside every timbre, «tal como fue entregado por el SII,
 * sin ningún tipo de modificaciones»; the private key seals the timbre and must never travel.
 *
 * It was read with three lazy regular expressions over text a person pasted, each taking the
 * first match it found: the key from `<RSASK>`, the date from `<FA>`, and nothing at all from the
 * CAF, which the timbre did not carry. Nothing checked that the file was the company's, for the
 * range it was registered as, or for that document type, nor that its key was the one its `DA`
 * names — so a CAF of another range, pasted by mistake, sealed every document of this one with a
 * key the SII would not verify.
 *
 * What is checked, and what is not:
 *
 * - the file is well-formed XML without a document type (R-23), one `AUTORIZACION` with one `CAF`;
 * - the `DA` names an issuer, a type, a range and a date, and an RSA public key (`RSAPK`: the SII
 *   issues only SHA1withRSA keys, Instructivo A.1.2), and the `FRMA` is SHA1withRSA;
 * - `RSASK` is a private RSA key whose public half is the `RSAPK` of the `DA`;
 * - the text was not decoded with the wrong character set (a U+FFFD where the file had a Latin-1
 *   character): the timbre would carry a CAF that differs from the SII's.
 *
 * The SII's own signature over `DA` (`FRMA`, by the key `IDK` names) is verified by the SII, which
 * does not publish those keys; that limitation is documented in F-47.
 */
export interface AuthorisedFolios {
  /**
   * `<CAF version="1.0">…</CAF>` as the SII delivered it, without the whitespace between its tags:
   * what the timbre carries. Removing only that is what the Instructivo prescribes for the digest
   * («se eliminan los caracteres de fin de línea y los blancos y/o tab entre TAGS»), and it leaves the
   * text of every element — the key's modulus included — as delivered.
   */
  readonly caf: string;
  /** `RE`: the issuer's RUT, `12345678-9`. */
  readonly issuerRut: string;
  /** `TD`: the document type the folios are for. */
  readonly documentType: string;
  /** `RNG`: the first and last folio authorised. */
  readonly from: number;
  readonly to: number;
  /** `FA`: the day the SII authorised the range, `YYYY-MM-DD`. */
  readonly authorisedOn: string;
  /** `RSASK`: the key that seals the timbre, PEM. It never leaves this process. */
  readonly privateKeyPem: string;
}

/** What a range registered as this authorisation must be: the company's, for its type and numbers. */
export interface AuthorisedRange {
  issuerRut: string;
  documentType: string;
  from: number;
  to: number;
}

const ELEMENT_NODE = 1;

/**
 * The authorisation the text holds, checked.
 *
 * @throws BadRequestError naming what is wrong with the file, never a generic «invalid».
 */
export function readAuthorisedFolios(text: string): AuthorisedFolios {
  const xml = text.replace(/^\uFEFF/, '').trim();
  if (declaresDocumentType(xml))
    throw new BadRequestError('einvoicing.cl.caf_malformed');
  if (xml.includes('\uFFFD'))
    throw new BadRequestError('einvoicing.cl.caf_misread_encoding');

  const root = strictDocument(xml).documentElement;
  if (root.nodeName !== 'AUTORIZACION')
    throw new BadRequestError('einvoicing.cl.caf_not_an_authorisation');
  const caf = onlyChild(root, 'CAF');
  if (caf.getAttribute('version') !== '1.0')
    throw new BadRequestError('einvoicing.cl.caf_part_missing', {
      part: 'CAF version="1.0"',
    });
  const da = onlyChild(caf, 'DA');
  const frma = onlyChild(caf, 'FRMA');
  if (frma.getAttribute('algoritmo') !== 'SHA1withRSA')
    throw new BadRequestError('einvoicing.cl.caf_part_missing', {
      part: 'FRMA algoritmo="SHA1withRSA"',
    });
  if (!textOf(frma))
    throw new BadRequestError('einvoicing.cl.caf_part_missing', {
      part: 'FRMA',
    });

  const issuerRut = siiRut(requiredText(da, 'RE'));
  if (!issuerRut)
    throw new BadRequestError('einvoicing.cl.caf_part_missing', { part: 'RE' });
  const documentType = requiredText(da, 'TD');
  const range = onlyChild(da, 'RNG');
  const from = folio(requiredText(range, 'D'), 'RNG/D');
  const to = folio(requiredText(range, 'H'), 'RNG/H');
  if (from > to)
    throw new BadRequestError('einvoicing.cl.caf_part_missing', {
      part: 'RNG',
    });
  const authorisedOn = requiredText(da, 'FA');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(authorisedOn))
    throw new BadRequestError('einvoicing.cl.caf_part_missing', { part: 'FA' });
  requiredText(da, 'RS');
  requiredText(da, 'IDK');
  const publicKey = onlyChild(da, 'RSAPK');
  const modulus = base64Integer(requiredText(publicKey, 'M'), 'RSAPK/M');
  const exponent = base64Integer(requiredText(publicKey, 'E'), 'RSAPK/E');

  const privateKeyPem = requiredText(root, 'RSASK');
  if (!sameKey(privateKeyPem, modulus, exponent))
    throw new BadRequestError('einvoicing.cl.caf_keys_do_not_match');

  return {
    caf: cafElementOf(xml),
    issuerRut,
    documentType,
    from,
    to,
    authorisedOn,
    privateKeyPem,
  };
}

/**
 * Whether the authorisation is the one a range claims to be: the company's RUT, the range's type,
 * and exactly its folios. Asked when the range is registered and again when a folio is sealed.
 *
 * @throws BadRequestError naming the first thing that differs.
 */
export function assertAuthorises(
  folios: Omit<AuthorisedFolios, 'privateKeyPem' | 'caf' | 'authorisedOn'>,
  range: AuthorisedRange,
): void {
  if (folios.issuerRut !== siiRut(range.issuerRut)) {
    throw new BadRequestError('einvoicing.cl.caf_not_for_company', {
      rut: folios.issuerRut,
      company: range.issuerRut,
    });
  }
  if (folios.documentType !== range.documentType) {
    throw new BadRequestError('einvoicing.cl.caf_not_for_type', {
      type: folios.documentType,
      range: range.documentType,
    });
  }
  if (folios.from !== range.from || folios.to !== range.to) {
    throw new BadRequestError('einvoicing.cl.caf_range_differs', {
      from: folios.from,
      to: folios.to,
      rangeFrom: range.from,
      rangeTo: range.to,
    });
  }
}

/**
 * The SII's file as a range's secret (F-47): read whole and checked — well-formed, its key the one
 * its CAF names, and the company's, for this type and exactly these folios. The file is kept as it
 * was delivered: the timbre carries its CAF «tal como fue entregado».
 */
export const checkAuthorisedFolios: RangeSecretCheck = (secret, subject) => {
  if (!subject.companyTaxId)
    throw new BadRequestError('einvoicing.cl.organization_has_no_rut_sii_does');
  assertAuthorises(readAuthorisedFolios(secret), {
    issuerRut: subject.companyTaxId,
    documentType: subject.documentType,
    from: subject.from,
    to: subject.to,
  });
  return secret;
};

/** The document, or a refusal: xmldom repairs what it cannot read, and a repaired CAF is not the SII's. */
function strictDocument(xml: string): Document {
  let failed = false;
  const doc = new DOMParser({
    errorHandler: {
      warning: () => (failed = true),
      error: () => (failed = true),
      fatalError: () => (failed = true),
    },
  }).parseFromString(xml, 'text/xml') as unknown as Document;
  if (
    failed ||
    !doc?.documentElement ||
    doc.documentElement.nodeName === 'parsererror'
  ) {
    throw new BadRequestError('einvoicing.cl.caf_malformed');
  }
  return doc;
}

function childElements(parent: Element, name: string): Element[] {
  return Array.from(parent.childNodes).filter(
    (node): node is Element =>
      node.nodeType === ELEMENT_NODE && node.nodeName === name,
  );
}

function onlyChild(parent: Element, name: string): Element {
  const found = childElements(parent, name);
  if (found.length !== 1)
    throw new BadRequestError('einvoicing.cl.caf_part_missing', { part: name });
  return found[0];
}

function textOf(element: Element): string {
  return (element.textContent ?? '').trim();
}

function requiredText(parent: Element, name: string): string {
  const text = textOf(onlyChild(parent, name));
  if (!text)
    throw new BadRequestError('einvoicing.cl.caf_part_missing', { part: name });
  return text;
}

function folio(text: string, part: string): number {
  if (!/^\d{1,10}$/.test(text))
    throw new BadRequestError('einvoicing.cl.caf_part_missing', { part });
  return Number(text);
}

/** A big-endian unsigned integer in base64, without the leading zero bytes. */
function base64Integer(text: string, part: string): Buffer {
  const compact = text.replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact))
    throw new BadRequestError('einvoicing.cl.caf_part_missing', { part });
  return withoutLeadingZeros(Buffer.from(compact, 'base64'));
}

function withoutLeadingZeros(bytes: Buffer): Buffer {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start += 1;
  return bytes.subarray(start);
}

/** Whether the PEM is a private RSA key whose public half has this modulus and exponent. */
function sameKey(
  privateKeyPem: string,
  modulus: Buffer,
  exponent: Buffer,
): boolean {
  let jwk: crypto.JsonWebKey;
  try {
    const key = crypto.createPrivateKey(privateKeyPem);
    if (key.asymmetricKeyType !== 'rsa') return false;
    jwk = crypto.createPublicKey(key).export({ format: 'jwk' });
  } catch {
    // Not a key at all is the same answer as another key: this file's RSASK does not seal its CAF.
    return false;
  }
  const n = withoutLeadingZeros(Buffer.from(jwk.n ?? '', 'base64url'));
  const e = withoutLeadingZeros(Buffer.from(jwk.e ?? '', 'base64url'));
  return n.equals(modulus) && e.equals(exponent);
}

/**
 * The `<CAF …>…</CAF>` element as the text has it, without the whitespace between its tags. The
 * document was already parsed strictly with exactly one `CAF`, which holds no other `CAF`, so the
 * first opening and the first closing after it are that element.
 */
function cafElementOf(xml: string): string {
  let open = xml.indexOf('<CAF');
  while (open !== -1 && !/[\s>]/.test(xml[open + 4] ?? ''))
    open = xml.indexOf('<CAF', open + 4);
  const close = open === -1 ? -1 : xml.indexOf('</CAF>', open);
  if (open === -1 || close === -1)
    throw new BadRequestError('einvoicing.cl.caf_part_missing', {
      part: 'CAF',
    });
  return xml.slice(open, close + '</CAF>'.length).replace(/>\s+</g, '><');
}
