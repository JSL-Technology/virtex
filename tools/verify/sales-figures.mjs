#!/usr/bin/env node
/**
 * Fails the build when code adds up what the company sold with a rule of its own.
 *
 * ## Why this exists
 *
 * The home page, the charts, the margin reports and the spreadsheets each added up `invoices`, each
 * with its own idea of what a sale is. 41 of 799 company-months disagreed, by up to 6,955.80, and
 * none of them knew the till: a shop that only sells over the counter opened its home page to 0.00
 * (FU-32 and FU-33, audit of 27-dic-2026). `SalesFigures` (`sales-figures`) answers now, over the
 * documents each module says are its sales.
 *
 * ## What it checks
 *
 * Non-test TypeScript of the API, outside that reader and its sources, that:
 *
 *  1. adds up the amounts of invoices, tickets, returns or their lines;
 *  2. gives a credit note its sign, which is deciding that it corrects a sale.
 *
 * What is owed (`balance`) is another question. A statement that asks something else of the same
 * documents carries `sales-figures-allow` and the reason, within the three lines above it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const APP = join(ROOT, 'apps', 'backend', 'api', 'src', 'app');
const ALLOW = 'sales-figures-allow';

/** The reader, its contract, the modules' own sources, and what runs once against a schema of its day. */
const OUTSIDE = [/^sales-figures\//, /^contracts\/sales\//, /-sales\.source\.ts$/, /^database\/migrations\//];

/**
 * Known and not corrected here. What a group sold itself is eliminated by a rule that leaves out an
 * invoice credited in full and still subtracts its note; it belongs to the Accounting work under way
 * (docs/auditorias/2026-12-27-auditoria-fuente-unica-de-verdad/02-registro-de-correcciones.md).
 */
const PENDING = new Set(['consolidation/consolidation.service.ts']);

const SALES_TABLE = /\b(FROM|JOIN)\s+"?(invoices|invoice_line_item|pos_sales|pos_sale_returns)"?/i;
const SALES_ENTITY = /import\s*\{[^}]*\b(Invoice|InvoiceLineItem|PosSale|PosSaleReturn)\b[^}]*\}/;
const SUM = /\bSUM\s*\(/gi;
const AMOUNT = /\b(total_in_base_currency|totalInBaseCurrency|taxable_base|taxableBase|line_subtotal|lineSubtotal|subtotal|total)\b/;
const SIGN = /CREDIT_NOTE\W{0,4}\s+THEN\s+-/gi;

function collect(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collect(full));
    else if (/\.ts$/.test(entry) && !/\.(d|spec|e2e-spec)\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

/** The text with its comments blanked, so an offset still means the same place. */
function withoutComments(text) {
  const blank = (match) => match.replace(/[^\n]/g, ' ');
  return text.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:'"`])\/\/[^\n]*/g, (match, before) => before + blank(match.slice(before.length)));
}

/** What a `SUM(` adds up: up to the parenthesis that closes it. */
function summed(code, open) {
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    if (code[index] === '(') depth += 1;
    else if (code[index] === ')' && --depth === 0) return code.slice(open, index);
  }
  return code.slice(open);
}

/** Where each piece of quoted text begins and ends; a template's own `${…}` stays inside it. */
function literals(code) {
  const found = [];
  for (let index = 0; index < code.length; index += 1) {
    if (!"'\"`".includes(code[index])) continue;
    const end = closing(code, index);
    found.push([index, end]);
    index = end;
  }
  return found;
}

function closing(code, open) {
  const quote = code[open];
  for (let index = open + 1; index < code.length; index += 1) {
    if (code[index] === '\\') index += 1;
    else if (code[index] === quote || (quote !== '`' && code[index] === '\n')) return index;
    else if (quote === '`' && code.startsWith('${', index)) {
      let depth = 1;
      for (index += 2; index < code.length && depth > 0; index += 1) {
        if ("'\"`".includes(code[index])) index = closing(code, index);
        else if (code[index] === '{') depth += 1;
        else if (code[index] === '}') depth -= 1;
      }
      index -= 1;
    }
  }
  return code.length;
}

/**
 * Whether what a piece of SQL adds up are sales: the statement names a table of them or, when it is
 * a piece of a query builder and names none, the file uses one of the entities.
 */
const readsSales = (sql, code) => (/\bFROM\s/i.test(sql) ? SALES_TABLE.test(sql) : SALES_ENTITY.test(code));

const failures = [];
const stillPending = new Set();
let files = 0;
for (const file of collect(APP)) {
  const path = relative(APP, file).split(sep).join('/');
  if (OUTSIDE.some((outside) => outside.test(path))) continue;
  files += 1;
  const text = readFileSync(file, 'utf8');
  const code = withoutComments(text);
  const lines = text.split('\n');
  const report = (offset, what) => {
    const line = code.slice(0, offset).split('\n').length;
    if (lines.slice(Math.max(0, line - 4), line).some((above) => above.includes(ALLOW))) return;
    if (PENDING.has(path)) stillPending.add(path);
    else failures.push(`apps/backend/api/src/app/${path}:${line} ${what}`);
  };
  for (const [start, end] of literals(code)) {
    const sql = code.slice(start + 1, end);
    for (const match of sql.matchAll(SUM)) {
      if (AMOUNT.test(summed(sql, match.index + match[0].length - 1)) && readsSales(sql, code)) report(start + 1 + match.index, 'adds up sales on its own.');
    }
  }
  for (const match of code.matchAll(SIGN)) report(match.index, 'decides on its own that a credit note takes from the sales.');
}

for (const path of PENDING) {
  if (!stillPending.has(path)) failures.push(`apps/backend/api/src/app/${path} no longer adds up sales: take it off PENDING in this file.`);
}

if (failures.length) {
  console.error(`Sales figures: ${failures.length} place(s) decide on their own what was sold. Ask SalesFigures (sales-figures/contracts).\n`);
  for (const failure of [...new Set(failures)]) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`Sales figures: ${files} files, and what was sold is added up in one place${stillPending.size ? ` (${stillPending.size} pending, in Accounting)` : ''}.`);
