/**
 * The names files are shown and stored under. Never a path: storage keys are generated
 * (`object-keys.ts`), so a name only ever labels a file.
 */

/** A file name longer than this is cut: a column holds it, a person still recognises it. */
export const MAX_FILE_NAME_LENGTH = 255;

/**
 * `text` without what never belongs in a name shown to a person: control characters (C0, DEL and
 * C1), and the bidirectional controls that make a name read in an order other than its own
 * (U+202E turns `factura<U+202E>fdp.exe` into what looks like `facturaexe.pdf`).
 */
export function withoutControls(text: string): string {
  return text.replace(/[\p{Cc}\p{Bidi_Control}]/gu, '');
}

/**
 * The name the sender gave a file, made safe to show and to store: only the last path segment (a
 * browser of another age sent `C:\fakepath\…`), its accents written one way, without controls
 * (`withoutControls`), and no longer than a column holds.
 */
export function safeFileName(raw: string | undefined): string {
  const lastSegment = (raw ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = withoutControls(lastSegment.normalize('NFC')).trim();
  const limited = Array.from(cleaned).slice(0, MAX_FILE_NAME_LENGTH).join('');
  return limited === '' || limited === '.' || limited === '..' ? 'file' : limited;
}

/**
 * The name a file is offered under to be saved: the whole name, with its separators made plain
 * (`2026/0001.pdf` → `2026_0001.pdf`, which a browser would do anyway, each in its own way), its
 * accents written one way, without controls, and no longer than a column holds.
 *
 * Not `safeFileName`, which keeps only the last segment: right for what a sender's browser called a
 * file, wrong for a name the API composed — an invoice numbered `2026/0001` would be saved as `0001`.
 */
export function downloadName(raw: string | null | undefined): string {
  const cleaned = withoutControls((raw ?? '').normalize('NFC')).replace(/[\\/]/g, '_').trim();
  const limited = Array.from(cleaned).slice(0, MAX_FILE_NAME_LENGTH).join('');
  return limited === '' || limited === '.' || limited === '..' ? 'file' : limited;
}

/**
 * `name` with the extension of what the file is: `factura.PDF` → `factura.pdf`, and `foto.png`
 * holding a JPEG → `foto.jpg`. The sender's extension is a label, and a label that disagrees with
 * the bytes is how a page gets opened as a document.
 */
export function withExtension(name: string, extension: string): string {
  const base = name.replace(/\.[A-Za-z0-9]{1,10}$/, '') || 'file';
  return `${Array.from(base).slice(0, MAX_FILE_NAME_LENGTH - 1 - extension.length).join('')}.${extension}`;
}
