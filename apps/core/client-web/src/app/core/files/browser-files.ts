import { HttpResponse } from '@angular/common/http';
import { fileNameFromContentDisposition } from './content-disposition';

/**
 * How the client hands a file to the person: saved to their device, or shown in a tab of its own.
 * This is the only way it does so; `one-way-to-files.spec.ts` keeps it that way.
 *
 * A file the client holds is a `Blob`, and the only way to save or show one is an object URL. An
 * object URL belongs to this application's origin. A page or an SVG opened from it would run as
 * part of the application, with its storage and its session. So a file is shown only when it is
 * of a type a browser displays without running anything in it (`inertType`). Any other file is
 * saved. The API serves stored files under the same rule (`storedFileResponse`), so this is the
 * client applying it too, to every file however it got here.
 */

/** A file in the browser's hands, and the name it is saved under. */
export interface DownloadedFile {
  blob: Blob;
  fileName: string;
}

/** The parts of a browser window these functions use; the page's own unless a test hands in one. */
export type FileWindow = Pick<Window, 'document' | 'open' | 'setTimeout'> & {
  URL: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'>;
};

/**
 * The types a tab shows without running anything in the file: the raster images, and PDF, which
 * the browser draws in a viewer of its own. This is the same list the API previews.
 * SVG is left out because it is a document that can carry script.
 */
const INERT_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'application/pdf']);

/**
 * How long an object URL outlives the click that used it. A download starts asynchronously, and
 * Firefox drops one whose URL is revoked under it; a tab loads its file after it has opened.
 */
export const OBJECT_URL_LIFETIME_MS = 60_000;

/** A file name longer than this is cut. */
const MAX_FILE_NAME_LENGTH = 255;

/** `type` without its parameters when a tab shows it without running it; `null` otherwise. */
export function inertType(type: string | null | undefined): string | null {
  const essence = (type ?? '').split(';')[0].trim().toLowerCase();
  return INERT_TYPES.has(essence) ? essence : null;
}

/**
 * A name the browser can save a file under. It is the whole name, with:
 * - its separators made plain: `2026/0001.pdf` becomes `2026_0001.pdf`;
 * - its accents written one way;
 * - no control characters, and no bidirectional controls, which would make
 *   `factura<U+202E>fdp.exe` read as `facturaexe.pdf`;
 * - no more than 255 characters.
 * This is the same rule the API names its files by.
 */
export function safeFileName(name: string | null | undefined, fallback = 'file'): string {
  const cleaned = (name ?? '')
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, '')
    .replace(/[\\/]/g, '_')
    .trim();
  const limited = Array.from(cleaned).slice(0, MAX_FILE_NAME_LENGTH).join('');
  return limited === '' || limited === '.' || limited === '..' ? fallback : limited;
}

/**
 * A file the API sent. It is named by its `Content-Disposition`, because what a file is called is
 * the API's decision. `fallback` is used only when the response names nothing.
 */
export function fileFromResponse(response: HttpResponse<Blob>, fallback: string): DownloadedFile {
  return {
    blob: response.body ?? new Blob(),
    fileName: fileNameFromContentDisposition(response.headers.get('Content-Disposition')) ?? fallback,
  };
}

/** Save a file to the person's device, under its name. */
export function saveFile(file: DownloadedFile, view: FileWindow = window): void {
  const url = view.URL.createObjectURL(file.blob);
  const link = view.document.createElement('a');
  link.href = url;
  link.download = safeFileName(file.fileName);
  link.rel = 'noopener';
  link.hidden = true;
  // In the document while it is clicked: not every browser follows a link that is not.
  view.document.body.appendChild(link);
  link.click();
  link.remove();
  view.setTimeout(() => view.URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
}

/**
 * What became of a file asked to be shown:
 * - `shown`: it opened in a tab of its own;
 * - `saved`: it is not of a type that can be shown, so it was saved, which is the expected
 *   outcome for a spreadsheet or a ZIP file;
 * - `saved_instead`: it could have been shown, but the browser refused the tab, so it was saved.
 *   The caller should say so, because the person asked to see it.
 */
export type FileDelivery = 'shown' | 'saved' | 'saved_instead';

/**
 * Show a file in a tab of its own when it is of a type a browser shows without running it; save
 * it otherwise.
 *
 * The blob's own type decides, because that is the type the tab would render it as. A file whose
 * record says `application/pdf` but which arrived as anything else is saved. The tab receives the
 * bare inert type, with no parameters, and has no way back to this page (`opener`).
 *
 * The tab opens after the file has arrived, not on the click itself, so a pop-up blocker may
 * refuse it. The file is then saved, so the person still gets it.
 */
export function showFile(file: DownloadedFile, view: FileWindow = window): FileDelivery {
  const type = inertType(file.blob.type);
  if (!type) {
    saveFile(file, view);
    return 'saved';
  }
  const url = view.URL.createObjectURL(file.blob.type === type ? file.blob : new Blob([file.blob], { type }));
  const tab = view.open(url, '_blank');
  if (!tab) {
    view.URL.revokeObjectURL(url);
    saveFile(file, view);
    return 'saved_instead';
  }
  tab.opener = null;
  view.setTimeout(() => view.URL.revokeObjectURL(url), OBJECT_URL_LIFETIME_MS);
  return 'shown';
}
