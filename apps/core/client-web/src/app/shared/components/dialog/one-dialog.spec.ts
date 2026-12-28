import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * One dialog in the whole product, and one scale of heights (auditoría V-32).
 *
 * The dialog that warns before issuing a fiscal document was drawn by hand at `z-index: 60`, under
 * a menu at 101, with the focus free to leave it. Four more were like it. What each of them lacked
 * was already in `vx-dialog`, so the rule is about not writing another one.
 */
const APP = join(__dirname, '../../..');
const SRC = join(APP, '..');

/** The shared pieces, which are what everything else uses. */
const SHARED_DIALOGS = /^app\/shared\/components\/(dialog|date)\//;

/** What is modal without being a window: part of the page, which `ModalStackService` silences around it. */
const PART_OF_THE_PAGE: Readonly<Record<string, string>> = {
  'app/layout/main/main.layout.html': 'the navigation, which is a drawer on a phone (V-25)',
};

/** Full-window layers that are not a dialog. */
const NOT_A_DIALOG: Readonly<Record<string, string>> = {
  'app/layout/main/main.layout.scss': 'the veil behind the menu on a phone',
  'index.html': 'what is seen while the application has not started',
};

function sources(dir: string, extension: RegExp): { name: string; text: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path, extension);
    if (!extension.test(entry.name) || entry.name.endsWith('.spec.ts')) return [];
    const text = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, ' ').replace(/(^|\s)\/\/.*$/gm, ' ');
    return [{ name: relative(SRC, path).replace(/\\/g, '/'), text }];
  });
}

const all = sources(SRC, /\.(ts|html|scss)$/);

it('solo la pieza común se declara modal', () => {
  const own = all.filter(({ name, text }) => !SHARED_DIALOGS.test(name) && /aria-modal|role="alertdialog"/.test(text)).map(({ name }) => name);
  expect(own.filter((name) => !(name in PART_OF_THE_PAGE))).toEqual([]);
  // Saying it is modal is not enough: what is behind has to stop answering.
  for (const name of own) expect(all.find((file) => file.name === name.replace(/html$/, 'ts'))?.text).toContain('ModalStackService');
});

it('ninguna hoja de estilos tapa la ventana entera por su cuenta', () => {
  const layers = all.filter(
    ({ name, text }) =>
      !(name in NOT_A_DIALOG) &&
      [...text.matchAll(/\{([^{}]*)/g)].some(([, rule]) => /position:\s*fixed/.test(rule) && /inset:\s*0\s*;|width:\s*100vw/.test(rule)),
  );
  expect(layers.map(({ name }) => name)).toEqual([]);
});

it('una altura se dice por su nombre de la escala (`--z-…`), no con un número', () => {
  // From -1 to 9 orders the pieces of one component among themselves. More than that competes with
  // the rest of the application, and there the scale in `_scales.scss` decides.
  const loose = all
    .filter(({ name }) => !name.endsWith('design-system/_scales.scss'))
    .flatMap(({ name, text }) =>
      [...text.matchAll(/z-index:\s*(-?\d+)/g)].filter(([, value]) => Math.abs(Number(value)) > 9).map(([rule]) => `${name}: ${rule}`),
    );
  expect(loose).toEqual([]);
});

it('lo que se abre encima del documento es opaco', () => {
  // Glass inside glass only blurs its own ancestor, so the text of the page is read through it: the
  // notice that says «No se pudo guardar» came out mixed with the title behind it.
  const POPS_UP = /z-index:\s*var\(--z-(dropdown|popover|toast|tooltip)\)/;
  const translucent = all.filter(({ name, text }) =>
    [...text.matchAll(/\{([^{}]*)/g)].some(
      ([, rule]) => /@include ds\.glass-(surface|card)/.test(rule) && (POPS_UP.test(rule) || name.includes('/ui/toast/')),
    ),
  );
  expect(translucent.map(({ name }) => name)).toEqual([]);
});
