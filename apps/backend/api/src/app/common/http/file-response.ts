import { StreamableFile } from '@nestjs/common';
import type { Readable } from 'stream';
import { downloadName } from '../uploads/file-names';
import type { HttpResponse } from './http.types';

/**
 * How the API answers with a file — the only way it does (`file-response.spec.ts` keeps it so).
 *
 * Two kinds of file leave the API:
 *
 * - a **stored** file (`storedFileResponse`): bytes someone sent — a supplier's bill, a mailed
 *   attachment, a document. Its row says what it is: what inspection found or, in a row written
 *   before contents were inspected, what the sender declared — `text/html` for a page sent as
 *   `factura.pdf`. So the row's type is only believed when the type cannot act: otherwise the file
 *   is an anonymous download.
 * - a **generated** file (`generatedFileResponse`, or `generatedStreamResponse` for one too large to
 *   hold whole): bytes the API wrote — an invoice's PDF, its
 *   e-invoice XML, the page it is printed from, a fiscal return, an export. Its type is the
 *   generator's own; it is always saved, never shown in place. Even a page: the client reads it and
 *   prints it from a sandboxed frame of its own, so it is never a page of the API's origin.
 *
 * Both carry the same protections, so neither depends on how a browser reaches it — through the
 * application, which fetches it and hands it on, or by a link opened directly:
 *
 * - `X-Content-Type-Options: nosniff`: the browser keeps to the type given instead of guessing one;
 * - `Content-Security-Policy: default-src 'none'; sandbox`: a file opened directly loads nothing
 *   further, runs nothing, and has no origin to act on;
 * - `Cache-Control: private, no-store` unless the route says otherwise: a company's file is not
 *   kept by a shared cache, nor by the browser once the person has it;
 * - the name in both forms (`contentDisposition`).
 *
 * The route takes the reply in passthrough mode (`@Res({ passthrough: true })`) and returns what
 * these return, so Nest still sends it: interceptors see the response (an access audit is written
 * before the file goes out), and an error before the first byte is an ordinary localized error.
 */

/**
 * The headers of a file response that the client's script must be able to read when it is served
 * from another origin than the API: they go in `Access-Control-Expose-Headers` (`httpCorsOptions`).
 * A browser hides every other header of a cross-origin response from the page's script. Without
 * `Content-Disposition`, a client on another origin cannot read the name the API gave a file, and
 * saves every return, export and template under a name of its own making.
 */
export const FILE_HEADERS_FOR_CLIENTS: readonly string[] = ['Content-Disposition'];

/**
 * How a page asked for a stored file: `preview` to show it beside what it belongs to (a supplier's
 * bill next to its form, a mailed attachment in the inbox), `download` to save it.
 */
export type StoredFilePresentation = 'preview' | 'download';

/**
 * The types a browser shows without running anything of the file: the raster images an `<img>` or
 * a tab draws, and PDF, which the browser renders in a viewer of its own, apart from the page.
 *
 * SVG is not among them — it is a document that can carry script — and neither is HTML, XML or
 * anything else a browser renders as a page of the origin that served it.
 */
const INERT_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'application/pdf']);

/** `mimeType` without its parameters, when a browser shows it without running it; `null` otherwise. */
export function inertType(mimeType: string | null | undefined): string | null {
  const essence = (mimeType ?? '').split(';')[0].trim().toLowerCase();
  return INERT_TYPES.has(essence) ? essence : null;
}

/**
 * A `Content-Disposition` header naming `fileName`, per RFC 6266: an ASCII `filename` for agents that
 * read nothing else, and the exact name in `filename*` (RFC 8187), so a name with accents, quotes or
 * line breaks is carried whole and cannot end the header early or add parameters to it.
 */
export function contentDisposition(kind: 'inline' | 'attachment', fileName: string | null | undefined): string {
  const name = downloadName(fileName);
  // `%` too: some agents percent-decode the plain parameter.
  const fallback = name.replace(/[^\x20-\x7e]|["\\%]/gu, '_');
  const exact = encodeURIComponent(name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${exact}`;
}

export interface FileResponseOptions {
  /**
   * The response's `Cache-Control`; `private, no-store` when not given. A signed link, which names
   * one object that never changes, may be kept until the link expires.
   */
  cacheControl?: string;
}

/** A stored file as a route has it: the bytes from storage, and what its row recorded. */
export interface StoredFileToServe {
  stream: Readable;
  fileSize: number;
  /** The name it is shown and saved under. */
  fileName: string;
  /** The type its row recorded: what inspection found, or — in a row older than inspection — what the sender declared. */
  mimeType: string | null | undefined;
}

/**
 * A stored file, answered so that it cannot act on the API's origin whatever its row says.
 *
 * - `Content-Type`: the recorded type only when it is inert (`inertType`); otherwise
 *   `application/octet-stream`, which no browser renders.
 * - `Content-Disposition`: `inline` only for the preview of an inert type; otherwise `attachment`.
 */
export function storedFileResponse(
  reply: HttpResponse,
  file: StoredFileToServe,
  presentation: StoredFilePresentation,
  options: FileResponseOptions = {},
): StreamableFile {
  const type = inertType(file.mimeType);
  protect(reply, options);
  return new StreamableFile(file.stream, {
    type: type ?? 'application/octet-stream',
    disposition: contentDisposition(presentation === 'preview' && type ? 'inline' : 'attachment', file.fileName),
    length: file.fileSize,
  });
}

/** A file the API wrote itself. */
export interface GeneratedFile {
  /** Its bytes, or its text, sent as UTF-8. */
  body: Buffer | string;
  /** The name it is saved under. */
  fileName: string;
  /** The type its generator wrote, parameters included (`application/xml; charset=utf-8`). */
  contentType: string;
}

/** A generated file, always offered to be saved, as the type its generator wrote. */
export function generatedFileResponse(reply: HttpResponse, file: GeneratedFile, options: FileResponseOptions = {}): StreamableFile {
  const bytes = typeof file.body === 'string' ? Buffer.from(file.body, 'utf8') : file.body;
  protect(reply, options);
  return new StreamableFile(bytes, {
    type: file.contentType,
    disposition: contentDisposition('attachment', file.fileName),
    length: bytes.length,
  });
}

/** A file the API writes while it is being downloaded, because it may be too large to hold whole. */
export interface GeneratedStream {
  stream: Readable;
  fileName: string;
  contentType: string;
}

/** A file written as it is downloaded: the same protections, and no length, which is not known yet. */
export function generatedStreamResponse(reply: HttpResponse, file: GeneratedStream, options: FileResponseOptions = {}): StreamableFile {
  protect(reply, options);
  return new StreamableFile(file.stream, { type: file.contentType, disposition: contentDisposition('attachment', file.fileName) });
}

/**
 * What every file carries. Set on the reply, where it replaces what the application's helmet set
 * for its pages on the way in: a page's policy (`default-src 'self'`) is not a file's.
 */
function protect(reply: HttpResponse, options: FileResponseOptions): void {
  reply
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "default-src 'none'; sandbox")
    .header('Cache-Control', options.cacheControl ?? 'private, no-store');
}
