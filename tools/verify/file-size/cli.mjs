/**
 * La línea de órdenes de `verify:file-size`. `file-size.mjs` la llama con las rutas del repositorio; las pruebas, con
 * un árbol de ejemplo y una línea base temporal.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { compare, planHistory, sum } from '../support/ratchet.mjs';
import { ALLOW, LIMIT, measure } from './measure.mjs';

export const GENERATED_FROM = 'tools/verify/file-size.mjs';

const OPTIONS = { update: { type: 'boolean' }, force: { type: 'boolean' }, reason: { type: 'string' } };

const totals = (counts) => `${Object.keys(counts).length} archivo(s), ${sum(counts)} líneas`;

/** Cómo empeora un archivo: crece, o pasa del límite por primera vez. */
const risen = ({ key, before, now }) => (before ? `   ${key}   ${before} → ${now} líneas  (+${now - before})` : `   ${key}   ${now} líneas, y el límite es ${LIMIT}`);

/** @returns {number} el código de salida */
export function run({
  argv = [],
  root,
  baselinePath,
  out = (line) => console.log(line),
  err = (line) => console.error(line),
  today = new Date().toISOString().slice(0, 10),
}) {
  const fail = (title, lines, help) => {
    err(`\n✗ ${title}\n`);
    lines.forEach((line) => err(line));
    if (help) err(`\n  ${help}\n`);
    return 1;
  };

  let options;
  try {
    options = parseArgs({ args: argv, options: OPTIONS }).values;
  } catch (error) {
    return fail(error.message, []);
  }

  const { counts, exempt, problems } = measure(root);
  if (problems.length) return fail('Hay exenciones que no valen, así que no se mide:', problems.map((problem) => `   ${problem}`));
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : { counts: {} };

  out(`\n── Archivos de producción de más de ${LIMIT} líneas ──`);
  out(`   ${totals(counts)}   (línea base: ${totals(baseline.counts)})`);
  for (const { file, lines, reason } of exempt) out(`   Eximido: ${file}, ${lines} líneas: ${reason}`);

  if (options.update) {
    const plan = planHistory({ counts, baseline, force: options.force, reason: options.reason, today });
    if (!plan.ok) {
      const isRise = plan.error === 'rise-without-force';
      return fail(
        isRise ? 'La línea base no se reescribe hacia arriba:' : '--force exige --reason con el ADR que justifica la subida:',
        plan.regressions.map(risen),
        isRise ? 'Si es deliberado: --force --reason "ADR-…: <motivo>".' : null,
      );
    }
    const updated = { generatedFrom: GENERATED_FROM, limit: LIMIT, files: Object.keys(counts).length, total: sum(counts), counts, history: plan.history };
    writeFileSync(baselinePath, `${JSON.stringify(updated, null, 2)}\n`);
    out(`\n✓ Línea base actualizada: ${totals(baseline.counts)} → ${totals(counts)}`);
    return 0;
  }

  const { regressions, improvements } = compare(counts, baseline.counts);
  if (regressions.length) {
    return fail(
      'Hay archivos que crecen o pasan del límite:',
      regressions.map(risen),
      `Divídelos por caso de uso (guía 16 §4.14). Si uno no se puede dividir, su primer comentario dice por qué: ${ALLOW}: <motivo>.`,
    );
  }
  if (improvements.length) out(`\n✓ ${improvements.length} archivo(s) bajan. Fija el avance con:  npm run verify:file-size -- --update`);
  out('\n✓ Ningún archivo crece ni pasa del límite.\n');
  return 0;
}
