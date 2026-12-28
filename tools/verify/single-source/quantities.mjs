/**
 * How much of a thing there is, what one of it costs, and when two of them are the same.
 *
 * `@virtex/shared/money` says it: six decimals, no tolerance. Until the audit of 27-dic-2026 (FU-12)
 * sixteen files rounded a quantity on their own and compared it with a tolerance of theirs —1e-9 in the
 * warehouse, 1e-7 at the till, 1e-6 in purchasing—, so that an order could be complete for one of
 * them and still owed for another; and what the server admitted was not what the form asked for.
 *
 * Caught:
 *  - a figure rounded to a number of decimals written there: each kind of figure has its own function;
 *  - a quantity rounded as if it were money, to the hundredth;
 *  - a comparison with a tolerance: what is rounded compares exactly;
 *  - a field that says «more than none» with the smallest number it can think of, which the screen then
 *    repeats to a person, and adds at each press of an arrow key;
 *  - a quantity or a price per unit of a request checked with rules of its own.
 */
const ARGUMENT = String.raw`(?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*`;
const TINY = String.raw`(?:1e-(?:[5-9]|1\d)|0?\.0{4,}[1-9]\d*)\b`;

export const rule = {
  id: 'quantities',
  owner: '`roundQuantity`, `sameQuantity`, `exceedsQuantity`, `quantityLeft`, `roundUnitPrice`, `roundRatio`, `roundFraction`, `roundExchangeRate` (`@virtex/shared/money`)',
  roots: ['apps/backend/api/src', 'apps/core/client-web/src', 'apps/pos/src', 'libs/shared'],
  extensions: ['.ts', '.html'],
  outside: [
    /^libs\/shared\/money\//,
    // An authority says the decimals of its own file.
    /^libs\/shared\/ecf\//,
    /\/einvoicing\/regimes\//,
    /\/database\/migrations\//,
  ],
  patterns: [
    { pattern: new RegExp(String.raw`\b(?:roundAmount|roundTyped)\(${ARGUMENT},\s*[3-8]\s*\)`, 'g'), what: 'rounds a figure to decimals of its own' },
    {
      pattern: /\b(?:roundAmount|roundTyped|roundToCurrency)\((?![^;\n]*(?:\*|price|cost|amount|value|total))[^;\n]*quantity/gi,
      what: 'rounds a quantity as if it were money',
    },
    { pattern: new RegExp(String.raw`(?:[<>]=?|[-+]|\b\w*(?:EPSILON|TOLERANCE)\w*\s*=)\s*${TINY}`, 'gi'), what: 'compares with a tolerance' },
    {
      pattern: /(?:@Min|\bValidators\.min)\(\s*0?\.0{3,}1\b|\b(?:min|step)="0?\.0{5,}1"|\bmin="0?\.0{3,}1"/g,
      what: 'says «more than none» with the smallest number',
      use: '`@IsQuantity()` or `@IsUnitPrice(\'some\')` in a request, `quantityField()` or `unitPriceField(\'some\')` in a form, and `min="0" step="any"` in its input',
    },
    {
      pattern: /@IsNumber\([^;]*?\n\s*(?:readonly )?(?:\w*[qQ]uantity\w*|\w*[uU]nit(?:Price|Cost))[?!]?:\s*number/g,
      what: 'checks a quantity or a price per unit with rules of its own',
      use: '`@IsQuantity()` or `@IsUnitPrice()` (`common/validators/quantity`)',
    },
  ],
  pending: Object.fromEntries(
    [
      'apps/backend/api/src/app/consolidation/consolidation.service.ts',
      'apps/backend/api/src/app/fixed-assets/capitalization.service.ts',
      'apps/backend/api/src/app/fixed-assets/depreciation-schedule.ts',
      'apps/backend/api/src/app/fixed-assets/dto/fixed-asset.dto.ts',
      'apps/backend/api/src/app/fixed-assets/fixed-asset-events.service.ts',
      'apps/backend/api/src/app/fixed-assets/fixed-assets.service.ts',
      'apps/backend/api/src/app/journal-entries/dto/recurring-and-templates.dto.ts',
      'apps/backend/api/src/app/journal-entries/journal-entries.service.ts',
      'apps/core/client-web/src/app/features/accounting/fixed-assets/fixed-asset-category-form.page.html',
      'apps/core/client-web/src/app/features/accounting/fixed-assets/fixed-asset-category-form.page.ts',
      'apps/core/client-web/src/app/features/accounting/fixed-assets/fixed-asset-event.page.html',
      'apps/core/client-web/src/app/features/accounting/fixed-assets/fixed-asset-form.page.html',
      'apps/core/client-web/src/app/features/accounting/fixed-assets/fixed-asset-form.page.ts',
      'apps/core/client-web/src/app/features/accounting/fixed-assets/fixed-asset.page.ts',
    ].map((path) => [path, 'the Accounting session']),
  ),
};
