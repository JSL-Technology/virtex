/**
 * El informe de `--report`, para la terminal: primero, los números de cada contexto y cada carpeta; después, cada
 * regla por par de contextos y de carpetas, con archivo y línea. Recorta las listas largas. El listado completo es el
 * inventario (`inventory.mjs`).
 */
import { byRuleAndPair, locate, totalsOf } from './grouping.mjs';

/** Cuántas instancias se listan de cada par de carpetas. */
const LISTED = 12;

/**
 * @param {object[]} violations las de `analyze`
 * @param {Record<string, string>} groupOfFolder el mapa del modelo con el que se midieron
 * @returns {string[]}
 */
export function reportLines(violations, groupOfFolder) {
  return [...totals(violations, groupOfFolder), ...details(violations, groupOfFolder)];
}

function totals(violations, groupOfFolder) {
  const line = (name, ...columns) => name.padEnd(32) + columns.map((column, i) => String(column).padStart(i ? 8 : 6)).join('');
  const row = (indent, { name, counts }) => line(`${indent}${name}`, counts.out, counts.in, counts.cycles);
  return [
    ...['', '═══ Por contexto y carpeta ═══', '', line('', 'salen', 'entran', 'ciclos')],
    ...totalsOf(violations, groupOfFolder).flatMap((context) => [row('  ', context), ...context.folders.map((folder) => row('    ', folder))]),
  ];
}

function details(violations, groupOfFolder) {
  const lines = [];
  for (const { rule, count, pairs } of byRuleAndPair(violations, groupOfFolder)) {
    lines.push('', `═══ ${rule} (${count}) ═══`);
    for (const pair of pairs) {
      lines.push('', `  ${pair.name}  (${pair.count})`);
      for (const { name, items } of pair.folders) {
        if (name) lines.push(`    ${name}  (${items.length})`);
        for (const where of items.slice(0, LISTED).flatMap(locate)) lines.push(`      ${where}`);
        if (items.length > LISTED) lines.push(`      … y ${items.length - LISTED} más`);
      }
    }
  }
  return lines;
}
