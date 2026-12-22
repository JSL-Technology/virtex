/**
 * Las funciones que reciben el nombre de una tabla y arman el SQL con él (`TABLE_NAME_RECEIVERS`, ADR-0045 §3).
 *
 * Quien las llama nombra la tabla igual que si escribiera la consulta, así que cuentan sus llamadas y no el SQL que
 * arman. Se declaran por el argumento que recibe el nombre (`function`, `argument`) o por la propiedad del objeto que
 * lo lleva (`property`).
 */
import ts from 'typescript';
import { resolveSpecifier } from './source.mjs';
import { declarationOf, importedNames, originalNames, unwrap } from './syntax.mjs';

/** La identidad de un receptor: `módulo#función` o `módulo#propiedad`. */
export const receiverId = ({ module, function: name, property }) => `${module}#${name ?? property}`;

const isIn = (file, { module }) => file === `${module}.ts`;

/** El nombre de una función, declarada o guardada en una constante, o `null` si es de otra clase. */
function functionName(node) {
  if (ts.isFunctionDeclaration(node)) return node.name?.text ?? null;
  const isValue = ts.isArrowFunction(node) || ts.isFunctionExpression(node);
  return isValue && ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name.text : null;
}

/**
 * Los receptores, vistos desde un archivo:
 *
 * - `givenBy(node)`: el nombre que un nodo da a un receptor, `{ receiver, expression }`, o `null`;
 * - `isGiven(expression)`: si el nombre lo da quien llama a un receptor de este archivo. Entonces cuenta su llamada.
 */
export function receiversFrom(file, sourceFile, receivers) {
  const imports = importedNames(sourceFile);
  const originals = originalNames(sourceFile);
  const functions = receivers.filter((receiver) => receiver.function);
  const properties = receivers.filter((receiver) => receiver.property);
  const here = (receiver) => isIn(file, receiver);
  /** Si `name` viene del módulo del receptor, por su ruta o por el índice de una carpeta que lo contiene. */
  const comesFrom = (name, { module }) => {
    const specifier = imports.get(name);
    const target = specifier?.startsWith('.') ? resolveSpecifier(file, specifier) : null;
    return target !== null && (target === module || module.startsWith(`${target}/`));
  };
  const known = properties.filter((receiver) => [...imports.keys()].some((name) => comesFrom(name, receiver)));

  /** El receptor al que llama: una función importada, la de un espacio de nombres (`ownership.assert…`) o una de aquí. */
  const calledBy = (call) => {
    const callee = unwrap(call.expression);
    if (ts.isIdentifier(callee)) {
      const declaration = declarationOf(callee);
      if (declaration) return functions.find((r) => here(r) && r.function === callee.text) ?? null;
      const name = originals.get(callee.text) ?? callee.text;
      return functions.find((r) => r.function === name && comesFrom(callee.text, r)) ?? null;
    }
    const owner = ts.isPropertyAccessExpression(callee) ? unwrap(callee.expression) : null;
    if (!owner || !ts.isIdentifier(owner) || declarationOf(owner)) return null;
    return functions.find((r) => r.function === callee.name.text && comesFrom(owner.text, r)) ?? null;
  };

  const givenBy = (node) => {
    if (ts.isCallExpression(node)) {
      const receiver = calledBy(node);
      const expression = receiver && node.arguments[receiver.argument];
      return expression ? { receiver: receiverId(receiver), expression } : null;
    }
    if (!ts.isPropertyAssignment(node) && !ts.isShorthandPropertyAssignment(node)) return null;
    const receiver = known.find((r) => r.property === node.name.text);
    return receiver ? { receiver: receiverId(receiver), expression: node.initializer ?? node.name } : null;
  };

  const isGiven = (expression) => {
    if (ts.isPropertyAccessExpression(expression) && properties.some((r) => here(r) && r.property === expression.name.text)) return true;
    const parameter = ts.isIdentifier(expression) ? declarationOf(expression) : null;
    if (parameter && ts.isParameter(parameter)) {
      const name = functionName(parameter.parent);
      return functions.some((r) => here(r) && r.function === name && parameter.parent.parameters.indexOf(parameter) === r.argument);
    }
    return ts.forEachChild(expression, isGiven) ?? false;
  };

  return { givenBy, isGiven };
}

/**
 * Los receptores que la configuración declara y su módulo no tiene, como lo que no se puede leer: sus llamadas
 * dejarían de contarse sin que nadie lo supiera.
 */
export function missingReceivers(receivers, files) {
  const isDeclared = (receiver) => {
    const visit = (node) => {
      if (receiver.property) {
        if (ts.isPropertySignature(node) && node.name.text === receiver.property) return true;
      } else if (functionName(node) === receiver.function && node.parameters.length > receiver.argument) return true;
      return ts.forEachChild(node, visit) ?? false;
    };
    const sourceFile = files.get(`${receiver.module}.ts`);
    return sourceFile ? visit(sourceFile) : false;
  };
  return receivers
    .filter((receiver) => !isDeclared(receiver))
    .map((receiver) => ({ file: `${receiver.module}.ts`, line: 1, message: `TABLE_NAME_RECEIVERS declara ${receiverId(receiver)}, que ya no está aquí` }));
}
