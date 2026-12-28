import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

/** Every template of the web app: the `.html` files and the ones written inside a component. */
const APP = join(__dirname, '../../..');

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return /\.(html|component\.ts|page\.ts)$/.test(entry.name) ? [path] : [];
  });
}

/** An opening tag with its attributes, whatever they hold between quotes. */
const FIELD = /<vx-select\b(?:[^>"']|"[^"]*"|'[^']*')*>/g;

const fields = filesUnder(APP).flatMap((path) =>
  [...readFileSync(path, 'utf8').replace(/<!--[\s\S]*?-->/g, ' ').matchAll(FIELD)].map(([tag]) => ({ path: relative(APP, path), tag })),
);

/**
 * A field to choose from draws its options with words, so it says where they come from: a source,
 * which brings its own, or a list handed over with how to write each one.
 */
describe('the fields to choose from', () => {
  it('are found', () => expect(fields.length).toBeGreaterThan(80));

  it('say where their options and their words come from', () => {
    const mute = fields.filter(({ tag }) => !tag.includes('[source]=') && !(tag.includes('[options]=') && tag.includes('[displayWith]=')));
    expect(mute).toEqual([]);
  });

  it('take a source whole: what it reads as and what the form keeps are not said again beside it', () => {
    const twice = fields.filter(({ tag }) => tag.includes('[source]=') && /\[(displayWith|valueWith|options)\]=/.test(tag));
    expect(twice).toEqual([]);
  });
});
