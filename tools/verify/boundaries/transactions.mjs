/**
 * Qué argumento entrega la transacción del llamador (ADR-0044 §3).
 *
 * La transacción se reconoce por su declaración, no por su nombre: el código la llama `manager`, `em`,
 * `queryRunner`, `tx`, `m`, `db`… Lo es una variable con tipo `EntityManager` o `QueryRunner`, la que
 * recibe la función de un `….transaction(…)`, la que nace de `createQueryRunner()`, el `manager` de
 * otra variable (un contexto que la lleva) y un repositorio atado a ella (`manager.getRepository(X)`).
 *
 * No lo es el gestor global: `this.dataSource.manager`, `this.repository.manager` o una variable que lo
 * guarda. Cada consulta suya sale por su propia conexión, así que entregarlo no comparte ninguna
 * transacción.
 */
import ts from 'typescript';
import { bindingOf, declarationOf, importedNames, namedTypes, unwrap } from './syntax.mjs';

const TRANSACTION_TYPES = new Set(['EntityManager', 'QueryRunner']);

/** Tipos cuyo `manager` es el global. */
const SOURCE_TYPES = new Set(['DataSource', 'Repository', 'TreeRepository']);

/**
 * Los nombres que solo significan una transacción. Deciden cuando la declaración no dice el tipo: el
 * parámetro de una función que otra le pasa (`this.locked(id, async (manager) => …)`) o un tipo propio.
 */
const TRANSACTION_NAMES = new Set([
  'em',
  'entityManager',
  'externalManager',
  'manager',
  'outerManager',
  'queryRunner',
  'transactionManager',
  'transactionalEntityManager',
  'trx',
  'trxManager',
  'tx',
]);

/** Métodos que devuelven un repositorio atado al gestor sobre el que se llaman. */
const BOUND_REPOSITORY = new Set(['getRepository', 'getTreeRepository', 'withRepository']);

/** Operadores que eligen uno de sus dos lados. */
const CHOICES = new Set([ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken]);

const GLOBAL = { global: true, name: null };
const transaction = (name) => ({ global: false, name });
const byConvention = (name) => (TRANSACTION_NAMES.has(name) ? transaction(name) : null);

/** Entre dos opciones, la transacción pesa más que el gestor global: si una la entrega, se entrega. */
const either = (a, b) => (a && !a.global ? a : b && !b.global ? b : (a ?? b));

const startsAtThis = (expression) => {
  let node = unwrap(expression);
  while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isCallExpression(node)) node = unwrap(node.expression);
  return node.kind === ts.SyntaxKind.ThisKeyword;
};

/** El parámetro que recibe el gestor de `….transaction(async (manager) => …)`. */
function isTransactionParameter(declaration) {
  const callback = declaration.parent;
  if (!ts.isParameter(declaration) || callback.parameters[0] !== declaration) return false;
  const call = callback.parent;
  return (
    ts.isCallExpression(call) &&
    call.arguments.includes(callback) &&
    ts.isPropertyAccessExpression(call.expression) &&
    call.expression.name.text === 'transaction'
  );
}

/** El tipo que declara un nombre: el de su variable o parámetro, o el de su propiedad si se desestructura. */
function annotationOf(declaration, binding) {
  if (!ts.isBindingElement(binding)) return declaration.type;
  if (!declaration.type || !ts.isTypeLiteralNode(declaration.type)) return undefined;
  const property = (binding.propertyName ?? binding.name).text;
  return declaration.type.members.find((m) => ts.isPropertySignature(m) && m.name.text === property)?.type;
}

function ofName(identifier, seen) {
  const { text: name } = identifier;
  const declaration = declarationOf(identifier);
  if (!declaration || seen.has(declaration)) return null;
  seen.add(declaration);
  if (!ts.isParameter(declaration) && !ts.isVariableDeclaration(declaration)) return null;

  const binding = bindingOf(declaration.name, name);
  const types = namedTypes(annotationOf(declaration, binding), importedNames(identifier.getSourceFile())).map((t) => t.name);
  if (types.some((type) => TRANSACTION_TYPES.has(type))) return transaction(name);
  if (types.length || !declaration.initializer || ts.isParameter(declaration)) {
    return types.length === 0 && isTransactionParameter(declaration) ? transaction(name) : byConvention(name);
  }
  // Una variable sin tipo: lo dice su valor. `const { manager } = x` es `x.manager`.
  const value = ts.isBindingElement(binding)
    ? ofProperty(declaration.initializer, (binding.propertyName ?? binding.name).text, seen)
    : transactionOf(declaration.initializer, seen);
  if (!value) return byConvention(name);
  return value.global ? value : transaction(name);
}

/**
 * `owner.<property>`: lo que ya es `owner` si es un gestor (`queryRunner.manager`); si no, el global
 * cuando `owner` es una fuente de datos, un repositorio o algo de `this`, y la transacción que lleva
 * en cualquier otro caso (`context.manager`).
 */
function ofProperty(owner, property, seen) {
  if (!TRANSACTION_NAMES.has(property)) return null;
  const holder = unwrap(owner);
  const held = transactionOf(holder, seen);
  if (held) return held;
  if (startsAtThis(holder)) return GLOBAL;
  if (ts.isIdentifier(holder)) {
    const declaration = declarationOf(holder);
    const types = namedTypes(declaration?.type, importedNames(holder.getSourceFile())).map((t) => t.name);
    if (types.some((type) => SOURCE_TYPES.has(type))) return GLOBAL;
    if (!types.length && declaration?.initializer && startsAtThis(declaration.initializer)) return GLOBAL;
  }
  return transaction(property);
}

/**
 * Lo que vale una expresión como gestor: `{ global: false, name }` si es la transacción del llamador,
 * `{ global: true }` si es el gestor global, o `null` si no es un gestor.
 */
export function transactionOf(expression, seen = new Set()) {
  const node = unwrap(expression);
  if (ts.isIdentifier(node)) return ofName(node, seen);
  if (ts.isPropertyAccessExpression(node)) return ofProperty(node.expression, node.name.text, seen);
  if (ts.isConditionalExpression(node)) return either(transactionOf(node.whenTrue, seen), transactionOf(node.whenFalse, seen));
  if (ts.isBinaryExpression(node) && CHOICES.has(node.operatorToken.kind)) {
    return either(transactionOf(node.left, seen), transactionOf(node.right, seen));
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    const { expression: owner, name: method } = node.expression;
    if (method.text === 'createQueryRunner') return transaction('queryRunner');
    if (BOUND_REPOSITORY.has(method.text)) return transactionOf(owner, seen);
  }
  return null;
}

/**
 * El nombre de la transacción que entrega un argumento, o `null` si no entrega ninguna. La entrega el
 * propio argumento, o un objeto o una lista que la lleva. No la entrega lo que otra llamada calcula con
 * ella (`await today(manager)`), ni una función que la usa: quien recibe el argumento no la recibe.
 */
export function handedOver(argument) {
  const node = unwrap(argument);
  const manager = transactionOf(node);
  if (manager) return manager.global ? null : manager.name;
  if (ts.isObjectLiteralExpression(node)) {
    for (const property of node.properties) {
      if (ts.isMethodDeclaration(property) || ts.isAccessor(property)) continue;
      const value = ts.isShorthandPropertyAssignment(property) ? property.name : (property.initializer ?? property.expression);
      const found = handedOver(value);
      if (found) return found;
    }
    return null;
  }
  if (ts.isArrayLiteralExpression(node)) {
    for (const element of node.elements) {
      const found = handedOver(ts.isSpreadElement(element) ? element.expression : element);
      if (found) return found;
    }
    return null;
  }
  if (ts.isConditionalExpression(node)) return handedOver(node.whenTrue) ?? handedOver(node.whenFalse);
  if (ts.isBinaryExpression(node) && CHOICES.has(node.operatorToken.kind)) return handedOver(node.left) ?? handedOver(node.right);
  return null;
}
