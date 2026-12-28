import { withoutHiddenCharacters } from './text';

/** A file name longer than this is cut: a column holds it, and a person still recognises it. */
export const MAX_FILE_NAME_LENGTH = 255;

/**
 * A name a file can be shown, stored and saved under: its accents written one way, no characters that
 * are not seen —the ones that turn the direction of a text make `factura<U+202E>fdp.exe` read as
 * `facturaexe.pdf`— and no longer than a column holds.
 *
 * What it does with a separator depends on whose name it is:
 * - `whole`: the product composed it, and `2026/0001.pdf` is saved as `2026_0001.pdf`, which a browser
 *   would do anyway, each in its own way;
 * - `last`: it is what the sender's browser called the file, and one of another age sent
 *   `C:\fakepath\factura.pdf`: only the end of it is a name.
 */
export function fileNameOf(raw: string | null | undefined, keep: 'whole' | 'last' = 'whole', nameless = 'file'): string {
  const text = raw ?? '';
  const name = keep === 'last' ? (text.split(/[\\/]/).at(-1) ?? '') : text.replace(/[\\/]/g, '_');
  const cut = Array.from(withoutHiddenCharacters(name.normalize('NFC')).trim()).slice(0, MAX_FILE_NAME_LENGTH).join('');
  return cut === '' || cut === '.' || cut === '..' ? nameless : cut;
}
