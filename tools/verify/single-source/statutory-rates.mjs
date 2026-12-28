/**
 * The consumption-tax rates a law sets: 18 % of ITBIS, 21 % of IVA.
 *
 * `statutory_tax_rates` keeps each one with its period and its legal basis, and says which is the
 * general one. Until the audit of 27-dic-2026 (FU-09) they were also written in the electronic invoice, in
 * three tax returns, in nineteen market packs and in every product: the day a law changed one, the
 * new rate would have been sent to the DGII as «tasa cero». Whoever needs a rate asks for that of the
 * date of the document.
 *
 * Caught, against the rates the migrations insert:
 *  - in the code of a country, one of ITS rates as a fraction, or the `1.18` that adds it to a price;
 *  - in the code of a country, one of its rates written as a percentage in a text;
 *  - anywhere, any of them given to something called a tax rate.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { ROOT } from '../support/source-text.mjs';

const MIGRATIONS = 'apps/backend/api/src/app/database/migrations';
const TAX = '(?:tax|itbis|iva|igv|ipm|itbms|isv|vat|impuesto)';
const RATE = '(?:rate|percent|pct|tasa|al[ií]cuota|aliquot)';
const TAX_RATE = new RegExp(`${TAX}\\w*${RATE}|${RATE}\\w*${TAX}|^(?:itbis|iva|igv|itbms|isv|vat)_?\\d*$`, 'i');
/** Another tax's rate, whose number may be the same. */
const ANOTHER = /withh|retenc|retencion|excise|isc|income|isr|discount/i;

/** The rates above zero of each country, in every period, as the migrations insert them. */
function ratesByCountry() {
  const found = new Map();
  for (const name of readdirSync(join(ROOT, MIGRATIONS)).filter((entry) => entry.endsWith('.ts'))) {
    const text = readFileSync(join(ROOT, MIGRATIONS, name), 'utf8');
    if (!/INSERT INTO "?statutory_tax_rates/.test(text)) continue;
    for (const [, country, rate] of text.matchAll(/\['([A-Z]{2})',\s*'[A-Z_]+',\s*'[^']*',\s*(\d+(?:\.\d+)?)\s*,\s*'\d{4}-/g)) {
      if (Number(rate) > 0) found.set(country, (found.get(country) ?? new Set()).add(Number(rate)));
    }
  }
  if (found.size < 10) throw new Error('statutory-rates: the migrations no longer insert the rates as this rule reads them.');
  return found;
}
const RATES = ratesByCountry();
const EVERY = new Set([...RATES.values()].flatMap((rates) => [...rates]));

function countryOf(path) {
  if (path.startsWith('libs/shared/ecf/')) return 'DO';
  return /\/(?:markets|einvoicing\/regimes|localization\/drivers)\/([a-z]{2})\//.exec(path)?.[1].toUpperCase();
}

const same = (a, b) => Math.abs(a - b) < 1e-9;
const isFractionOf = (value, rates) => [...rates].some((rate) => same(value, rate / 100));
const isGrossOf = (value, rates) => [...rates].some((rate) => same(value, 1 + rate / 100));

/** What a number is given to: `ITBIS_RATE` in `{ 1: 0.18 }`, `taxRate` in `line.taxRate ?? 0.18`. */
function givenTo(node) {
  const names = [];
  for (let at = node.parent; at && !ts.isStatement(at) && !ts.isFunctionLike(at) && !ts.isCallExpression(at); at = at.parent) {
    if (ts.isBinaryExpression(at)) {
      if (at.right === node || at.right.getStart() <= node.getStart()) names.push(at.left.getText().split(/[.?[\]()]+/).filter(Boolean).at(-1) ?? '');
    } else if ((ts.isVariableDeclaration(at) || ts.isPropertyAssignment(at) || ts.isPropertyDeclaration(at) || ts.isParameter(at)) && at.name) {
      names.push(at.name.getText());
    }
  }
  return names;
}

function* literals(node) {
  if (ts.isNumericLiteral(node) || ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) yield node;
  for (const child of node.getChildren()) yield* literals(child);
}

export const rule = {
  id: 'statutory-rates',
  owner: 'the rate of the date of the document: `statutoryTaxesOn`, `generalTaxRateOn` (`localization/contracts`), or what the caller was given',
  roots: ['apps/backend/api/src', 'apps/core/client-web/src', 'apps/pos/src', 'libs/shared'],
  extensions: ['.ts'],
  outside: [/\/database\/migrations\//, /\/src\/testing\//, /\.d\.ts$/, /^libs\/shared\/locales\//],
  *find({ path, text }) {
    const country = countryOf(path);
    const own = (country && RATES.get(country)) ?? new Set();
    if (own.size === 0 && !/rate|percent|tasa|al[ií]cuota/i.test(text)) return;
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    for (const node of literals(source)) {
      const at = node.getStart(source);
      if (!ts.isNumericLiteral(node)) {
        for (const [written, percent] of node.text.matchAll(/(?<![\d.,])(\d{1,2}(?:[.,]\d+)?)\s?%/g)) {
          if (own.has(Number(percent.replace(',', '.')))) yield { at, what: `writes «${written}», a rate of ${country}, in a text` };
        }
        continue;
      }
      const value = Number(node.text);
      const names = givenTo(node);
      if (names.some((name) => ANOTHER.test(name))) continue;
      if (isFractionOf(value, own) || isGrossOf(value, own)) yield { at, what: `writes ${node.text}, a rate of ${country}` };
      else if ((EVERY.has(value) || isFractionOf(value, EVERY)) && names.some((name) => TAX_RATE.test(name))) {
        yield { at, what: `writes ${node.text} as a tax rate` };
      }
    }
  },
};
