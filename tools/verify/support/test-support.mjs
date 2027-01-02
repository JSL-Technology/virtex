/**
 * Test support: the files under `apps/backend/api/src` that exist to test and are never built into
 * the API. One definition for every verifier that tells them apart from runtime code.
 *
 * It is the application build's own: `apps/backend/api/tsconfig.app.json` leaves out every file in
 * a `testing/` folder and every `*.testing.ts`. Three verifiers kept a copy each and the copies had
 * drifted: `module-boundaries` counted any `testing/` folder, `subscription-writes` and
 * `data-access` only `common/database/testing/` (F-43b). A module's own test support — the identity
 * module's erasure of test records, `organizations/testing/test-erasure.ts` — was then runtime code
 * to two of them and test code to the third and to the compiler.
 *
 * Importing this module checks that the build still leaves out exactly these, and throws otherwise:
 * a change to the build's excludes changes this file in the same commit, or every verifier stops.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
  '..',
  '..',
);
const BUILD = join(ROOT, 'apps', 'backend', 'api', 'tsconfig.app.json');

/** The build's excludes that make a file test support, as `tsconfig.app.json` writes them. */
export const TEST_SUPPORT_EXCLUDES = [
  'src/**/testing/**/*.ts',
  'src/**/*.testing.ts',
];

/** A path under the app (`organizations/testing/x.ts`, `src/app/...`), forward slashes. */
export const isTestSupport = (path) =>
  /(^|\/)testing\//.test(path) || /\.testing\.ts$/.test(path);

/**
 * A project path an import resolves to, without its extension, that is test support. Give it
 * paths of this project only: `@nestjs/testing` is a package, not this project's test support.
 */
export const namesTestSupport = (path) =>
  /(^|\/)testing(\/|$)/.test(path) || /\.testing(\.ts)?$/.test(path);

/**
 * The first import of this project's test support in a source file, with its line; `null` if none.
 * Only a relative specifier is this project's.
 */
export function testSupportImport(source) {
  const lines = source.split('\n');
  for (let index = 0; index < lines.length; index++) {
    for (const match of lines[index].matchAll(
      /\bfrom\s+['"]([^'"]+)['"]|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g,
    )) {
      const specifier = match[1] ?? match[2];
      if (specifier.startsWith('.') && namesTestSupport(specifier))
        return { line: index + 1, code: lines[index].trim() };
    }
  }
  return null;
}

const excludes = (() => {
  const text = readFileSync(BUILD, 'utf8');
  const block = /"exclude"\s*:\s*\[([\s\S]*?)\]/.exec(text);
  if (!block)
    throw new Error(
      `${BUILD} has no "exclude" list: test support cannot be told from runtime code.`,
    );
  return [...block[1].replace(/\/\/.*$/gm, '').matchAll(/"([^"]+)"/g)].map(
    (m) => m[1],
  );
})();
const missing = TEST_SUPPORT_EXCLUDES.filter(
  (glob) => !excludes.includes(glob),
);
const extra = excludes.filter(
  (glob) => /testing/.test(glob) && !TEST_SUPPORT_EXCLUDES.includes(glob),
);
if (missing.length || extra.length) {
  throw new Error(
    `tools/verify/support/test-support.mjs and apps/backend/api/tsconfig.app.json disagree on test support: ` +
      `${missing.length ? `the build no longer excludes ${missing.join(', ')}` : ''}` +
      `${missing.length && extra.length ? '; ' : ''}` +
      `${extra.length ? `the build also excludes ${extra.join(', ')}` : ''}. Change both in the same commit.`,
  );
}
