/**
 * How a screen reads from the server.
 *
 * Each screen subscribed by itself and kept its own data, wait and failure. 143 of 196 let an old
 * answer win: «Cobrada» was asked for, then «Todos», and if the first took longer its rows stayed
 * under the name of the second. Others filled their `error` branch with an empty list, which is how
 * «no hay productos con poco stock» was said when the question had failed (audit 2026-12-27, FU-48).
 *
 * Caught: a GET whose answer the web awaits by itself —`subscribe`, `firstValueFrom`, `toSignal`,
 * `| async`— outside `core/http/reads`. A GET is found where it is sent, and followed through every
 * method that hands it on. A download is not a screen's data: what answers a `blob` or text is left
 * out. A guard, a resolver or a method that RETURNS a read awaits nothing, and is not caught either.
 */
import ts from 'typescript';
import { ROOT, sourceFiles } from '../support/source-text.mjs';

const WEB = 'apps/core/client-web/src/app';

/** Being rewritten in the Accounting work, which moves them. */
const PENDING = [
  'features/accounting/account-form/account-form.page.ts',
  'features/accounting/audit-adjustments/audit-adjustment-detail/audit-adjustment-detail.page.ts',
  'features/accounting/audit-adjustments/audit-adjustment-form/audit-adjustment-form.page.ts',
  'features/accounting/audit-adjustments/audit-adjustments.page.ts',
  'features/accounting/budgets/budget-form.page.ts',
  'features/accounting/budgets/budgets.page.ts',
  'features/accounting/chart-of-accounts/segment-configuration/segment-configuration.page.ts',
  'features/accounting/closing/annual-close/annual-close.page.ts',
  'features/accounting/closing/checklist/checklist.page.ts',
  'features/accounting/consolidation/consolidation.page.ts',
  'features/accounting/daily-journal/daily-journal.page.ts',
  'features/accounting/dimensions/dimension-filter.component.ts',
  'features/accounting/dimensions/dimension-tags.component.ts',
  'features/accounting/dimensions/dimensions.page.ts',
  'features/accounting/entry-templates/entry-template-form.page.ts',
  'features/accounting/entry-templates/entry-templates.page.ts',
  'features/accounting/fiscal-returns/fiscal-returns.page.ts',
  'features/accounting/fixed-assets/depreciation-run-detail.page.ts',
  'features/accounting/fixed-assets/depreciation-run.page.ts',
  'features/accounting/fixed-assets/depreciation-runs.page.ts',
  'features/accounting/fixed-assets/fixed-asset-capitalization.page.ts',
  'features/accounting/fixed-assets/fixed-asset-categories.page.ts',
  'features/accounting/fixed-assets/fixed-asset-category-form.page.ts',
  'features/accounting/fixed-assets/fixed-asset-class-revaluation.page.ts',
  'features/accounting/fixed-assets/fixed-asset-dispose.page.ts',
  'features/accounting/fixed-assets/fixed-asset-event.page.ts',
  'features/accounting/fixed-assets/fixed-asset-form.page.ts',
  'features/accounting/fixed-assets/fixed-asset-reconciliation.page.ts',
  'features/accounting/fixed-assets/fixed-asset.page.ts',
  'features/accounting/fixed-assets/fixed-assets.page.ts',
  'features/accounting/fixed-assets/tax-depreciation.page.ts',
  'features/accounting/general-ledger/general-ledger.page.ts',
  'features/accounting/inflation-adjustment/inflation-adjustment.page.ts',
  'features/accounting/journal-entries/journal-entries.page.ts',
  'features/accounting/journal-entry-form/journal-entry-form.page.ts',
  'features/accounting/journal-form/journal-form.page.ts',
  'features/accounting/journal-list/journal-list.page.ts',
  'features/accounting/ledger-form/app-ledger-form-page.ts',
  'features/accounting/ledger-list/ledger-list.page.ts',
  'features/accounting/merge-accounts/merge-accounts.page.ts',
  'features/accounting/partner-ledger/partner-ledger.page.ts',
  'features/accounting/periods/periods.page.ts',
  'features/accounting/reconciliation/account-reconciliation/account-reconciliation.page.ts',
  'features/accounting/reconciliation/statement-import/statement-import.page.ts',
  'features/accounting/recurring/recurring-entries.page.ts',
  'features/accounting/recurring/recurring-entry-form.page.ts',
  'features/accounting/state/chart-of-accounts.state.ts',
  'features/accounting/treasury/bank-account-form/bank-account-form.page.ts',
  'features/accounting/treasury/treasury.page.ts',
  'features/accounting/variance-analysis/variance-analysis.page.ts',
  'features/reports/financial-statements/balance-sheet/balance-sheet.page.ts',
  'features/reports/financial-statements/cash-flow/cash-flow.page.ts',
  'features/reports/financial-statements/income-statement/income-statement.page.ts',
  'features/reports/financial-statements/trial-balance/trial-balance.page.ts',
];

const WRITES = /\bhttp(?:Client)?\s*\.\s*(?:post|put|patch|delete|request)\b/i;
/** A method that keeps what it asked for before handing it on says so in its type. */
const GIVES_ANSWER = /^Observable</;
const FILE_ANSWER = /responseType:\s*['"](?:blob|text|arraybuffer)['"]/;
/** Who asks, drops what is late and keeps the three states: a read handed to them is in good hands. */
const OWNERS = new Set(['refreshable', 'answersByKey']);
const AWAITS = new Set(['firstValueFrom', 'lastValueFrom', 'toSignal']);
const RESOURCES = new Set(['rxResource', 'httpResource', 'resource']);
/** What makes an observable of others; any other plain call —`computed`, `signal`— holds a value. */
const COMBINES = new Set(['defer', 'forkJoin', 'merge', 'concat', 'combineLatest', 'race', 'iif', 'from', 'zip']);
/** The session has a service that keeps it, renews it and tells everybody: reading it again is telling it to. */
const SESSION = 'AuthService';

const nameOf = (node) => (node && (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isPrivateIdentifier(node)) ? node.text : undefined);
const isFunction = (node) => !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
const calledName = (call) => (ts.isIdentifier(call.expression) ? call.expression.text : undefined);

/** Every node, without entering what the owners are given. */
function visit(node, look) {
  if (ts.isCallExpression(node) && OWNERS.has(calledName(node))) return;
  look(node);
  ts.forEachChild(node, (child) => visit(child, look));
}

/** What a call awaits, when it is one that awaits an answer. */
function awaitedBy(call) {
  if (AWAITS.has(calledName(call))) return call.arguments[0];
  return ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'subscribe' ? call.expression.expression : undefined;
}

const sources = new Map();
const parse = (path, text) => {
  if (!sources.has(path)) sources.set(path, ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true));
  return sources.get(path);
};

/** The class `inject(X)` gives, wherever it is written. */
const injected = (node) => (node && ts.isCallExpression(node) && calledName(node) === 'inject' && ts.isIdentifier(node.arguments[0] ?? node) ? node.arguments[0].text : undefined);

/** Class → { parent, members, types }: what each one is made of, for the whole of the web. */
const classes = (() => {
  let found;
  return () => {
    if (found) return found;
    found = new Map();
    for (const { path, text } of sourceFiles(ROOT, [WEB])) {
      const read = (node) => {
        if (ts.isClassDeclaration(node) && node.name) {
          const members = new Map();
          const types = new Map();
          for (const member of node.members) {
            if (ts.isConstructorDeclaration(member)) {
              for (const parameter of member.parameters) {
                if (parameter.type && ts.isTypeReferenceNode(parameter.type)) types.set(nameOf(parameter.name), parameter.type.typeName.getText());
              }
              continue;
            }
            const name = nameOf(member.name);
            if (!name) continue;
            members.set(name, member);
            const type = injected(member.initializer) ?? (member.type && ts.isTypeReferenceNode(member.type) ? member.type.typeName.getText() : undefined);
            if (type) types.set(name, type);
          }
          const parent = node.heritageClauses?.find((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword)?.types[0].expression.getText();
          found.set(node.name.text, { parent, members, types });
        }
        ts.forEachChild(node, read);
      };
      read(parse(path, text));
    }
    return found;
  };
})();

const lookUp = (className, what, name) => {
  for (let current = classes().get(className); current; current = classes().get(current.parent)) {
    if (current[what].has(name)) return current[what].get(name);
  }
  return undefined;
};

/** What a function gives back: its expression, or what each of its own `return` says. */
function returned(fn) {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const found = [];
  const look = (node) => {
    if (ts.isReturnStatement(node) && node.expression) found.push(node.expression);
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, look);
  };
  ts.forEachChild(fn.body, look);
  return found;
}

/** Whether `Class.member` asks the server for something a screen would show, itself or through another. */
const known = new Map();
function isRead(className, name) {
  const key = `${className}.${name}`;
  if (known.has(key)) return known.get(key);
  known.set(key, false); // One that ends in itself answers nothing.
  const member = lookUp(className, 'members', name);
  const fn = member && (ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member) ? member : isFunction(member.initializer) ? member.initializer : undefined);
  const answer = fn
    ? !WRITES.test(fn.getText()) && (returned(fn).some((given) => !!readIn(given, className)) || (GIVES_ANSWER.test(fn.type?.getText() ?? '') && !!readIn(fn.body, className)))
    : !!member?.initializer && !holdsValue(member.initializer) && !!readIn(member.initializer, className);
  known.set(key, answer);
  return answer;
}

const holdsValue = (given) => ts.isCallExpression(given) && ts.isIdentifier(given.expression) && !COMBINES.has(given.expression.text);

/** The class an expression is of: `this`, `this.api`, `inject(Api)`, or a variable that was given one. */
function classOf(node, className) {
  if (node.kind === ts.SyntaxKind.ThisKeyword) return className;
  if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword) return lookUp(className, 'types', node.name.text);
  if (ts.isIdentifier(node)) {
    const given = declared(node);
    return given && !ts.isIdentifier(given) ? classOf(given, className) : undefined;
  }
  return injected(node);
}

/** What the variable a name stands for was given, in the function it is written in or around it. */
function declared(identifier) {
  for (let scope = identifier.parent; scope; scope = scope.parent) {
    if (!ts.isBlock(scope) && !ts.isSourceFile(scope) && !ts.isCaseClause(scope)) continue;
    for (const statement of scope.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const found = statement.declarationList.declarations.find((one) => nameOf(one.name) === identifier.text);
      if (found) return found.initializer;
    }
  }
  return undefined;
}

/** The first read inside an expression, named; nothing when it has none. */
function readIn(expression, className, followed = new Set()) {
  let found;
  // What is awaited further in is found where it is awaited.
  const search = (node) => {
    if (found || (ts.isCallExpression(node) && (OWNERS.has(calledName(node)) || awaitedBy(node)))) return;
    look(node);
    ts.forEachChild(node, search);
  };
  const look = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { expression: owner, name } = node.expression;
      if (name.text === 'get' && (/^(?:this\.)?http(?:Client)?$/i.test(owner.getText()) || classOf(owner, className) === 'HttpClient')) {
        if (!FILE_ANSWER.test(node.getText())) found = 'a GET';
        return;
      }
      const of = classOf(owner, className);
      if (of && of !== SESSION && isRead(of, name.text)) found = `${of}.${name.text}`;
    } else if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword && !ts.isCallExpression(node.parent)) {
      const member = lookUp(className, 'members', node.name.text);
      if (member && ts.isPropertyDeclaration(member) && !isFunction(member.initializer) && isRead(className, node.name.text)) found = `${className}.${node.name.text}`;
    } else if (ts.isIdentifier(node) && node.parent.name !== node) {
      const given = declared(node);
      if (!given || followed.has(given) || isFunction(given) || holdsValue(given)) return;
      found = readIn(given, className, followed.add(given));
    }
  };
  search(expression);
  return found;
}

const enclosingClass = (node) => {
  let at = node;
  while (at && !ts.isClassDeclaration(at)) at = at.parent;
  return at?.name?.text;
};

export const rule = {
  id: 'screen-reads',
  owner: 'refreshable (core/http/reads), or a panel that takes its `[read]`',
  roots: [WEB],
  extensions: ['.ts', '.html'],
  outside: [/\/core\/http\/reads\//],
  pending: Object.fromEntries(PENDING.map((path) => [`${WEB}/${path}`, 'in the Accounting work'])),
  *find({ path, text, code }) {
    for (const match of code.matchAll(/\|\s*async\b/g)) yield { at: match.index, what: 'awaits an answer in the template' };
    if (path.endsWith('.html')) return;
    const found = [];
    const add = (node, what) => found.push({ at: node.getStart(), what });
    visit(parse(path, text), (node) => {
      if (!ts.isCallExpression(node)) return;
      const name = calledName(node);
      if (RESOURCES.has(name)) return add(node, `reads with ${name}`);
      const awaited = awaitedBy(node);
      const read = awaited && readIn(awaited, enclosingClass(node));
      if (read) add(node, `awaits ${read} by hand`);
    });
    yield* found;
  },
};
