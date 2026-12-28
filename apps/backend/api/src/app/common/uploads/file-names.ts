import { MAX_FILE_NAME_LENGTH } from '@virtex/shared/formats';

/**
 * `name` with the extension of what the file is: `factura.PDF` → `factura.pdf`, and `foto.png`
 * holding a JPEG → `foto.jpg`. The sender's extension is a label, and a label that disagrees with
 * the bytes is how a page gets opened as a document.
 */
export function withExtension(name: string, extension: string): string {
  const base = name.replace(/\.[A-Za-z0-9]{1,10}$/, '') || 'file';
  return `${Array.from(base).slice(0, MAX_FILE_NAME_LENGTH - 1 - extension.length).join('')}.${extension}`;
}
