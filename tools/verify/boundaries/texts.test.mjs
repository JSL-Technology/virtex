// Los textos de un archivo: cada uno entero y una vez, y lo que vale lo que se interpola en ellos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOLE } from './sql.mjs';
import { parseSources } from './syntax.mjs';
import { textsOf } from './texts.mjs';

const textsIn = (source) => {
  const { files, unreadable } = parseSources(new Map([['a/x.ts', source]]));
  assert.deepEqual(unreadable, []);
  return textsOf(files.get('a/x.ts'));
};
const written = (source) => textsIn(source).map(({ text }) => text.replaceAll(HOLE, '⟨⟩'));

test('una cadena, una plantilla y una concatenación son un texto cada una', () => {
  assert.deepEqual(written("const a = 'uno'; const b = `dos`; const c = 'SELECT 1 ' + `FROM x ` + ('WHERE ' + y);"), ['uno', 'dos', 'SELECT 1 FROM x WHERE ⟨⟩']);
});

test('una suma sin ningún texto no lo es, y lo que va dentro de una interpolación es un texto aparte', () => {
  assert.deepEqual(written("const n = 1 + 2; const q = `SELECT ${wide ? ', extra' : ''} FROM x ${where('id = 1')}`;"), [
    'SELECT ⟨⟩ FROM x ⟨⟩',
    ', extra',
    '',
    'id = 1',
  ]);
});

test('ni un tipo ni la ruta de un import son un texto', () => {
  assert.deepEqual(written("import { x } from './x'; export * from './y'; type T = 'a' | 'b'; const t: 'a' = z;"), []);
});

/** Lo que queda en el hueco de `SELECT 1 FROM ${…}`, con el código que lo declara. */
const interpolated = (declaration, expression = 'table') => written(`${declaration} const q = \`FROM \${${expression}}\`;`).at(-1);

test('lo que se interpola se sustituye si es un nombre que el archivo dice', () => {
  assert.equal(interpolated("const table = 'invoices';"), 'FROM invoices');
  assert.equal(interpolated("const base = 'invoices'; const table = base;"), 'FROM invoices');
  assert.equal(interpolated("class C { static readonly TABLE = 'invoices'; }", 'C.TABLE'), 'FROM invoices');
  assert.equal(written("class C { private readonly table = '\"invoices\"'; q() { return `FROM ${this.table}`; } }").at(-1), 'FROM "invoices"');
});

test('no se sustituye lo que puede cambiar ni un trozo de consulta: ese se cuenta donde está escrito', () => {
  assert.equal(interpolated("let table = 'invoices';"), 'FROM ⟨⟩');
  assert.equal(interpolated("const table = pick('invoices');"), 'FROM ⟨⟩');
  assert.equal(interpolated("const table = '(SELECT * FROM invoices) x';"), 'FROM ⟨⟩');
  assert.equal(written("class C { table = 'invoices'; q() { return `FROM ${this.table}`; } }").at(-1), 'FROM ⟨⟩');
  assert.equal(interpolated("import { table } from './tables';"), 'FROM ⟨⟩');
});

test('un hueco sabe qué nombres puede valer, si su tipo o una condición los dice todos', () => {
  const valuesOf = (declaration, expression = 'table') => textsIn(`${declaration} const q = \`FROM \${${expression}}\`;`).at(-1).holeAt(0).values;
  assert.deepEqual(valuesOf("const table = wide ? 'invoices' : 'payments';"), ['invoices', 'payments']);
  assert.deepEqual(valuesOf("type Table = 'invoices' | 'payments'; declare const table: Table;"), ['invoices', 'payments']);
  assert.deepEqual(valuesOf("interface Source { table: 'invoices' | 'payments' } declare const source: Source;", 'source.table'), ['invoices', 'payments']);
  assert.equal(valuesOf('declare const table: string;'), null);
  assert.equal(valuesOf("const table = wide ? 'invoices' : other;"), null);
  const inFunction = "function q({ table }: { table: 'invoices' | 'payments' }) { return `FROM ${table}`; }";
  assert.deepEqual(textsIn(inFunction).at(-1).holeAt(0).values, ['invoices', 'payments']);
});

test('cada hueco se encuentra desde su sitio, y no hay hueco detrás del último', () => {
  const [text] = textsIn('const q = `FROM ${first} JOIN ${second} ON true`;');
  assert.equal(text.holeAt(0).expression.getText(), 'first');
  assert.equal(text.holeAt(text.text.indexOf('JOIN')).expression.getText(), 'second');
  assert.equal(text.holeAt(text.text.indexOf('ON true')), null);
});

test('la línea de cada carácter es la del archivo, también detrás de un escape o en una concatenación', () => {
  const [text] = textsIn("const q = `SELECT '\\u00e1\\n'\n  FROM uno` +\n  ` JOIN dos ` +\n  `ON true\n  JOIN tres`;");
  const lineOf = (word) => text.lineAt(text.text.indexOf(word));
  assert.deepEqual([lineOf('SELECT'), lineOf('uno'), lineOf('dos'), lineOf('tres')], [1, 2, 3, 5]);
});
