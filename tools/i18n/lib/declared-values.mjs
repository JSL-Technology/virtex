import fs from 'node:fs';
import ts from 'typescript';

/**
 * The values a type can take, read from the source that declares it.
 *
 * A key family is composed from data — `ai.admin.state.${state}` — and the values it can receive are
 * written somewhere: an enum the server stores, a union the client declares, a list both share. The
 * catalogue kept its own copy of each, so adding a state to the type and not to the copy left everything
 * green and «[ai.admin.state.engine_offline]» on the screen (V-14).
 *
 * Read by parsing, without building the program: one file, one declaration, by its name.
 *
 *   enum OrderStatus { DRAFT = 'DRAFT' }            its values
 *   type State = 'on' | 'off' | OtherInTheFile      its members, and those of the types it names there
 *   const REASONS = ['a', 'b'] as const             its elements, and those of a list it is made from (`...OTHERS`)
 *   type Value = `${OrderStatus}`                   the values of the enum
 *   const LABELS = { a: 'x', b: 'y' }               its properties; `LABELS.*`, what they hold
 *   const EVENTS = { PAID: domainEvent<P>('a.b') }   `EVENTS.*`, the names of the events
 *   interface Run { trigger: 'manual' | 'event' }   Run.trigger, and the same of a class
 */
export function valuesIn(file) {
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const declared = new Map();
  const visit = (node) => {
    if (ts.isEnumDeclaration(node) || ts.isTypeAliasDeclaration(node)) declared.set(node.name.text, node);
    else if ((ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) && node.name) {
      for (const member of node.members) {
        const value = member.type ?? member.initializer;
        if (member.name && ts.isIdentifier(member.name) && value && (ts.isPropertySignature(member) || ts.isPropertyDeclaration(member))) {
          declared.set(`${node.name.text}.${member.name.text}`, value);
        }
      }
    }
    else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) declared.set(node.name.text, node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(source);

  const literal = (node) => {
    if (node && ts.isCallExpression(node) && node.expression.getText() === 'domainEvent') return literal(node.arguments[0]);
    return node && (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) ? node.text : null;
  };
  const all = (nodes, read) => {
    const values = [];
    for (const node of nodes) {
      const found = read(node);
      if (!found) return null;
      values.push(...found);
    }
    return values;
  };
  const named = (name, seen) => (seen.has(name) || !declared.has(name) ? null : read(declared.get(name), new Set([...seen, name])));
  const read = (node, seen = new Set()) => {
    if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node) || ts.isParenthesizedTypeNode(node)) {
      return read(node.expression ?? node.type, seen);
    }
    if (ts.isCallExpression(node) && node.arguments.length === 1 && /freeze$/.test(node.expression.getText())) return read(node.arguments[0], seen);
    if (ts.isNewExpression(node) && node.arguments?.length === 1) return read(node.arguments[0], seen);
    if (ts.isEnumDeclaration(node)) return all(node.members, (member) => { const value = literal(member.initializer); return value === null ? null : [value]; });
    if (ts.isTypeAliasDeclaration(node)) return read(node.type, seen);
    if (ts.isUnionTypeNode(node)) return all(node.types, (type) => read(type, seen));
    if (ts.isLiteralTypeNode(node)) { const value = literal(node.literal); return value === null ? (node.literal.kind === ts.SyntaxKind.NullKeyword ? [] : null) : [value]; }
    if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && !node.typeArguments) return named(node.typeName.text, seen);
    //  `(typeof LIST)[number]` and `keyof typeof LABELS`: the values of the constant they name.
    if (ts.isIndexedAccessTypeNode(node)) return read(node.objectType, seen);
    if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.KeyOfKeyword) return read(node.type, seen);
    if (ts.isTypeQueryNode(node) && ts.isIdentifier(node.exprName)) return named(node.exprName.text, seen);
    if (ts.isArrayLiteralExpression(node)) {
      return all(node.elements, (element) => {
        //  `[...OTHERS, 'one more']`: a list made from another of the same file.
        if (ts.isSpreadElement(element)) return ts.isIdentifier(element.expression) ? named(element.expression.text, seen) : null;
        const value = literal(element);
        return value === null ? null : [value];
      });
    }
    //  `${Status}`: the values of an enum as plain text, the way they travel.
    if (ts.isTemplateLiteralTypeNode(node)) return !node.head.text && node.templateSpans.length === 1 && !node.templateSpans[0].literal.text ? read(node.templateSpans[0].type, seen) : null;
    if (ts.isObjectLiteralExpression(node)) {
      return all(node.properties, (property) => {
        const name = property.name;
        return name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) ? [name.text] : null;
      });
    }
    return null;
  };

  const found = new Map();
  const keep = (name, values) => values?.length && found.set(name, [...new Set(values)]);
  for (const [name, node] of declared) {
    keep(name, read(node));
    const object = ts.isAsExpression(node) || ts.isSatisfiesExpression(node) ? node.expression : node;
    if (ts.isObjectLiteralExpression(object)) {
      keep(`${name}.*`, all(object.properties, (property) => { const value = literal(property.initializer); return value === null ? null : [value]; }));
    }
  }
  return found;
}
