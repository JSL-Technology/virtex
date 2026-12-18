/**
 * La línea de órdenes del verificador de fronteras. `module-boundaries.mjs` la llama con las rutas
 * del repositorio; las pruebas, con un árbol de ejemplo y un baseline temporal.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { EXTRACTOR, extractFacts } from './extract.mjs';
import { mapProblems, modelFromConfig } from './model.mjs';
import { compare, countByKey, countByRule, planUpdate, sum } from './ratchet.mjs';
import { analyze, keyOf } from './rules.mjs';
import { listSourceFiles, readSources, topLevelFolders, treeFingerprint } from './source.mjs';

export const GENERATED_FROM = 'tools/verify/module-boundaries.mjs';

/** Formato de las instantáneas de `--json`. */
export const SNAPSHOT_FORMAT = 'virtex.boundaries.snapshot/1';

export function parseArgs(argv) {
  const flags = new Set(argv);
  /** `--name valor` o `--name=valor`. */
  const value = (name) => {
    const inline = argv.find((a) => a.startsWith(`${name}=`));
    if (inline) return inline.slice(name.length + 1).trim();
    const at = argv.indexOf(name);
    return at >= 0 && argv[at + 1] && !argv[at + 1].startsWith('--') ? argv[at + 1].trim() : '';
  };
  return {
    update: flags.has('--update'),
    report: flags.has('--report'),
    force: flags.has('--force'),
    reason: value('--reason'),
    json: value('--json'),
  };
}

/** Mide el árbol: hechos, modelo, violaciones y huella. */
export function measure({ appRoot, config }) {
  const folders = topLevelFolders(appRoot);
  const sources = readSources(appRoot, listSourceFiles(appRoot));
  const model = modelFromConfig(config);
  const facts = extractFacts(sources, new Set(folders));
  return {
    folders,
    model,
    tree: treeFingerprint(sources),
    violations: analyze(facts, model),
    problems: mapProblems(folders, model.groupOfFolder),
  };
}

/** La instantánea de una medición: suficiente para compararla con otra del mismo árbol. */
export function snapshotOf(measurement) {
  return {
    format: SNAPSHOT_FORMAT,
    generatedFrom: GENERATED_FROM,
    tree: measurement.tree,
    extractor: EXTRACTOR,
    model: measurement.model,
    violations: measurement.violations.map(({ id, rule, from, to, file, line, spec }) => ({ id, rule, from, to, file, line, spec })),
  };
}

function printReport(violations, out) {
  const grouped = {};
  for (const v of violations) (grouped[v.rule] ??= []).push(v);
  for (const [rule, list] of Object.entries(grouped)) {
    out(`\n═══ ${rule} (${list.length}) ═══`);
    const pairs = {};
    for (const v of list) (pairs[`${v.from} -> ${v.to}`] ??= []).push(v);
    for (const [pair, items] of Object.entries(pairs).sort((a, b) => b[1].length - a[1].length)) {
      out(`\n  ${pair}  (${items.length})`);
      for (const it of items.slice(0, 12)) out(`    ${it.file}:${it.line}  ${it.spec}`);
      if (items.length > 12) out(`    … y ${items.length - 12} más`);
    }
  }
}

/**
 * @returns {number} el código de salida
 */
export function run({
  argv = [],
  appRoot,
  baselinePath,
  config,
  out = (line) => console.log(line),
  err = (line) => console.error(line),
  today = new Date().toISOString().slice(0, 10),
}) {
  const args = parseArgs(argv);
  const measurement = measure({ appRoot, config });
  const { violations, problems } = measurement;

  if (args.json) writeFileSync(args.json, `${JSON.stringify(snapshotOf(measurement), null, 1)}\n`);

  const counts = countByKey(violations);
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : { counts: {} };
  const previous = baseline.counts ?? {};
  const { regressions, improvements } = compare(counts, previous);
  const total = sum(counts);
  const totalBefore = sum(previous);

  if (args.report) printReport(violations, out);

  out('\n── Frontera entre módulos ──');
  if (problems.unmapped.length) {
    err(`✗ Carpetas sin dueño declarado en PRODUCT_MODULE_OF_FOLDER: ${problems.unmapped.join(', ')}`);
  }
  if (problems.stale.length) {
    err(`✗ Entradas de PRODUCT_MODULE_OF_FOLDER sin carpeta: ${problems.stale.join(', ')}`);
  }
  for (const [rule, n] of Object.entries(countByRule(violations)).sort((a, b) => b[1] - a[1])) {
    out(`   ${String(n).padStart(5)}  ${rule}`);
  }
  out(`   ${String(total).padStart(5)}  TOTAL   (baseline: ${totalBefore})`);

  // Un mapa inexacto no mide lo que dice medir: ni se compara ni se reescribe el baseline con él.
  if (problems.unmapped.length || problems.stale.length) return 1;

  if (args.update) {
    const plan = planUpdate({
      baseline,
      violations,
      force: args.force,
      reason: args.reason,
      today,
      generatedFrom: GENERATED_FROM,
    });
    if (!plan.ok) {
      const listed = plan.regressions.map((r) => `   ${r.key}   ${r.before} → ${r.now}`).join('\n');
      if (plan.error === 'rise-without-force') {
        err(
          `\n✗ El baseline no se reescribe hacia arriba: ${plan.regressions.length} clave(s) subirían.\n${listed}\n` +
            `  Si la subida es deliberada y está justificada: --force --reason "<motivo que cite un ADR>".`,
        );
      } else {
        err(`\n✗ --force exige --reason con el ADR que justifica la subida (p. ej. "ADR-0039: …").\n${listed}`);
      }
      return 1;
    }
    writeFileSync(baselinePath, `${JSON.stringify(plan.baseline, null, 2)}\n`);
    out(`\n✓ Baseline actualizado: ${totalBefore} → ${total}`);
    return 0;
  }

  if (regressions.length) {
    err(`\n✗ ${regressions.length} par(es) empeoraron respecto al baseline:\n`);
    for (const r of [...regressions].sort((a, b) => b.now - b.before - (a.now - a.before))) {
      const [rule, from, to] = r.key.split('|');
      err(`   ${rule}: ${from} -> ${to}   ${r.before} → ${r.now}  (+${r.now - r.before})`);
      for (const v of violations.filter((x) => keyOf(x) === r.key).slice(0, 6)) err(`       ${v.file}:${v.line}  ${v.spec}`);
    }
    err(
      `\n  La frontera está declarada en tools/verify/module-boundaries.config.mjs.\n` +
        `  Para ver todo el detalle: npm run verify:boundaries -- --report\n`,
    );
    return 1;
  }

  if (improvements.length) {
    out(`\n✓ ${improvements.length} par(es) mejoraron. Fija el avance con:  npm run verify:boundaries -- --update`);
  }
  out('\n✓ Sin regresiones de frontera.\n');
  return 0;
}
