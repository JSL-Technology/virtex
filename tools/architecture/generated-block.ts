/**
 * A table a document shows and the code owns: read from the code and placed between two markers, so
 * the document cannot say what the code stopped saying. `--write` rewrites it; otherwise the run
 * fails when the two differ.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..', '..');

/** `<!-- name:inicio -->` … `<!-- name:fin -->`, as every generated block is marked. */
export function betweenMarkers(document: string, name: string, path: string): { start: number; end: number } {
  const [open, close] = [`<!-- ${name}:inicio -->`, `<!-- ${name}:fin -->`];
  const start = document.indexOf(open);
  const end = document.indexOf(close);
  if (start < 0 || end < start) {
    console.error(`✗ ${path} no tiene los marcadores ${open} … ${close}.`);
    process.exit(1);
  }
  return { start: start + open.length, end };
}

/** Writes or checks every block of one document, each by its marker's name. */
export function syncBlocks(path: string, blocks: Readonly<Record<string, string>>, script: string): void {
  const file = join(ROOT, path);
  const document = readFileSync(file, 'utf8');
  let expected = document;
  for (const [name, content] of Object.entries(blocks)) {
    const { start, end } = betweenMarkers(expected, name, path);
    expected = `${expected.slice(0, start)}\n${content}\n${expected.slice(end)}`;
  }
  if (expected === document) {
    console.log(`✓ ${path}: sus tablas coinciden con el código.`);
    return;
  }
  if (process.argv.includes('--write')) {
    writeFileSync(file, expected);
    console.log(`✓ ${relative(process.cwd(), file)}: tablas regeneradas.`);
    return;
  }
  console.error(`✗ ${path} no coincide con lo que declara el código.`);
  console.error(`  Regenéralo con: npm run ${script} -- --write`);
  process.exit(1);
}
