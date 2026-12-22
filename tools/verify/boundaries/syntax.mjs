/**
 * El árbol de sintaxis de cada archivo, leído con el compilador de TypeScript, y los nombres que el
 * propio archivo declara (ADR-0044 §2).
 *
 * No hay comprobación de tipos: un programa con tipos resuelve además todas las dependencias, y las
 * reglas de frontera solo necesitan lo que cada archivo escribe, es decir, sus imports, sus
 * decoradores y los tipos que declaran sus parámetros, sus variables y sus propiedades.
 */
import ts from 'typescript';

/**
 * @param {Map<string, string>} sources ruta → texto
 * @returns {{ files: Map<string, ts.SourceFile>, unreadable: { file: string, line: number, message: string }[] }}
 *   Los árboles, y los errores de sintaxis. Un archivo con errores se lee a medias y mediría de menos,
 *   así que quien mide debe negarse a hacerlo con él.
 */
export function parseSources(sources) {
  const files = new Map();
  for (const [file, text] of sources) {
    files.set(file, ts.createSourceFile(file, text, ts.ScriptTarget.Latest, /* setParentNodes */ true, ts.ScriptKind.TS));
  }
  const program = ts.createProgram({
    rootNames: [...files.keys()],
    options: { noResolve: true, noLib: true, types: [], experimentalDecorators: true },
    host: {
      getSourceFile: (file) => files.get(file),
      getDefaultLibFileName: () => 'lib.d.ts',
      getCurrentDirectory: () => '',
      getCanonicalFileName: (file) => file,
      useCaseSensitiveFileNames: () => true,
      getNewLine: () => '\n',
      fileExists: (file) => files.has(file),
      readFile: (file) => sources.get(file),
      writeFile: () => undefined,
    },
  });
  const unreadable = program.getSyntacticDiagnostics().map(({ file, start, messageText }) => ({
    file: file.fileName,
    line: file.getLineAndCharacterOfPosition(start).line + 1,
    message: ts.flattenDiagnosticMessageText(messageText, ' '),
  }));
  return { files, unreadable };
}

/** La línea, desde 1, en la que empieza un nodo (sin contar los comentarios que lo preceden). */
export const lineOf = (node) => {
  const source = node.getSourceFile();
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
};

/** La expresión sin lo que no cambia su valor: paréntesis, `await`, `!`, `as` y `satisfies`. */
export function unwrap(expression) {
  let node = expression;
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node)
  ) {
    node = node.expression;
  }
  return node;
}

/** El nombre de un decorador: `Entity` en `@Entity('x')`. */
export function decoratorName({ expression }) {
  const called = ts.isCallExpression(expression) ? expression.expression : expression;
  if (ts.isPropertyAccessExpression(called)) return called.name.text;
  return ts.isIdentifier(called) ? called.text : null;
}

/** Nombre local → especificador del módulo que lo trae. */
export function importedNames(sourceFile) {
  const names = new Map();
  for (const statement of sourceFile.statements) {
    if (ts.isImportEqualsDeclaration(statement) && ts.isExternalModuleReference(statement.moduleReference)) {
      names.set(statement.name.text, statement.moduleReference.expression.text);
    }
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const specifier = statement.moduleSpecifier.text;
    const { name, namedBindings } = statement.importClause;
    if (name) names.set(name.text, specifier);
    if (!namedBindings) continue;
    if (ts.isNamespaceImport(namedBindings)) names.set(namedBindings.name.text, specifier);
    else for (const element of namedBindings.elements) names.set(element.name.text, specifier);
  }
  return names;
}

/** Nombre local → el que tiene en su módulo, de lo que se importa con otro (`import { a as b }`). */
export function originalNames(sourceFile) {
  const names = new Map();
  for (const { importClause } of sourceFile.statements.filter(ts.isImportDeclaration)) {
    const bindings = importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const { name, propertyName } of bindings.elements) if (propertyName) names.set(name.text, propertyName.text);
  }
  return names;
}

/** El elemento de un patrón de enlace que declara `name`, o el propio identificador. */
export function bindingOf(pattern, name) {
  if (ts.isIdentifier(pattern)) return pattern.text === name ? pattern : null;
  for (const element of pattern.elements) {
    if (!ts.isBindingElement(element)) continue;
    const found = bindingOf(element.name, name);
    if (found) return ts.isIdentifier(element.name) ? element : found;
  }
  return null;
}

const variablesOf = (list) => (list && ts.isVariableDeclarationList(list) ? list.declarations : []);

/** Lo que declaran, a su nivel, las sentencias de un bloque. */
function declaredByStatements(statements, name) {
  for (const statement of statements) {
    if (ts.isVariableStatement(statement)) {
      const found = statement.declarationList.declarations.find((d) => bindingOf(d.name, name));
      if (found) return found;
    } else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name?.text === name) {
      return statement;
    }
  }
  return null;
}

function declaredIn(scope, name) {
  if (ts.isFunctionLike(scope)) return (scope.parameters ?? []).find((p) => bindingOf(p.name, name)) ?? null;
  if (ts.isBlock(scope) || ts.isModuleBlock(scope) || ts.isSourceFile(scope)) return declaredByStatements(scope.statements, name);
  if (ts.isCaseBlock(scope)) return declaredByStatements(scope.clauses.flatMap((clause) => [...clause.statements]), name);
  if (ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) {
    return variablesOf(scope.initializer).find((d) => bindingOf(d.name, name)) ?? null;
  }
  if (ts.isCatchClause(scope) && scope.variableDeclaration && bindingOf(scope.variableDeclaration.name, name)) return scope.variableDeclaration;
  return null;
}

/**
 * La declaración a la que se refiere un identificador, buscada desde donde se usa hacia fuera: un
 * parámetro, una variable, una función o una clase del archivo. `null` si el archivo no lo declara,
 * también si lo importa: de eso responde `importedNames`.
 */
export function declarationOf(identifier) {
  for (let scope = identifier.parent; scope; scope = scope.parent) {
    const found = declaredIn(scope, identifier.text);
    if (found) return found;
  }
  return null;
}

/** La propiedad `name` de la clase que encierra a `node`: un campo o un parámetro del constructor con modificador. */
export function memberOf(node, name) {
  let owner = node.parent;
  while (owner && !ts.isClassLike(owner)) owner = owner.parent;
  for (const member of owner?.members ?? []) {
    if (ts.isPropertyDeclaration(member) && member.name.text === name) return member;
    if (!ts.isConstructorDeclaration(member)) continue;
    const parameter = member.parameters.find((p) => ts.isParameterPropertyDeclaration(p, member) && ts.isIdentifier(p.name) && p.name.text === name);
    if (parameter) return parameter;
  }
  return null;
}

/** La interfaz o el alias que el archivo declara con ese nombre, o `null` si el tipo viene de otro. */
export function typeDeclarationOf(identifier) {
  const isIt = (s) => (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) && s.name.text === identifier.text;
  for (let scope = identifier.parent; scope; scope = scope.parent) {
    const found = scope.statements?.find(isIt);
    if (found) return found;
  }
  return null;
}

/** El tipo de la propiedad `name` de un tipo que el archivo escribe: `{ … }`, o una interfaz o un alias suyos. */
export function propertyType(type, name) {
  if (type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const declaration = typeDeclarationOf(type.typeName);
    return declaration && (ts.isInterfaceDeclaration(declaration) ? typeOfMember(declaration, name) : propertyType(declaration.type, name));
  }
  return type && ts.isTypeLiteralNode(type) ? typeOfMember(type, name) : undefined;
}

const typeOfMember = ({ members }, name) => members.find((m) => ts.isPropertySignature(m) && m.name.text === name)?.type;

/**
 * El tipo que declara un nombre: el de su variable o su parámetro, o el de su propiedad si se desestructura.
 * `binding` es el elemento de `declaration` que lo declara (`bindingOf`).
 */
export function annotationOf(declaration, binding) {
  if (!ts.isBindingElement(binding)) return declaration.type;
  return propertyType(declaration.type, (binding.propertyName ?? binding.name).text);
}

/** La propiedad de una clase del archivo a la que se refiere un acceso: `this.x`, o `Clase.x` si es estática. */
export function propertyOf(access) {
  const owner = unwrap(access.expression);
  if (owner.kind === ts.SyntaxKind.ThisKeyword) return memberOf(access, access.name.text);
  const declaration = ts.isIdentifier(owner) ? declarationOf(owner) : null;
  if (!declaration || !ts.isClassLike(declaration)) return null;
  return declaration.members.find((m) => ts.isPropertyDeclaration(m) && m.name.text === access.name.text) ?? null;
}

/** El tipo con el que el archivo declara un nombre o una propiedad (`x`, `this.x`, `x.y`), o `undefined` si no lo dice. */
export function declaredTypeOf(expression) {
  const node = unwrap(expression);
  if (ts.isIdentifier(node)) {
    const declaration = declarationOf(node);
    if (!declaration || !(ts.isVariableDeclaration(declaration) || ts.isParameter(declaration))) return undefined;
    return annotationOf(declaration, bindingOf(declaration.name, node.text));
  }
  if (!ts.isPropertyAccessExpression(node)) return undefined;
  return propertyOf(node)?.type ?? propertyType(declaredTypeOf(node.expression), node.name.text);
}

/** Tipos que envuelven a otro sin cambiar de quién es: el que importa es su primer argumento. */
const WRAPPERS = new Set(['NonNullable', 'Omit', 'Partial', 'Pick', 'Promise', 'Readonly', 'Required']);

/**
 * Los tipos con nombre que admite una anotación (`A | null`, `Pick<A, 'x'>`, `import('m').A`), con el
 * módulo del que vienen (`null` si no lo dice un import del archivo).
 */
export function namedTypes(annotation, imports) {
  const found = [];
  const visit = (node) => {
    if (ts.isTypeReferenceNode(node)) {
      const qualified = ts.isQualifiedName(node.typeName);
      const name = qualified ? node.typeName.right.text : node.typeName.text;
      if (!qualified && WRAPPERS.has(name) && node.typeArguments?.length) {
        visit(node.typeArguments[0]);
        return;
      }
      let root = node.typeName;
      while (ts.isQualifiedName(root)) root = root.left;
      found.push({ name, specifier: imports.get(root.text) ?? null });
    } else if (ts.isImportTypeNode(node)) {
      const { argument, qualifier } = node;
      const specifier = ts.isLiteralTypeNode(argument) && ts.isStringLiteral(argument.literal) ? argument.literal.text : null;
      if (qualifier) found.push({ name: ts.isQualifiedName(qualifier) ? qualifier.right.text : qualifier.text, specifier });
    } else if (ts.isUnionTypeNode(node) || ts.isIntersectionTypeNode(node) || ts.isParenthesizedTypeNode(node)) {
      ts.forEachChild(node, visit);
    }
  };
  if (annotation) visit(annotation);
  return found;
}
