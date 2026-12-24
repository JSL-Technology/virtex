import { readFileSync, readdirSync, statSync } from 'fs';
import { dirname, join, relative, resolve } from 'path';
import { CLAIMS_NOTHING, NOT_ABOUT_DATA } from '../../../../testing/claims-nothing';

/**
 * A sentence that claims there is nothing goes through a piece that knows whether that is true:
 * `vx-list-shell` (`listEmpty`), `vx-empty-state`, or the `vxNone` pipe (auditoría V-22).
 *
 * `network-cut.*.spec.ts` proves it for what each screen draws when it opens. This covers what it
 * cannot reach — a dialog, the second tab of a record, a panel that appears after a click — by
 * reading the templates.
 */
const APP = resolve(__dirname, '../../..');

/** Accounting is being corrected in its own piece of work. */
const OUT_OF_SCOPE = /^features\/accounting\//;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(html|ts)$/.test(name) && !/\.spec\.ts$/.test(name) ? [path] : [];
  });
}

/** The template with whatever a list projects as its empty state taken out: the shell guards it. */
function withoutGuarded(template: string): string {
  let rest = template;
  for (const opening of [...template.matchAll(/<([a-z][\w-]*)[^>]*\slistEmpty\b[^>]*>/g)].reverse()) {
    const start = opening.index;
    let depth = 0;
    const tag = new RegExp(`<(/?)${opening[1]}\\b[^>]*>`, 'g');
    tag.lastIndex = start;
    for (let match = tag.exec(template); match; match = tag.exec(template)) {
      depth += match[1] ? -1 : match[0].endsWith('/>') ? 0 : 1;
      if (depth === 0) {
        rest = rest.slice(0, start) + rest.slice(tag.lastIndex);
        break;
      }
    }
  }
  return rest;
}

it('ninguna plantilla afirma que no hay nada sin saberlo', () => {
  const offenders = files(APP).flatMap((path) => {
    const name = relative(APP, path);
    if (OUT_OF_SCOPE.test(name)) return [];
    return [...withoutGuarded(readFileSync(path, 'utf8')).matchAll(/'([a-z0-9_.]+)'\s*\|\s*translate\b/g)]
      .map((match) => match[1])
      .filter((key) => CLAIMS_NOTHING.test(key) && !(key in NOT_ABOUT_DATA))
      .map((key) => `${name}: ${key}`);
  });

  expect(offenders).toEqual([]);
});

it('cada excepción sigue existiendo', () => {
  const catalogue = JSON.parse(readFileSync(resolve(dirname(APP), 'assets/i18n/es.json'), 'utf8')) as Record<string, unknown>;
  const defined = (key: string) =>
    key in catalogue || key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalogue) !== undefined;

  expect(Object.keys(NOT_ABOUT_DATA).filter((key) => !defined(key))).toEqual([]);
});
