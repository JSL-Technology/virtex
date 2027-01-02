import { randomBytes } from 'node:crypto';
import { siiRutParts as rutParts } from './sii-rut';
import { SiiAnswerUnreadable, strictDocument } from './sii-soap';

/**
 * `DTEUpload`: an `EnvioDTE` sent to the SII as a browser would send a file (SII, *Envío automático
 * de DTE*, v1.3, chapter 2 and annexes 3 and 4).
 *
 * A `multipart/form-data` POST with, in this order, `rutSender` and `dvSender` (the person whose
 * certificate signed the envío and obtained the token), `rutCompany` and `dvCompany` (the issuer),
 * and `archivo`, the envío itself as `text/xml`: its ISO-8859-1 bytes, exactly as signed. The token
 * goes as the cookie `TOKEN`, and the user agent names `PROG 1.0`, which is what makes the SII
 * answer with the XML `RECEPCIONDTE` instead of a page for a person.
 *
 * The body is written here rather than by a form library because the manual is exact about it —
 * CRLF line ends, the boundary's dashes, the part order — and its annex 4 lists those very details
 * as the usual causes of a refused upload.
 */
export interface SiiUploadForm {
  /** The RUT of the person who signed (`RutEnvia` of the carátula). */
  senderRut: string;
  /** The issuer's RUT (`RutEmisor`). */
  companyRut: string;
  fileName: string;
  /** The envío's bytes, as signed. */
  document: Buffer;
}

export interface SiiUploadRequest {
  body: Buffer;
  contentType: string;
}

const CRLF = '\r\n';

export function uploadRequest(
  form: SiiUploadForm,
  boundary = newBoundary(),
): SiiUploadRequest {
  const [rutSender, dvSender] = rutParts(form.senderRut);
  const [rutCompany, dvCompany] = rutParts(form.companyRut);
  if (!/^[\w.-]{1,100}$/.test(form.fileName))
    throw new Error(`Not a file name the upload can carry: ${form.fileName}`);
  // A boundary that appears in the document would cut it: chosen again until it does not.
  if (form.document.includes(boundary))
    return uploadRequest(form, newBoundary());
  const field = (name: string, value: string) =>
    `--${boundary}${CRLF}Content-Disposition: form-data; name="${name}"${CRLF}${CRLF}${value}${CRLF}`;
  const head =
    field('rutSender', rutSender) +
    field('dvSender', dvSender) +
    field('rutCompany', rutCompany) +
    field('dvCompany', dvCompany) +
    `--${boundary}${CRLF}Content-Disposition: form-data; name="archivo"; filename="${form.fileName}"${CRLF}` +
    `Content-Type: text/xml${CRLF}${CRLF}`;
  const tail = `${CRLF}--${boundary}--${CRLF}`;
  return {
    body: Buffer.concat([
      Buffer.from(head, 'latin1'),
      form.document,
      Buffer.from(tail, 'latin1'),
    ]),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

function newBoundary(): string {
  return `----VirtexSii${randomBytes(16).toString('hex')}`;
}

/**
 * The bytes of an envío, ISO-8859-1 as it declares and as its signatures were computed over. Every
 * character of the DTE was checked to exist there when it was built; a character that does not would
 * be written as another by `Buffer.from(…, 'latin1')`, silently, so it is refused here instead.
 */
export function latin1Bytes(text: string): Buffer {
  const outside = /[^\u0000-\u00ff]/u.exec(text);
  if (outside) {
    throw new Error(
      `The envío holds a character ISO-8859-1 does not have (U+${outside[0].codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0')}).`,
    );
  }
  return Buffer.from(text, 'latin1');
}

/**
 * The SII's receipt of an upload (`RECEPCIONDTE`): its `STATUS`, the envío's `TRACKID` when it was
 * received, and the `DETAIL/ERROR` lines that say why when it was not (a schema error, STATUS 7).
 *
 * The states (chapter 2.1): 0 received; 1 the sender may not send; 2 the file's size; 3 the file was
 * cut; 5 not authenticated; 6 the company may not send; 7 the schema; 8 the signature; 9 the system
 * is blocked; any other, an internal error.
 */
export interface SiiReception {
  status: number;
  trackId: string | null;
  errors: string[];
  timestamp: string | null;
}

export function readReception(xml: string): SiiReception {
  const root = strictDocument(xml).documentElement;
  if (root.localName !== 'RECEPCIONDTE') {
    throw new SiiAnswerUnreadable(
      `The SII did not answer the upload with RECEPCIONDTE, but ${root.localName}.`,
    );
  }
  const text = (name: string) => {
    const element = Array.from(root.getElementsByTagName(name))[0];
    const value = element?.textContent?.trim();
    return value ? value : null;
  };
  const status = text('STATUS');
  if (status === null || !/^-?\d+$/.test(status))
    throw new SiiAnswerUnreadable('The receipt carries no STATUS.');
  const trackId = text('TRACKID');
  return {
    status: Number(status),
    trackId: trackId && /^\d{1,15}$/.test(trackId) ? trackId : null,
    errors: Array.from(root.getElementsByTagName('ERROR'))
      .map((error) => (error.textContent ?? '').trim())
      .filter(Boolean),
    timestamp: text('TIMESTAMP'),
  };
}
