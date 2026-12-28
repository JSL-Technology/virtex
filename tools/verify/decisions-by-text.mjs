#!/usr/bin/env node
/**
 * Fails the build when the code decides something by what a text written for people says.
 *
 * ## Why this exists
 *
 * The approvals centre took as the amount of a process the first number whose name matched
 * `/amount|total|monto|importe/i`: a trip of twelve days asked for «12» where it cost 185,000 pesos,
 * and in the company's currency whatever the process said. The folder of templates was found by being
 * called «Plantillas», and who owns a company by the name of a role. Each of those texts is somebody's
 * to rename, to translate or to repeat, and none of them says it decides anything (audit of
 * 28-dic-2026, SD-01, SD-06 and SD-18).
 *
 * What the code needs to know about a record is a column, a type or a key of its own: `system_role` in
 * an account, `decisionAmount` in a variable. The name goes on being the person's.
 *
 * ## What it catches
 *
 * With the types of the compiler: a comparison, a `switch`, `includes`, `startsWith`, `endsWith`,
 * `match`, a regular expression, a TypeORM filter or SQL that sets a field of free text (`TEXTS`)
 * against a value written in the code. A field whose type is a closed list is a list, not a text.
 *
 * Out of its reach: what a template (`.html`) compares, and a text that reached a variable of another
 * name first.
 *
 * `text-decision-allow: <reason>` on the line, or within the three above, excuses one; `WRITTEN_BY_CODE`
 * holds the types whose name is not a person's.
 */
import { dirname, join, relative } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ts = createRequire(join(ROOT, 'package.json'))('typescript');
const PROJECTS = ['apps/backend/api', 'apps/core/client-web', 'apps/pos'];
const MARKER = 'text-decision-allow';
const NOT_READ = /\.(spec|testing|eval)\.ts$|\/migrations\/|\/testing\/|\/ai-evaluation\//;

const TEXTS =
  /^(name|title|description|label|notes?|reason|comment|jobTitle|department|position|companyName|commercialName|legalName|roleName|accountName|bankName|text|message|fileName|industry|category|zone|displayName|subject)$/;
const IN_SQL = /\b(?:"?\w+"?\.)?"?(?:name|title|description|label|notes|reason)"?\s*(?:=|ILIKE|LIKE|~\*?|IN\s*\()\s*'[^']+'/i;

/** Types that have a `name` or a `message` no person of the company writes. */
const WRITTEN_BY_CODE = {
  Error: 'the class of a failure',
  DOMException: 'the class of a failure',
  ErrorEvent: 'what the browser says of a failure',
  Job: 'the name the code gave the job when it queued it',
  File: 'the extension of a file, which is all the browser knows of it before reading it',
  SchemaChild: 'an element of the official schema',
  CompoundEntry: 'a part of the Office format',
};

const ACCOUNTING = 'in the Accounting work';
/** What still decides by a text, and where it is corrected. One that no longer does must go. */
const PENDING = {
  'apps/backend/api/src/app/markets/do/returns/income-tax-ir2.ts': ACCOUNTING,
  'apps/core/client-web/src/app/features/accounting/reconciliation/statement-import/statement-import.page.ts': ACCOUNTING,
  'apps/backend/api/src/app/roles/tenant-roles.provisioning.ts': 'SD-18, block 5: the factory role carries its key',
  'apps/backend/api/src/app/auth/policies/is-organization-owner.policy.ts': 'SD-18, block 5: the factory role carries its key',
  'apps/backend/api/src/app/documents/documents.service.ts': 'SD-01, block 6: a template is a record, not a file in a folder',
};

const failures = new Map();
const pending = new Set(Object.keys(PENDING));
const read = new Set();
for (const project of PROJECTS) check(project);
if (read.size === 0) failures.set('', 'It read no file: the projects it opens have moved.');
for (const file of pending) failures.set(file, `${file} no longer decides by a text: take it off PENDING.`);

if (failures.size) {
  console.error(`Decisions by text: ${failures.size} place(s) where the code decides by a text a person writes.\n`);
  for (const failure of failures.values()) console.error(`  ${failure}`);
  console.error(`\nGive the record a column, a type or a key that says it. If nobody can change the text, say why with «${MARKER}: <reason>».`);
  process.exit(1);
}
console.log(`Decisions by text: ${read.size} files read, none decides by a text a person writes (${Object.keys(PENDING).length} pending).`);

function check(project) {
  const folder = join(ROOT, project);
  const { config } = ts.readConfigFile(join(folder, 'tsconfig.app.json'), ts.sys.readFile);
  const { fileNames, options } = ts.parseJsonConfigFileContent(config, ts.sys, folder);
  const program = ts.createProgram({ rootNames: fileNames, options: { ...options, noEmit: true, incremental: false, composite: false, skipLibCheck: true } });
  const checker = program.getTypeChecker();
  for (const source of program.getSourceFiles()) {
    const file = relative(ROOT, source.fileName);
    if (source.isDeclarationFile || file.startsWith('..') || file.includes('node_modules') || NOT_READ.test(file) || read.has(file)) continue;
    read.add(file);
    readFile(source, file, checker);
  }
}

function readFile(source, file, checker) {
  const lines = source.text.split('\n');
  const report = (node, field, value) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line;
    if (lines.slice(Math.max(0, line - 3), line + 1).some((text) => text.includes(MARKER))) return;
    if (PENDING[file]) return void pending.delete(file);
    failures.set(`${file}:${line}`, `${file}:${line + 1} decides by «${field}», which it compares with ${value}.`);
  };
  const compare = (node, one, other) => {
    const field = textField(one, checker);
    const value = field && writtenValue(other, checker);
    if (value) report(node, field, value);
  };
  const visit = (node) => {
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
      compare(node, node.left, node.right);
      compare(node, node.right, node.left);
    } else if (ts.isCaseClause(node)) compare(node, node.parent.parent.expression, node.expression);
    else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.arguments[0]) {
      const { name, expression } = node.expression;
      if (/^(includes|startsWith|endsWith|match|indexOf|search)$/.test(name.text)) compare(node, expression, node.arguments[0]);
      if (name.text === 'test') compare(node, node.arguments[0], expression);
    } else if (ts.isPropertyAssignment(node) && TEXTS.test(node.name.getText(source)) && insideWhere(node, source)) {
      const value = writtenValue(node.initializer, checker) ?? (ts.isCallExpression(node.initializer) ? node.initializer.arguments.map((argument) => writtenValue(argument, checker)).find(Boolean) : null);
      if (value) report(node, `where.${node.name.getText(source)}`, value);
    } else if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) {
      const condition = node.getText(source).match(IN_SQL)?.[0];
      if (condition) report(node, condition.split(/\s*(?:=|ILIKE|LIKE|~|IN)/i)[0], `${condition.slice(condition.indexOf("'"))} in SQL`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

function insideWhere(node, source) {
  for (let parent = node.parent, steps = 0; parent && steps < 6; parent = parent.parent, steps += 1) {
    if (ts.isPropertyAssignment(parent) && parent.name.getText(source) === 'where') return true;
  }
  return false;
}

/** A literal, a constant of the module or a member of an enumeration: a value the code decided. */
function writtenValue(node, checker) {
  if (ts.isStringLiteralLike(node)) return node.text.trim() ? `«${node.text}»` : null;
  if (ts.isRegularExpressionLiteral(node)) return node.text;
  if (!ts.isIdentifier(node) && !ts.isPropertyAccessExpression(node)) return null;
  let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declared = symbol?.valueDeclaration;
  if (!declared) return null;
  if (ts.isEnumMember(declared)) return node.getText();
  const ofTheModule = ts.isVariableDeclaration(declared) && ts.isSourceFile(declared.parent.parent.parent);
  const value = ofTheModule && declared.initializer;
  return value && (ts.isStringLiteralLike(value) || ts.isRegularExpressionLiteral(value)) ? `${node.getText()} (${value.getText()})` : null;
}

/** The field of free text an expression reads, through `trim()`, `?? ''` and the like; null when it reads none. */
function textField(expression, checker) {
  let node = expression;
  for (;;) {
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) node = node.expression;
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) node = node.left;
    else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && /^(trim|toLowerCase|toUpperCase|toLocaleLowerCase|normalize|replace)$/.test(node.expression.name.text)) node = node.expression.expression;
    else break;
  }
  if (!ts.isPropertyAccessExpression(node) || !TEXTS.test(node.name.text)) return null;
  if (!(checker.getNonNullableType(checker.getTypeAtLocation(node)).flags & ts.TypeFlags.String)) return null;
  const owner = checker.getNonNullableType(checker.getTypeAtLocation(node.expression));
  const names = [owner, ...(owner.getBaseTypes?.() ?? [])].map((type) => type.aliasSymbol?.name ?? type.symbol?.name ?? '');
  if (names.some((name) => name in WRITTEN_BY_CODE || /(?:Error|Exception)$/.test(name))) return null;
  return `${/^(__type|__object|)$/.test(names[0]) ? '' : `${names[0]}.`}${node.name.text}`;
}
