import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The page vocabulary styles what a form writes: `.field > label`, `td`, a bare `<input>`. A control
 * of ours draws its own label, table and input inside, and the page's rules reached them too: the
 * calendar's days took a data table's padding and the phone's country list a form label's weight.
 * `vx-control` on the host is what keeps those rules out, and it is easy to forget (V-16).
 */
describe('a control of ours keeps the page styles out', () => {
  const ROOT = join(__dirname);

  /** Not a control inside a field. A new one goes here only for one of these two reasons. */
  const NOT_A_CONTROL = new Set([
    // Part of the page's own form: they write the fields the vocabulary exists for.
    'fiscal-fields/fiscal-fields.component.ts',
    'name-translations/name-translations.component.ts',
    // Around the page or over it, never inside one of its fields.
    'dialog-host/dialog-host.component.ts',
    'gestures/list-shell.component.ts',
    'pager/pager.component.ts',
    'password-confirm-modal/password-confirm-modal.component.ts',
    'shortcuts-dialog/shortcuts-dialog.component.ts',
  ]);

  const draws = (code: string) => /<(input|select|textarea)\b/.test(code);
  const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.component.ts'));

  it('reads the shared components', () => expect(files.length).toBeGreaterThan(30));

  it('every component that draws a field carries vx-control', () => {
    const unmarked = files.filter((file) => {
      const code = readFileSync(join(ROOT, file), 'utf8');
      const templateUrl = code.match(/templateUrl: '([^']+)'/)?.[1];
      const template = templateUrl ? readFileSync(join(ROOT, file, '..', templateUrl), 'utf8') : code;
      return draws(template) && !NOT_A_CONTROL.has(relative(ROOT, join(ROOT, file))) && !/class: '[^']*\bvx-control\b/.test(code);
    });
    expect(unmarked).toEqual([]);
  });
});
