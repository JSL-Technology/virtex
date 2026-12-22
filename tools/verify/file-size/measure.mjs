/** Qué archivos de producción pasan del límite de líneas y cuáles se eximen (ADR-0045 §4). */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { TEST_FILES } from '../module-boundaries.config.mjs';
import { sorted } from '../support/ratchet.mjs';

/** Las líneas de las que no pasa un archivo de producción (guía 16 §4.14). */
export const LIMIT = 600;

/** Exime a un archivo, con su motivo detrás: `file-size-allow: <motivo>`. */
export const ALLOW = 'file-size-allow';

const ROOTS = ['apps', 'libs'];
const CODE = new Set(['.cjs', '.css', '.html', '.js', '.mjs', '.py', '.scss', '.ts']);

/** El código de prueba: el que define el ADR-0046 y las formas que solo usan otras aplicaciones. */
const TESTS = [...TEST_FILES, /\.test\.[cm]?[jt]s$/, /(^|\/)test-setup\.ts$/, /(^|\/)tests\//];

/** Los archivos de producción que hay ahora en el árbol, confirmados o no, salvo lo que git ignora. */
function productionFiles(root) {
  const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ...ROOTS], { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 27 });
  return listed.split('\0').filter((file) => CODE.has(extname(file)) && !TESTS.some((test) => test.test(file)) && existsSync(join(root, file)));
}

/** Cuántas líneas tiene un texto, acabe o no la última en un salto. */
export const linesOf = (text) => text.split('\n').length - (text === '' || text.endsWith('\n') ? 1 : 0);

/** El primer comentario que empieza una línea. Varias líneas de comentario seguidas son uno solo. */
const IN_CODE = /^[ \t]*(?:\/\*[\s\S]*?\*\/|\/\/.*(?:\r?\n[ \t]*\/\/.*)*)/m;
const FIRST_COMMENT = { '.html': /<!--[\s\S]*?-->/, '.py': /^[ \t]*#.*(?:\r?\n[ \t]*#.*)*/m };

/** El motivo con el que se exime un archivo: vacío si no lo da, `null` si no está en su primer comentario. */
function reasonOf(file, text) {
  const [comment] = (FIRST_COMMENT[extname(file)] ?? IN_CODE).exec(text) ?? [''];
  const [, reason] = comment.split(`${ALLOW}:`);
  return reason?.split(/\r?\n|\*\/|-->/)[0].trim() ?? null;
}

/**
 * @param {string} root la raíz del repositorio
 * @returns `counts`, archivo → líneas, de los que pasan del límite; `exempt`, `{ file, lines, reason }`; y `problems`,
 *   las exenciones que no valen, en frases.
 */
export function measure(root) {
  const counts = {};
  const exempt = [];
  const problems = [];
  for (const file of productionFiles(root)) {
    const text = readFileSync(join(root, file), 'utf8');
    const lines = linesOf(text);
    if (!text.includes(`${ALLOW}:`)) {
      if (lines > LIMIT) counts[file] = lines;
      continue;
    }
    const reason = reasonOf(file, text);
    if (reason === null) problems.push(`${file}: ${ALLOW} solo vale en el primer comentario del archivo`);
    else if (!reason) problems.push(`${file}: ${ALLOW} no dice el motivo`);
    else if (lines <= LIMIT) problems.push(`${file}: tiene ${lines} líneas, así que ${ALLOW} sobra`);
    else exempt.push({ file, lines, reason });
  }
  return { counts: sorted(counts), exempt, problems };
}
