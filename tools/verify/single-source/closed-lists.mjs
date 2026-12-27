/**
 * Which values a field can take: the states of a document, the kinds of a movement, the reasons of a
 * refusal.
 *
 * The server declared them for the database and each client declared them again for its screens: 179
 * lists, some already different. The assistant's panel had no words for a draft being created, the
 * anomalies screen did not know one of the five categories, and a payslip showed a deduction without
 * saying what it was (audit 2026-12-27, FU-01).
 *
 * Caught: a list declared in an application whose values are those of a list in `libs/shared/types`,
 * and a list written twice in the applications, whether in two of them or in the same one: the errors
 * that stop a workflow from being published were kept by the validator and again by the service that
 * asks it. A declaration is an enum, a union of literals, or a constant array nobody typed. An array typed with the shared type is a choice among its
 * values, and the compiler already watches it.
 */
import ts from 'typescript';
import { ROOT, sourceFiles } from '../support/source-text.mjs';

const SHARED = 'libs/shared/types/src/lib';
const [API, WEB, TILL] = ['apps/backend/api/src/app', 'apps/core/client-web/src/app', 'apps/pos/src/app'];
const APPS = [API, WEB, TILL];
const ACCOUNTING = 'in the Accounting work';
/** Two values coincide by chance: «yes/no», «up/down», «read/write». */
const FEWEST = 3;
const MIGRATIONS = /\/database\/migrations\//;

const ofAccounting = (app, files) => Object.fromEntries(files.map((file) => [`${app}/${file}`, ACCOUNTING]));
const text = (node) => (node && ts.isStringLiteralLike(node) ? node.text : null);
const key = (values) => [...values].sort().join('|');

/** The closed lists a file declares: `{ name, values, at }`. */
function declaredIn({ path, text: content }) {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
  const found = [];
  const nameOf = (node) => {
    for (let parent = node; parent; parent = parent.parent) if (parent.name && ts.isIdentifier(parent.name)) return parent.name.text;
    return 'a list';
  };
  const keep = (node, values) => {
    if (values.length >= FEWEST && values.every((value) => value !== null)) found.push({ name: nameOf(node), values, at: node.getStart(source) });
  };
  /** `as const`, `new Set(…)` and `Object.freeze(…)` still leave it untyped; `satisfies X[]` or `: X[]` do not. */
  const typed = (node) => {
    const parent = node.parent;
    if (ts.isSatisfiesExpression(parent)) return true;
    if (ts.isAsExpression(parent)) return !ts.isConstTypeReference(parent.type) || typed(parent);
    if (ts.isNewExpression(parent)) return Boolean(parent.typeArguments?.some((type) => type.kind !== ts.SyntaxKind.StringKeyword)) || typed(parent);
    if (ts.isCallExpression(parent)) return !/freeze$/.test(parent.expression.getText(source)) || typed(parent);
    if (ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent)) return Boolean(parent.type) && !/\bstring\b/.test(parent.type.getText(source));
    return true;
  };
  const visit = (node) => {
    if (ts.isEnumDeclaration(node)) keep(node, node.members.map((member) => text(member.initializer)));
    //  `Pick<Branch, 'id' | 'name'>` names fields of a record, not values of one.
    else if (ts.isTypeReferenceNode(node) && /^(?:Pick|Omit)$/.test(node.typeName.getText(source))) return;
    else if (ts.isUnionTypeNode(node)) {
      const literal = node.types.filter((type) => !(ts.isLiteralTypeNode(type) && type.literal.kind === ts.SyntaxKind.NullKeyword) && type.kind !== ts.SyntaxKind.UndefinedKeyword);
      keep(node, literal.map((type) => (ts.isLiteralTypeNode(type) ? text(type.literal) : null)));
    } else if (ts.isArrayLiteralExpression(node) && !typed(node)) keep(node, node.elements.map(text));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Every list, by its values: the ones declared once for all, and where the applications declare each. */
let index = null;
function indexed() {
  if (index) return index;
  index = { shared: new Map(), apps: new Map(), files: new Map() };
  for (const file of sourceFiles(ROOT, [SHARED])) for (const list of declaredIn(file)) index.shared.set(key(list.values), `${list.name} (${file.path.slice('libs/shared/types/src/lib/'.length)})`);
  for (const file of sourceFiles(ROOT, APPS)) {
    //  A migration keeps the values of its day: it is history, not a second owner.
    if (MIGRATIONS.test(file.path)) continue;
    const lists = declaredIn(file);
    if (lists.length) index.files.set(file.path, lists);
    for (const list of lists) index.apps.set(key(list.values), [...(index.apps.get(key(list.values)) ?? []), { ...list, path: file.path }]);
  }
  return index;
}

export const rule = {
  id: 'closed-lists',
  owner: 'a list declared in libs/shared/types/src/lib/contracts',
  roots: APPS,
  extensions: ['.ts'],
  outside: [MIGRATIONS],
  pending: {
    ...ofAccounting(API, [
      'accounting/entities/fiscal-year.entity.ts',
      'audit/entities/proposed-adjustment.entity.ts',
      'chart-of-accounts/enums/account-enums.ts',
      'consolidation/consolidation.service.ts',
      'contracts/ledger-posting/ledger-posting.contract.ts',
      'contracts/ledger-posting/system-journals.ts',
      'fixed-assets/capitalization.service.ts',
      'fixed-assets/entities/fixed-asset-category.entity.ts',
      'fixed-assets/entities/fixed-asset-depreciation-run.entity.ts',
      'fixed-assets/entities/fixed-asset-event.entity.ts',
      'fixed-assets/entities/fixed-asset.entity.ts',
      'journal-entries/accounting-posting.port.ts',
      'journal-entries/dto/journal-entry-list-query.dto.ts',
      'journal-entries/entities/journal-entry.entity.ts',
      'journal-entries/entities/journal.entity.ts',
      'journal-entries/entities/recurring-journal-entry.entity.ts',
      'markets/contracts/returns.ts',
      'reconciliation/entities/bank-statement.entity.ts',
      'reconciliation/entities/bank-transaction.entity.ts',
      'reconciliation/entities/reconciliation-match.entity.ts',
      'reconciliation/parsers/bank-file-parsers.ts',
      'reconciliation/parsers/column-mapping.ts',
      'reconciliation/reconciliation-assist.service.ts',
      'reconciliation/reconciliation.service.ts',
      'treasury/entities/bank-account.entity.ts',
      'treasury/entities/bank.entity.ts',
    ]),
    ...ofAccounting(WEB, [
      'core/models/account.model.ts',
      'core/models/journal.model.ts',
      'features/accounting/consolidation/consolidation.service.ts',
      'features/accounting/data/audit-adjustments.service.ts',
      'features/accounting/data/fiscal-returns.service.ts',
      'features/accounting/data/fiscal-years.service.ts',
      'features/accounting/data/fixed-assets.service.ts',
      'features/accounting/data/journal-entries.service.ts',
      'features/accounting/data/reconciliation.service.ts',
      'features/accounting/data/recurring-entries.service.ts',
      'features/accounting/data/treasury.service.ts',
      'features/accounting/journal-entries/journal-entries.page.ts',
      'features/accounting/reconciliation/statement-import/statement-import.page.ts',
    ]),
    [`${API}/saas/saas.config.ts`]: 'FU-36, the currencies without cents',
    [`${WEB}/core/models/plan.model.ts`]: 'FU-36, the currencies without cents',
  },
  *find({ path }) {
    const { shared, apps, files } = indexed();
    for (const list of files.get(path) ?? []) {
      const own = shared.get(key(list.values));
      if (own) yield { at: list.at, what: `declares again the values of ${own} as «${list.name}»`, use: `${own.split(' ')[0]} from @virtex/shared/types` };
      else {
        const other = apps.get(key(list.values)).find((one) => one.path !== path || one.at !== list.at);
        if (other) yield { at: list.at, what: `declares «${list.name}», which is also ${other.name} in ${other.path}` };
      }
    }
  },
};
