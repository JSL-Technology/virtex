/** Árboles de ejemplo para las pruebas de los verificadores. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Escribe `files` (ruta → texto) en un directorio temporal que se borra al terminar la prueba. */
export function tree(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'verify-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeTree(root, files);
  return root;
}

export function writeTree(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
