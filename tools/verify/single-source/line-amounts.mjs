/**
 * What a line of a document comes to: its quantity at its price, less its discount, plus its tax.
 *
 * `@virtex/shared/money` works it out, for the server, the web and the till. Until the audit of
 * 27-dic-2026 it was written again in forty-seven places: the till rounded a sale in Chilean pesos to
 * cents that do not exist and its server agreed with it, while the invoice did not (FU-11); purchasing
 * had it nine times, one of them without the tax, so an order was approved for less than it cost (FU-44).
 *
 * Caught, outside that library:
 *  - a quantity multiplied by a price, in code or inside a query;
 *  - an amount multiplied by the rate of a tax, of a discount or of a withholding.
 *
 * A quantity at its COST is a value of the stock and not of a line: it has its own answer (FU-17).
 */
import ts from 'typescript';

const PRICE = /price/i;
const QUANTITY = /quantity|qty|^units$/i;
const RATE = /(?:tax|itbis|iva|vat|discount|withholding)\w*(?:rate|percent|pct)$/i;
const IN_QUERY = /(?:quantity|qty)"?\)?[^*\n]{0,12}\*\s*[^,\n]{0,40}price|price"?\)?[^*\n]{0,12}\*\s*[^,\n]{0,40}(?:quantity|qty)/gi;
const LINE = '`lineAmount`, `lineAmounts` or, in a form, `typedLineAmounts`';

/** The two figures a node multiplies, by an operator or by the library's exact product. */
function factors(node) {
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AsteriskToken) return [node.left, node.right];
  if (ts.isCallExpression(node) && node.expression.getText() === 'multiplyAmount') return [node.arguments[0], node.arguments[1]];
  return null;
}

/** The names a factor is made of: `Number(line['unitPrice'] ?? 0)` is `Number`, `line`, `unitPrice`. */
function names(node) {
  const found = [];
  (function visit(at) {
    if (ts.isIdentifier(at) || ts.isStringLiteralLike(at)) found.push(at.text);
    ts.forEachChild(at, visit);
  })(node);
  return found;
}

export const rule = {
  id: 'line-amounts',
  owner: '`lineAmounts`, `documentAmounts`, `chargedLines`, `refundOf` and `shareOf` (`@virtex/shared/money`)',
  roots: ['apps/backend/api/src', 'apps/core/client-web/src', 'apps/pos/src', 'libs/shared'],
  extensions: ['.ts'],
  outside: [
    /^libs\/shared\/money\//,
    // An authority says how the figures of its own document are worked out, and rounds them its way.
    /^libs\/shared\/ecf\//,
    /\/einvoicing\/regimes\//,
    /\/markets\/[a-z]{2}\//,
    /\/database\/migrations\//,
  ],
  pending: {},
  *find({ path, code }) {
    const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);
    const found = [];
    (function visit(node) {
      const pair = factors(node);
      if (pair?.[0] && pair[1]) {
        const [one, other] = pair.map(names);
        const say = (what, use) => found.push({ at: node.getStart(), what, use });
        const are = (left, right) => (one.some((name) => left.test(name)) && other.some((name) => right.test(name))) || (other.some((name) => left.test(name)) && one.some((name) => right.test(name)));
        if (are(QUANTITY, PRICE)) say('multiplies a quantity by its price', LINE);
        else if ([one, other].some((of) => of.some((name) => RATE.test(name))) && !pair.some(ts.isNumericLiteral)) say('works out the part a rate takes', '`lineAmounts` for a line, `shareOf` for any other amount');
      }
      if ((ts.isTemplateExpression(node) || ts.isStringLiteralLike(node))) {
        for (const match of node.getText().matchAll(IN_QUERY)) found.push({ at: node.getStart() + match.index, what: 'multiplies a quantity by its price inside a query', use: 'the lines, and `documentAmounts` over them' });
      }
      ts.forEachChild(node, visit);
    })(source);
    yield* found;
  },
};
