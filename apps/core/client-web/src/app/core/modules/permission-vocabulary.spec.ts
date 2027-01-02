import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ALL_PERMISSIONS, ALL_PLATFORM_PERMISSIONS, PERMISSIONS, PLATFORM_PERMISSIONS } from '@virtex/shared/types';

/**
 * Every permission the browser names is one the API enforces (ARQ-10).
 *
 * The client used to spell permissions as string literals copied from the API's source. When the
 * API split `procurement:manage` by resource, nothing on this side would have noticed: a button
 * guarded by a word no role holds any longer is simply never shown, and nobody reports a button
 * they never see. TypeScript now types every permission field with the shared vocabulary, so a
 * `.ts` file cannot name a word the API does not know; templates are not type-checked here
 * (`strictTemplates` is off), so this test reads them.
 */

const APP = join(__dirname, '..', '..');
const KNOWN = new Set<string>([...ALL_PERMISSIONS, ...ALL_PLATFORM_PERMISSIONS]);
/** `*appHasPermission="'x'"` or `[appHasPermission]="['x', 'y']"`. */
const TEMPLATE_BINDING = /appHasPermission\]?="([^"]*)"/g;
const QUOTED = /'([^']+)'/g;

function files(directory: string, suffix: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return files(path, suffix);
    return entry.name.endsWith(suffix) && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('permission vocabulary in the client', () => {
  it('every permission a template requires exists in the shared vocabulary', () => {
    const unknown: string[] = [];
    let seen = 0;
    for (const file of files(APP, '.html')) {
      const html = readFileSync(file, 'utf8');
      for (const binding of html.matchAll(TEMPLATE_BINDING)) {
        // Only permission-shaped words: a binding may be an expression whose other operands are
        // ordinary strings (`kind === 'forecast' ? 'ai_forecasts:run' : …`).
        for (const [, word] of binding[1].matchAll(QUOTED)) {
          if (!word.includes(':')) continue;
          seen++;
          if (!KNOWN.has(word)) unknown.push(`${relative(APP, file)}: ${word}`);
        }
      }
    }
    expect(seen).toBeGreaterThan(50); // the scan reads the bindings it is meant to read
    expect(unknown).toEqual([]);
  });

  it('TypeScript names permissions through the vocabulary, never as copied literals', () => {
    const values = new Set<string>([...Object.values(PERMISSIONS), ...Object.values(PLATFORM_PERMISSIONS)]);
    const literals: string[] = [];
    for (const file of files(APP, '.ts')) {
      const source = readFileSync(file, 'utf8');
      for (const [, word] of source.matchAll(QUOTED)) {
        if (values.has(word)) literals.push(`${relative(APP, file)}: '${word}'`);
      }
    }
    expect(literals).toEqual([]);
  });

  it('the retired procurement:manage is named nowhere in the client', () => {
    const offenders = [...files(APP, '.html'), ...files(APP, '.ts')].filter((file) =>
      readFileSync(file, 'utf8').includes('procurement:manage'),
    );
    expect(offenders.map((file) => relative(APP, file))).toEqual([]);
  });
});
