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
