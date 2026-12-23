#!/usr/bin/env node
/**
 * Fails the build when a query-builder condition has an `OR` outside parentheses.
 *
 * ## Why this exists
 *
 * TypeORM joins the conditions of a query with `AND` exactly as they were written. In
 *
 *     .where('entry.organizationId = :org')
 *     .andWhere('entry.date <= :asOf')
 *     .andWhere('line.foreignDebit IS NOT NULL OR line.foreignCredit IS NOT NULL')
 *
 * the `OR` ends everything above it: `(org AND date AND debit) OR credit`. The query compiles, and on
 * a small data set it even gives the right figures — until a row that only satisfies the second half
 * belongs to another date, another status or another company. That is how the dollar position of a
 * bank account at the fifth of the month included a transfer of the twelfth (R-12, 2026-12-22).
 *
 * TypeORM has an option that isolates each condition (`isolateWhereStatements`), but it only covers
 * the connections that turn it on; a condition written right is right everywhere, scripts and tests
 * included.
 *
 * ## What it checks
 *
 * The first argument of `where`, `andWhere`, `orWhere`, `having`, `andHaving` and `orHaving` in the
 * API, when it is a string or a template: an `OR` that is outside parentheses, quotes and
 * `CASE … END`. Wrap it: `(a OR b)`.
 *
 *     node tools/verify/where-precedence.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SCAN_DIRS = ['apps/backend/api/src', 'tools/verify'].map((dir) => join(ROOT, dir));
const METHODS = new Set(['where', 'andWhere', 'orWhere', 'having', 'andHaving', 'orHaving']);

function collect(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collect(full));
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

/** Whether the condition has an `OR` at its top level. Exported for the test. */
export function hasBareOr(condition) {
  let depth = 0;
  // Quoted text first: an «OR» inside a literal is data.
  const tokens = condition.replace(/'(?:[^']|'')*'/g, "''").match(/[()]|[A-Za-z_]\w*/g) ?? [];
  for (const token of tokens) {
    const word = token.toUpperCase();
    if (token === '(' || word === 'CASE') depth++;
    else if (token === ')' || word === 'END') depth--;
    else if (word === 'OR' && depth === 0) return true;
  }
  return false;
}

/** The text of a string or template argument; an interpolation counts as one operand. */
function conditionText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => `x${span.literal.text}`).join('');
  return null;
}

function conditionsOf(node) {
  if (ts.isParenthesizedExpression(node)) return conditionsOf(node.expression);
  if (ts.isConditionalExpression(node)) return [...conditionsOf(node.whenTrue), ...conditionsOf(node.whenFalse)];
  return conditionText(node) === null ? [] : [node];
}

/** The bare-OR conditions of one file, as `{ line, text }`. Exported for the test. */
export function bareOrsIn(source, fileName = 'file.ts') {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && METHODS.has(node.expression.name.text) && node.arguments[0]) {
      for (const condition of conditionsOf(node.arguments[0])) {
        const text = conditionText(condition);
        if (hasBareOr(text)) {
          found.push({ line: file.getLineAndCharacterOfPosition(condition.getStart()).line + 1, text: text.replace(/\s+/g, ' ').trim() });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = SCAN_DIRS.flatMap(collect);
  const failures = files.flatMap((file) =>
    bareOrsIn(readFileSync(file, 'utf8'), file).map(({ line, text }) => `  ${relative(ROOT, file)}:${line}  ${text.slice(0, 160)}`),
  );
  if (failures.length > 0) {
    console.error(`${failures.length} query condition(s) with an OR outside parentheses. TypeORM joins them with AND as written,`);
    console.error('so the OR ends every filter above it, the company included. Write `(a OR b)`:\n');
    console.error(failures.join('\n'));
    process.exit(1);
  }
  console.log(`ok  every OR in a query condition is parenthesised (${files.length} files).`);
}
