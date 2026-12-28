/**
 * How many decimals the amounts of a currency have.
 *
 * ISO 4217 says it, and `currencyDecimals` reads it from the runtime. Until the audit of 27-dic-2026
 * (FU-36) three files kept lists of «the currencies without cents»: one of five, that told a customer in
 * Rwanda that a payment of 5,000 francs was of 50, and two of sixteen. What a payment provider counts
 * its own way is said once, in `saas/contracts/billed-units.ts`.
 *
 * Caught: a list, a set or an object that names three or more of those currencies, and a comparison with
 * one of them.
 */
import ts from 'typescript';

/** Currencies whose amounts have no cents, and those with thousandths. */
const UNUSUAL = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF', 'BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);
const ENOUGH = 3;
const COMPARES = new Set([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken]);

const isUnusual = (node) => !!node && (ts.isStringLiteralLike(node) || ts.isIdentifier(node)) && UNUSUAL.has(node.text);

export const rule = {
  id: 'currency-decimals',
  owner: '`currencyDecimals` (`@virtex/shared/money`), and `unitsPerOne` (`saas/contracts/billed-units.ts`) for what the payment provider counts',
  roots: ['apps/backend/api/src', 'apps/core/client-web/src', 'apps/pos/src', 'libs/shared'],
  extensions: ['.ts'],
  outside: [/^libs\/shared\/money\//, /\/saas\/contracts\/billed-units\.ts$/, /\/database\/migrations\//],
  pending: {},
  *find({ path, code }) {
    const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
    const found = [];
    (function visit(node) {
      if (ts.isArrayLiteralExpression(node) && node.elements.filter(isUnusual).length >= ENOUGH) {
        found.push({ at: node.getStart(), what: 'keeps a list of the currencies with other decimals', use: '`currencyDecimals(code)`' });
      }
      if (ts.isObjectLiteralExpression(node) && node.properties.filter((one) => isUnusual(one.name)).length >= ENOUGH) {
        found.push({ at: node.getStart(), what: 'keeps a table of the decimals of each currency', use: '`currencyDecimals(code)`' });
      }
      if (ts.isBinaryExpression(node) && COMPARES.has(node.operatorToken.kind) && [node.left, node.right].some((side) => ts.isStringLiteralLike(side) && UNUSUAL.has(side.text))) {
        found.push({ at: node.getStart(), what: 'asks for one of those currencies by its code', use: '`currencyDecimals(code)`' });
      }
      ts.forEachChild(node, visit);
    })(source);
    yield* found;
  },
};
