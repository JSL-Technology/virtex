/**
 * The settings a test runs with.
 *
 * A test that made its own (`{ get: () => undefined } as never`) kept passing whatever the real ones
 * did: with values no process can have, with names that no longer exist, without the defaults. When the
 * settings became declared (audit 2026-12-27, FU-24) ten tests failed in the round, not in the
 * compiler, because `as never` is any type. A test takes `environmentWith({...})`, which goes through
 * the same declarations as a process.
 *
 * Caught: a class that receives the `Environment` and is given, in a test or in one of the verifiers of
 * `tools/`, something that does not come from there.
 */
import ts from 'typescript';

const REAL = /\b(environmentWith|useEnvironment|processEnvironment)\(|\bnew Environment\(/;
const TEST = /(\.spec|\.testing|\.eval)\.ts$|\/testing\/|\/ai-evaluation\/|^tools\//;

const parse = ({ path, text }) => ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
function* nodes(node) {
  yield node;
  for (const child of node.getChildren()) yield* nodes(child);
}

/** Where each class receives the settings: the position of the `Environment` in its constructor. */
function receivers(files) {
  const found = new Map();
  for (const file of files) {
    if (TEST.test(file.path) || !/:\s*Environment\b/.test(file.code)) continue;
    for (const node of nodes(parse(file))) {
      if (!ts.isConstructorDeclaration(node) || !node.parent.name) continue;
      const position = node.parameters.findIndex((parameter) => parameter.type?.getText() === 'Environment');
      if (position >= 0) found.set(node.parent.name.text, position);
    }
  }
  return found;
}

/** Whether what is given comes from the real settings, here or where the file names it. */
function isReal(given, source, seen = new Set()) {
  if (REAL.test(given.getText())) return true;
  for (const node of nodes(given)) {
    if (!ts.isIdentifier(node) || seen.has(node.text)) continue;
    seen.add(node.text);
    for (const other of nodes(source)) {
      const value = ts.isVariableDeclaration(other) && other.name.getText() === node.text ? other.initializer
        : ts.isBinaryExpression(other) && other.operatorToken.kind === ts.SyntaxKind.EqualsToken && other.left.getText() === node.text ? other.right
        : undefined;
      if (value && isReal(value, source, seen)) return true;
      if (ts.isParameter(other) && other.name.getText() === node.text && (other.type?.getText() === 'Environment' || (other.initializer && isReal(other.initializer, source, seen)))) return true;
    }
  }
  return false;
}

export const rule = {
  id: 'test-settings',
  owner: '`environmentWith({...})` (`config/testing/environment.ts`)',
  roots: ['apps/backend/api/src', 'tools'],
  extensions: ['.ts'],
  tests: true,
  outside: [/\/database\/migrations\//],
  *find() {},
  *across(files) {
    const taken = receivers(files);
    if (taken.size === 0) throw new Error('test-settings: no class receives the `Environment`; it is called something else now.');
    const made = new RegExp(`\\bnew (?:${[...taken.keys()].join('|')})\\(`);
    for (const file of files) {
      if (!TEST.test(file.path) || !made.test(file.code)) continue;
      const source = parse(file);
      for (const node of nodes(source)) {
        if (!ts.isNewExpression(node) || !taken.has(node.expression.getText())) continue;
        const given = node.arguments?.[taken.get(node.expression.getText())];
        if (!given || isReal(given, source)) continue;
        yield { file, at: given.getStart(source), what: `gives \`${node.expression.getText()}\` settings made by hand` };
      }
    }
  },
};
