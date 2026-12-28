/**
 * What the things the product writes look like: a date, a month, a country, a currency, an identifier,
 * an address, an account number. And the calendar's arithmetic, which goes with them.
 *
 * Each place kept its own rule, and the rules disagreed: a date field took «2026» alone, an address the
 * screen accepted was refused on saving, a supplier's IBAN was stored with its check digits wrong, and
 * `setMonth(-1)` on the 31st gave the same month (audit 2026-12-27, FU-10).
 *
 * Caught, outside the library:
 *
 *  - the names and the arithmetic that answer it some other way (`PATTERNS`);
 *  - a regular expression that recognises one of them, whatever it is written like: it is not read, it is
 *    TRIED. One that takes every example of a format and none of what is not one is a rule of that format;
 *  - a long regular expression written twice, whatever it recognises: the second one will be changed alone.
 */
import ts from 'typescript';

const LIBRARY = '`@virtex/shared/formats`';
const ACCOUNTING = 'in the Accounting work';
/** Shorter ones are punctuation (`/\s+/g`), and say the same thing everywhere. */
const SHORTEST_REPEATED = 16;

const PATTERNS = [
  { pattern: /\bIs(?:DateString|ISO8601)\(/g, what: 'takes a year alone, or an instant, for a date', use: '`@IsIsoDate()`, or `@IsIsoInstant()` for a moment' },
  { pattern: /\b(?:IsEmail\(|Validators\.email\b)/g, what: 'has its own idea of an address', use: '`@IsEmailAddress()`; `emailField` in a form' },
  { pattern: /\bIs(?:ISO31661Alpha[23]|ISO4217CurrencyCode|IBAN|BIC|PhoneNumber|MobilePhone)\(/g, what: 'has its own idea of a code or a number', use: 'the decorators of `common/validators/formats.ts`' },
  { pattern: /@Length\((?:2, 2|3, 3)\b/g, what: 'takes any letters for a code', use: '`@IsCountryCode()` or `@IsCurrencyCode()`' },
  { pattern: /\.normalize\('NFK?D'\)/g, what: 'takes the accents off by hand', use: '`withoutAccents`, `comparable` or `slugOf`' },
  { pattern: /\b86_?400_?000\b|\b24 \* (?:60 \* 60|3_?600)\b|\b60 \* 60 \* 24\b/g, what: 'writes the length of a day', use: '`DAY_MS`, or `addDays` for a date' },
  { pattern: /\.set(?:UTC)?(?:Date|Month|FullYear)\(/g, what: 'moves a date by hand', use: '`addDays`, `addMonths` or `shiftMonth`' },
  { pattern: /\.toISOString\(\)\s*\.(?:slice|substring|split)\(/g, what: 'cuts a date out of an instant', use: '`zonedDate(timeZone, at)`' },
  { pattern: /@(?:Query|Param)\('(?:\w*(?:[dD]ate|[cC]ountry(?:Code)?|[cC]urrency(?:Code)?|[eE]mail)|on|asOf|from|to)'\)/g, what: 'takes a value from the address without checking what it is', use: 'a class with the decorators of `common/validators/formats.ts` (`CountryQueryDto`)' },
  { pattern: /from '(?:date-fns|luxon|moment|dayjs)(?:\/[^']*)?'/g, what: 'brings a second calendar', use: LIBRARY },
];

/**
 * What each format takes and refuses, by example. `owner` is what to use, and `at` where that is when it is
 * not in the library. `sees` is a rule of it as somebody would write one, which has to be caught.
 */
const FORMATS = [
  { of: 'a date', sees: /^\d{4}-\d{2}-\d{2}$/, owner: '`isIsoDate`, `leadingIsoDate` or `datePartsOf`', takes: ['2026-09-14', '1999-12-31'], refuses: ['2026', '14-09-2026', 'ab-cd-ef', 'hello', '12-34'] },
  { of: 'an instant', sees: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/, owner: '`isIsoInstant`', takes: ['2026-09-14T20:30:05Z', '1999-12-31T00:00:00.000Z'], refuses: ['2026-09-14', '2026', 'hello', 'aTb'] },
  { of: 'a month', sees: /^\d{4}-(0[1-9]|1[0-2])$/, owner: '`isIsoMonth` or `monthPartsOf`', takes: ['2026-09', '1999-12'], refuses: ['2026', '09-2026', 'ab-cd', 'hello', '12-34'] },
  { of: 'a date written with the day first', sees: /^\d{2}-\d{2}-\d{4}$/, owner: '`dateFromDayFirst`', takes: ['14-09-2026', '31-12-1999'], refuses: ['2026-09-14', '2026', 'hello', '12-34'] },
  { of: 'a date written with the day first', sees: /^\d{2}\/\d{2}\/\d{4}$/, owner: '`dateFromDayFirst`', takes: ['14/09/2026', '31/12/1999'], refuses: ['2026/09/14', '2026', 'hello', '12/34'] },
  { of: 'a country', sees: /^[A-Z]{2}$/, owner: '`isCountryCode` or `countryCodeOf`; `isLanguageCode` for a language', takes: ['DO', 'US'], refuses: ['D', 'DOM', '12', 'D1'] },
  { of: 'a country or a language', sees: /^[a-z]{2}$/, owner: '`countryCodeOf`; `isLanguageCode` for a language', takes: ['do', 'es'], refuses: ['d', 'dom', '12', 'd1'] },
  { of: 'a currency', sees: /^[A-Z]{3}$/, owner: '`isCurrencyCode` or `currencyCodeOf`', takes: ['DOP', 'USD'], refuses: ['DO', 'DOPE', '123', 'D1P'] },
  { of: 'an identifier', sees: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, owner: '`isUuid`', takes: ['0f8fad5b-d9cb-469f-a165-70867728950e', '1b4e28ba-2fa1-11d2-883f-0016d3cca427'], refuses: ['hello', '2026-09-14', '0f8fad5b'] },
  { of: 'an address', sees: /^[^\s@]+@[^\s@]+$/, owner: '`isEmailAddress` or `emailOf`', takes: ['ana@empresa.do', 'a.b@x.com'], refuses: ['ana', 'empresa.do', '@', 'ana@'] },
  { of: 'a telephone', sees: /^\+?[\d\s().-]{7,}$/, owner: '`isPhoneText`', takes: ['+1 809 555 1234', '(809) 555-1234'], refuses: ['hello', 'abc 555 1234', '12'] },
  { of: 'an IBAN', sees: /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/, owner: '`isIban`', takes: ['DO28BAGR00000001212453611324', 'GB29NWBK60161331926819'], refuses: ['hello', '123456789', 'DO', 'ABCDEFGHIJKLMNOPQRST', '12345678901234567890'] },
  { of: 'a bank', sees: /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, owner: '`isBic`', takes: ['BPDODOSX', 'DEUTDEFF500'], refuses: ['BPDODOS', '12345678', 'hello'] },
  { of: 'a decimal number', sees: /^-?\d+(\.\d+)?$/, owner: '`isDecimalText`', takes: ['12.50', '-3', '0'], refuses: ['abc', '1,5', '', '1.2.3', 'a1'] },
  { of: 'a Dominican tax number', sees: /^(\d{9}|\d{11})$/, owner: '`isTaxIdShaped` of `@virtex/shared/ecf`', at: 'libs/shared/ecf/src/lib/dominican-tax-id.ts', takes: ['101000001', '00100000001'], refuses: ['12345678', '1234567890', 'hello', '123456789012'] },
];

/** What no format takes: an expression that takes one of these looks for a sign, not for a format. */
const NOISE = ['a1', '1a', 'a:b', 'a.b', 'a b', '(a)', 'a-b', 'a+b', '1:2', '%'];

/** The regular expressions a file writes. */
function expressions({ path, text }) {
  if (!text.includes('/')) return [];
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const [, body, flags] = /^\/([\s\S]*)\/([a-z]*)$/.exec(node.text);
      found.push({ at: node.getStart(source), body, flags, written: node.text });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** The format an expression is a rule of, found by trying it. */
function formatOf({ body, flags }) {
  const expression = new RegExp(body, flags.replace(/[gy]/g, ''));
  const takes = (sample) => expression.test(sample);
  return FORMATS.find((format) => format.takes.every(takes) && ![...format.refuses, ...NOISE].some(takes));
}

// A rule that sees nothing passes for ever.
for (const format of FORMATS) {
  if (formatOf({ body: format.sees.source, flags: format.sees.flags }) !== format) {
    throw new Error(`The examples of ${format.of} do not catch ${format.sees}.`);
  }
}

const inAccounting = (folder, paths) => Object.fromEntries(paths.map((path) => [`${folder}${path}`, ACCOUNTING]));

export const rule = {
  id: 'formats',
  owner: LIBRARY,
  roots: ['apps/backend/api/src', 'apps/core/client-web/src/app', 'apps/pos/src/app', 'libs/shared'],
  extensions: ['.ts'],
  outside: [/^libs\/shared\/formats\//, /\/database\/migrations\//, /^apps\/backend\/api\/src\/app\/common\/validators\/formats\.ts$/, /jest\.config/],
  pending: {
    ...inAccounting('apps/backend/api/src/app/', [
      'accounting/dto/general-ledger-query.dto.ts',
      'accounting/dto/ledger.dto.ts',
      'accounting/period-closing.service.ts',
      'accounting/period-status.ts',
      'analytical-reporting/analytical-reporting.service.ts',
      'analytical-reporting/dto/analytical-query.dto.ts',
      'audit/dto/proposed-adjustment.dto.ts',
      'budgets/dto/budget-variance.dto.ts',
      'budgets/dto/budget-vs-actual.dto.ts',
      'budgets/dto/create-budget.dto.ts',
      'chart-of-accounts/chart-of-accounts.service.ts',
      'chart-of-accounts/dto/account-choices.dto.ts',
      'chart-of-accounts/dto/account-import-row.dto.ts',
      'chart-of-accounts/dto/create-account.dto.ts',
      'consolidation/dto/run-consolidation.dto.ts',
      'dimensions/dto/dimension.dto.ts',
      'fixed-assets/dto/fixed-asset-category.dto.ts',
      'fixed-assets/dto/fixed-asset.dto.ts',
      'fixed-assets/fixed-assets.service.ts',
      'intercompany/dto/create-intercompany-transaction.dto.ts',
      'journal-entries/auto-reversal.service.ts',
      'journal-entries/dto/audit-adjustment.dto.ts',
      'journal-entries/dto/create-journal-entry.dto.ts',
      'journal-entries/dto/general-ledger-report.dto.ts',
      'journal-entries/dto/journal-entry-actions.dto.ts',
      'journal-entries/dto/journal-report.dto.ts',
      'journal-entries/dto/opening-balance-row.dto.ts',
      'journal-entries/dto/period-end-adjustment.dto.ts',
      'journal-entries/dto/reclassification-entry.dto.ts',
      'journal-entries/journal-entries.service.ts',
      'journal-entries/journal-entry-import.service.ts',
      'journal-entries/parsers/file-parser.service.ts',
      'reconciliation/dto/upload-statement.dto.ts',
      'reconciliation/parsers/bank-file-parsers.ts',
      'reconciliation/parsers/column-mapping.ts',
      'reconciliation/parsers/csv-parser.service.ts',
      'reconciliation/reconciliation.service.ts',
      'treasury/dto/bank-account.dto.ts',
      'treasury/dto/bank.dto.ts',
      'treasury/dto/create-bank-transfer.dto.ts',
    ]),
    ...inAccounting('apps/core/client-web/src/app/features/accounting/', [
      'account-form/account-form.page.ts',
      'audit-adjustments/audit-adjustment-form/audit-adjustment-form.page.ts',
      'budgets/budget-form.page.ts',
      'data/dimensions.service.ts',
      'fixed-assets/depreciation-run.page.ts',
      'fixed-assets/fixed-asset-category-form.page.ts',
      'fixed-assets/fixed-asset-reconciliation.page.ts',
      'fixed-assets/tax-depreciation.page.ts',
      'general-ledger/general-ledger.page.ts',
      'journal-entries/import/import.page.ts',
    ]),
    ...inAccounting('', ['libs/shared/types/src/lib/accounting/inflation-restatement.contract.ts']),
  },
  *find(file) {
    for (const { pattern, what, use } of PATTERNS) {
      for (const match of file.code.matchAll(pattern)) yield { at: match.index, what, use };
    }
    for (const expression of expressions(file)) {
      const format = formatOf(expression);
      if (format && format.at !== file.path) yield { at: expression.at, what: `recognises ${format.of} its own way (\`${expression.written}\`)`, use: format.owner };
    }
  },
  *across(files) {
    const written = new Map();
    for (const file of files) {
      for (const { at, written: text } of expressions(file)) {
        if (text.length < SHORTEST_REPEATED) continue;
        written.set(text, [...(written.get(text) ?? []), { file, at }]);
      }
    }
    for (const [text, places] of written) {
      if (places.length < 2) continue;
      // Of two copies, the one that goes is the one somebody is already correcting.
      const kept = places.filter(({ file }) => !(file.path in this.pending));
      for (const { file, at } of kept.length === 1 ? places.filter((place) => place !== kept[0]) : places) {
        const other = kept.find((place) => place.at !== at || place.file !== file) ?? places.find((place) => place.at !== at || place.file !== file);
        yield { file, at, what: `writes \`${text}\` again, as ${other.file.path}:${other.file.lineAt(other.at)} does`, use: 'one constant or function with a name' };
      }
    }
  },
};
