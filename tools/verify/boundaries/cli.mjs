/**
 * La línea de órdenes del verificador de fronteras. `module-boundaries.mjs` la llama con las rutas
 * del repositorio; las pruebas, con un árbol de ejemplo y un baseline temporal.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { EXTRACTOR, extractFacts } from './extract.mjs';
import { mapProblems, modelFromConfig } from './model.mjs';
import { citesAdr, compare, countByKey, countByRule, planUpdate, sum } from './ratchet.mjs';
import { canonical, correspond } from './rekey.mjs';
import { analyze, keyOf } from './rules.mjs';
import { listSourceFiles, readSources, topLevelFolders, treeFingerprint } from './source.mjs';

export const GENERATED_FROM = 'tools/verify/module-boundaries.mjs';

/** Formato de las instantáneas de `--json`. */
export const SNAPSHOT_FORMAT = 'virtex.boundaries.snapshot/2';

/** Carpeta de las correspondencias publicadas, junto al baseline. */
export const REKEYS_DIR = 'module-boundaries.rekeys';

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
    rekeyFrom: value('--rekey-from'),
    rekeyName: value('--rekey-name'),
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
    violations: measurement.violations,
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

/** La correspondencia publicada: la cabecera con sangría y cada instancia en su línea. */
function correspondenceJson({ date, reason, result }) {
  const { cause, before, after, summary, byNewKey, byOldKey, newlyMeasured, noLongerMeasured } = result;
  const head = { generatedFrom: GENERATED_FROM, date, reason, cause, before, after, summary, byNewKey, byOldKey };
  const list = (items) => (items.length ? `[\n${items.map((e) => `    ${JSON.stringify(e)}`).join(',\n')}\n  ]` : '[]');
  return `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "newlyMeasured": ${list(newlyMeasured)},\n  "noLongerMeasured": ${list(noLongerMeasured)}\n}\n`;
}

const byWhy = (entries) => {
  const counts = {};
  for (const e of entries) counts[e.why] = (counts[e.why] ?? 0) + 1;
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .map(([why, n]) => `${why} ${n}`)
    .join(', ');
};

/**
 * `--rekey-from <instantánea>`: la correspondencia entre la medición de la instantánea y la de ahora,
 * sobre el mismo árbol. Con `--update --reason "ADR-…" --rekey-name <nombre>` la publica junto al
 * baseline y reescribe el baseline con una entrada de historial que la cita.
 */
function rekey({ args, measurement, baseline, baselinePath, out, err, today }) {
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(args.rekeyFrom, 'utf8'));
  } catch (error) {
    err(`\n✗ No se pudo leer la instantánea ${args.rekeyFrom}: ${error.message}`);
    return 1;
  }
  if (snapshot.format !== SNAPSHOT_FORMAT) {
    err(`\n✗ La instantánea no tiene el formato ${SNAPSHOT_FORMAT} (tiene ${snapshot.format ?? 'ninguno'}).`);
    return 1;
  }
  if (snapshot.tree !== measurement.tree) {
    err(
      `\n✗ La instantánea es de otro árbol: un reclaveado compara dos mediciones del mismo código.\n` +
        `  Tómala de nuevo (--json) sin cambiar ningún archivo de la aplicación.`,
    );
    return 1;
  }
  if (canonical(countByKey(snapshot.violations)) !== canonical(baseline.counts ?? {})) {
    err(
      `\n✗ La instantánea no es la medición del baseline: sus cuentas no coinciden clave por clave.\n` +
        `  Fija primero el baseline (--update) y toma la instantánea después.`,
    );
    return 1;
  }

  let result;
  try {
    result = correspond(snapshot, { model: measurement.model, extractor: EXTRACTOR, violations: measurement.violations });
  } catch (error) {
    if (error.message === 'two-causes') {
      err(`\n✗ Cambian a la vez el modelo y el lector (${snapshot.extractor} → ${EXTRACTOR}). Un reclaveado tiene una sola causa.`);
      return 1;
    }
    if (error.message === 'no-cause') {
      err(`\n✗ Nada que reclavear: el modelo y el lector son los de la instantánea.`);
      return 1;
    }
    throw error;
  }

  out(`\n── Correspondencia (causa: ${result.cause === 'model' ? 'el modelo' : 'el lector'}) ──`);
  out(`   ${result.before.total} → ${result.after.total}`);
  out(`   reclaveadas: ${result.summary.relabeled} (sin cambio de clave: ${result.summary.unchanged})`);
  out(`   medidas por primera vez: ${result.summary.newlyMeasured}${result.newlyMeasured.length ? `  (${byWhy(result.newlyMeasured)})` : ''}`);
  out(`   dejan de medirse: ${result.summary.noLongerMeasured}${result.noLongerMeasured.length ? `  (${byWhy(result.noLongerMeasured)})` : ''}`);

  if (result.unexplained.length) {
    err(`\n✗ ${result.unexplained.length} diferencia(s) que el modelo no explica: el reclaveado no es fiable.`);
    for (const u of result.unexplained.slice(0, 12)) err(`   ${u.side}: ${u.key}  ${u.file}:${u.line}  ${u.spec}`);
    return 1;
  }
  if (!args.update) {
    out('\n  Sin --update no se escribe nada.');
    return 0;
  }
  if (!citesAdr(args.reason)) {
    err(`\n✗ Un reclaveado exige --reason con el ADR que lo decide (p. ej. "ADR-0044: …").`);
    return 1;
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(args.rekeyName)) {
    err(`\n✗ Un reclaveado exige --rekey-name <nombre-en-minúsculas>: el nombre de su correspondencia.`);
    return 1;
  }
  const relativePath = `${REKEYS_DIR}/${today}-${args.rekeyName}.json`;
  const path = join(dirname(baselinePath), relativePath);
  if (existsSync(path)) {
    err(`\n✗ Ya hay una correspondencia publicada en ${relativePath}: una correspondencia no se reescribe.`);
    return 1;
  }

  const plan = planUpdate({
    baseline,
    violations: measurement.violations,
    force: true,
    reason: args.reason,
    today,
    generatedFrom: GENERATED_FROM,
    record: { kind: 'rekey', cause: result.cause, correspondence: relativePath, summary: result.summary },
  });
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, correspondenceJson({ date: today, reason: args.reason, result }));
  writeFileSync(baselinePath, `${JSON.stringify(plan.baseline, null, 2)}\n`);
  out(`\n✓ Baseline reclaveado: ${sum(baseline.counts ?? {})} → ${plan.baseline.total}. Correspondencia: ${relativePath}`);
  return 0;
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

  if (args.rekeyFrom) return rekey({ args, measurement, baseline, baselinePath, out, err, today });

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
            `  Si la subida es deliberada y está justificada: --force --reason "<motivo que cite un ADR>".\n` +
            `  Si la causa es un cambio de modelo o de lector, no de código: --rekey-from (ADR-0044 §4).`,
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
