/**
 * Los textos de un archivo, y lo que puede valer una expresión que se interpola en ellos (ADR-0045 §3).
 *
 * Una consulta se escribe en una cadena, en una plantilla o en varias concatenadas. Cada una es un solo texto:
 * partirla por sus interpolaciones separaría `FROM` del nombre de su tabla.
 */
import ts from 'typescript';
import { HOLE } from './sql.mjs';
import { declarationOf, declaredTypeOf, propertyOf, typeDeclarationOf, unwrap } from './syntax.mjs';

/** El valor de una interpolación sustituye al hueco si es un nombre. Un trozo de consulta se lee donde está escrito. */
const NAME = /^[\w".]+$/;

const isConcatenation = (node) => ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken;

/** Si una expresión escribe un texto: una cadena, una plantilla o una concatenación que lleva alguna. */
export function isText(expression) {
  const node = unwrap(expression);
  return ts.isStringLiteralLike(node) || ts.isTemplateExpression(node) || (isConcatenation(node) && (isText(node.left) || isText(node.right)));
}

/** Los valores de todas las opciones, o `null` si falta alguno. */
const all = (options) => (options.every(Boolean) ? options.flat() : null);

/** Los textos que admite un tipo, si no admite nada más: `'a' | 'b'`, o un alias del archivo. */
function valuesOfType(type) {
  if (!type) return null;
  if (ts.isParenthesizedTypeNode(type)) return valuesOfType(type.type);
  if (ts.isUnionTypeNode(type)) return all(type.types.map(valuesOfType));
  if (ts.isLiteralTypeNode(type)) return ts.isStringLiteralLike(type.literal) ? [type.literal.text] : null;
  if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName)) return null;
  const declaration = typeDeclarationOf(type.typeName);
  return declaration && ts.isTypeAliasDeclaration(declaration) ? valuesOfType(declaration.type) : null;
}

/** El valor con el que nace un nombre que no cambia: una constante del archivo o una propiedad de solo lectura. */
function constantOf(node) {
  if (ts.isIdentifier(node)) {
    const declaration = declarationOf(node);
    const isConstant = declaration && ts.isVariableDeclaration(declaration) && ts.isIdentifier(declaration.name) && declaration.parent.flags & ts.NodeFlags.Const;
    return isConstant ? declaration.initializer : undefined;
  }
  const property = ts.isPropertyAccessExpression(node) ? propertyOf(node) : null;
  return property?.modifiers?.some(({ kind }) => kind === ts.SyntaxKind.ReadonlyKeyword) ? property.initializer : undefined;
}

/**
 * Los textos que puede valer una expresión, si el archivo lo dice: una cadena, una constante, una propiedad de solo
 * lectura, una de dos opciones, o un nombre cuyo tipo solo admite cadenas escritas. `null` si no lo dice.
 */
export function valuesOf(expression) {
  const node = unwrap(expression);
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isConditionalExpression(node)) return all([valuesOf(node.whenTrue), valuesOf(node.whenFalse)]);
  const constant = constantOf(node);
  return (constant && valuesOf(constant)) ?? valuesOfType(declaredTypeOf(node));
}

/** Cuánto ocupa en el archivo lo que escribe el carácter número `at` de un texto: un escape ocupa más de uno. */
function sourceLength(written, at) {
  const escape = /\\(?:u\{[\da-f]+\}|u[\da-f]{4}|x[\da-f]{2}|[\s\S])/iy;
  let length = 0;
  for (let read = 0; read < at; read += 1) {
    escape.lastIndex = length;
    length += escape.exec(written)?.[0].length ?? 1;
  }
  return length;
}

/** Un texto entero, con sus interpolaciones y dónde está escrito cada carácter. */
function readText(expression) {
  const source = expression.getSourceFile();
  const chunks = [];
  const holes = [];
  let text = '';
  const add = (chunk, position, written = '') => {
    chunks.push({ at: text.length, position, written });
    text += chunk;
  };
  const literal = (node) => add(node.text, node.getStart(source) + 1, source.text.slice(node.getStart(source) + 1, node.getEnd()));
  const interpolation = (node) => {
    const values = valuesOf(node);
    const known = values?.every((value) => NAME.test(value)) ? values : null;
    if (known?.length !== 1) holes.push({ expression: node, values: known });
    add(known?.length === 1 ? known[0] : HOLE, node.getStart(source));
  };
  const read = (part) => {
    const node = unwrap(part);
    if (ts.isStringLiteralLike(node)) literal(node);
    else if (ts.isTemplateExpression(node)) {
      literal(node.head);
      for (const span of node.templateSpans) {
        interpolation(span.expression);
        literal(span.literal);
      }
    } else if (isConcatenation(node) && isText(node)) {
      read(node.left);
      read(node.right);
    } else interpolation(node);
  };
  read(expression);

  /** La línea del archivo en la que está escrito el carácter `at`. */
  const lineAt = (at) => {
    const chunk = chunks.findLast((c) => c.at <= at);
    return source.getLineAndCharacterOfPosition(chunk.position + (chunk.written ? sourceLength(chunk.written, at - chunk.at) : 0)).line + 1;
  };
  /** La interpolación del primer hueco desde `at`: su expresión y los nombres que puede valer. `null` si no hay. */
  const holeAt = (at) => {
    const index = text.indexOf(HOLE, at);
    return index < 0 ? null : holes[text.slice(0, index).split(HOLE).length - 1];
  };
  return { text, holes, lineAt, holeAt };
}

/** Lo que lleva cadenas que no son un texto: los tipos y las rutas de los módulos. */
const isNotText = (node) => ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node);

/** Cada texto del archivo, una vez. Los que van dentro de una interpolación son textos aparte. */
export function textsOf(sourceFile) {
  const texts = [];
  const visit = (node) => {
    if (isNotText(node)) return;
    if (ts.isExpression(node) && isText(node)) {
      const text = readText(node);
      texts.push(text);
      for (const { expression } of text.holes) visit(expression);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return texts;
}
