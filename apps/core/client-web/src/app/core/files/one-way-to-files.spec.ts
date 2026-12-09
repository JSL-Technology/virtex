import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/**
 * Files reach the person through `core/files` and nothing else.
 *
 * Each screen used to save or show files in its own way. Two of them opened whatever a stored
 * attachment turned out to be in a tab of this application's origin, a page included. Five
 * revoked the object URL in the same tick as the click, which can cancel the download in Firefox.
 * Two read `Content-Disposition` each in its own way, and neither understood `filename*`. This
 * test keeps a new screen from starting another way.
 */

const APP_SOURCE = join(__dirname, '..', '..');
const FILES_MODULE = join(APP_SOURCE, 'core', 'files') + sep;

const FORBIDDEN: ReadonlyArray<{ pattern: RegExp; instead: string }> = [
  { pattern: /\bcreateObjectURL\s*\(/, instead: 'saveFile / showFile' },
  { pattern: /\.download\s*=(?!=)|setAttribute\(\s*['"]download['"]/, instead: 'saveFile' },
  { pattern: /from\s+['"]file-saver['"]/, instead: 'saveFile' },
  { pattern: /content-disposition/i, instead: 'fileFromResponse' },
];

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });
}

describe('Files reach the person one way', () => {
  it('only core/files makes object URLs, download links or reads Content-Disposition', () => {
    const offenders = sourceFiles(APP_SOURCE)
      .filter((path) => !path.startsWith(FILES_MODULE))
      .flatMap((path) =>
        readFileSync(path, 'utf8')
          .split('\n')
          .map((line, index) => ({ line: line.trim(), number: index + 1 }))
          .filter(({ line }) => !line.startsWith('//') && !line.startsWith('*'))
          .flatMap(({ line, number }) =>
            FORBIDDEN.filter(({ pattern }) => pattern.test(line)).map(({ instead }) => `${relative(APP_SOURCE, path)}:${number} → ${instead}`),
          ),
      );
    expect(offenders).toEqual([]);
  });

  it('would see each of the ways it replaced', () => {
    // The premise: every pattern matches a line of the kind it is there to stop.
    const replaced = [
      'const url = URL.createObjectURL(blob);',
      "a.download = 'backup-codes.txt';",
      "link.setAttribute('download', name);",
      "import { saveAs } from 'file-saver';",
      "fileNameOf(response.headers.get('content-disposition'))",
      "const disposition = response.headers.get('Content-Disposition') ?? '';",
    ];
    for (const line of replaced) {
      expect(FORBIDDEN.some(({ pattern }) => pattern.test(line))).toBe(true);
    }
    expect(FORBIDDEN.some(({ pattern }) => pattern.test('if (a.download == b) return;'))).toBe(false);
  });
});
