import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Every list action link is gated by the manifest (QA M-01, ARQ-10).
 *
 * `CanOpenDirective` hides `a[listActions]` from whoever may not open the screen it leads to,
 * reading the permission the module manifest already declares. But a standalone component only
 * runs the directives it imports, and 13 list pages did not import it: five of their links had no
 * control at all, and the other fourteen repeated the manifest's permission by hand in
 * `*appHasPermission` — the copy that drifts, which is exactly what ARQ-10 found when compras was
 * split by resource. This holds the rule for every page, present and future.
 */

const APP = join(__dirname, '..', '..');
const LIST_ACTION_LINK = /<a\b[^>]*\blistActions\b[^>]*>/g;

function templates(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return templates(path);
    return entry.name.endsWith('.html') ? [path] : [];
  });
}

describe('list action links', () => {
  const pages = templates(APP)
    .map((html) => ({ html, ts: html.replace(/\.html$/, '.ts'), links: readFileSync(html, 'utf8').match(LIST_ACTION_LINK) ?? [] }))
    .filter((page) => page.links.length > 0);

  it('reads the pages it is meant to read', () => {
    expect(pages.length).toBeGreaterThan(25);
  });

  it('every page with an a[listActions] imports CanOpenDirective', () => {
    const missing = pages
      .filter((page) => !existsSync(page.ts) || !readFileSync(page.ts, 'utf8').includes('CanOpenDirective'))
      .map((page) => relative(APP, page.html));
    expect(missing).toEqual([]);
  });
});
