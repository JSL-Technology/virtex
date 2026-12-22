/**
 * Las tablas de cada archivo: cuáles declara y cuáles nombra para leerlas o escribirlas (ADR-0045 §3).
 *
 * Una tabla se nombra de tres formas: en el texto de una consulta, en un constructor de consultas o un repositorio
 * que se pide por nombre, y al dárselo a una función que arma el SQL (`receivers.mjs`). El texto cuenta esté donde
 * esté: muchos trozos de consulta viven en una constante, lejos de la llamada que los ejecuta.
 *
 * Un nombre que el archivo no dice no se descarta: queda como ilegible, con la expresión que lo escribe.
 */
import ts from 'typescript';
import { fullName } from './owners.mjs';
import { receiversFrom } from './receivers.mjs';
import { HOLE, tablesIn } from './sql.mjs';
import { declarationOf, declaredTypeOf, decoratorName, importedNames, lineOf, namedTypes, originalNames, unwrap } from './syntax.mjs';
import { isText, textsOf, valuesOf } from './texts.mjs';
import { isManager } from './transactions.mjs';

const DECLARING = new Set(['Entity', 'JoinTable', 'ViewEntity']);

/** Lo que hace con la tabla quien la nombra. */
const READS = 'lee';
const WRITES = 'escribe';
const TAKES_REPOSITORY = 'pide su repositorio';

/** Métodos que reciben la entidad o la tabla y solo tiene un constructor de consultas o un gestor, con su posición. */
const TAKES_TABLE = new Map([
  ...['addFrom', 'from', 'getRepository', 'getTreeRepository', 'innerJoin', 'innerJoinAndSelect', 'into', 'leftJoin', 'leftJoinAndSelect', 'relation'].map(
    (method) => [method, 0],
  ),
  ...['innerJoinAndMapMany', 'innerJoinAndMapOne', 'leftJoinAndMapMany', 'leftJoinAndMapOne'].map((method) => [method, 1]),
]);

/** Lo que devuelve un repositorio: quien lo tiene puede leer la tabla y escribirla. */
const GIVES_REPOSITORY = new Set(['getRepository', 'getTreeRepository']);

/** Los métodos de un gestor, un `QueryRunner` o un constructor de consultas que escriben, o preparan lo que se guarda. */
const WRITING = new Set([
  ...['clear', 'clearTable', 'create', 'decrement', 'delete', 'deleteAll', 'increment', 'insert', 'into', 'merge', 'preload'],
  ...['recover', 'remove', 'restore', 'save', 'softDelete', 'softRemove', 'update', 'updateAll', 'upsert'],
]);

/** `delete().from(…)`: la tabla la dice el `from`, y lo que hace con ella, la llamada anterior. */
const WRITES_WITH_FROM = new Set(['delete', 'restore', 'softDelete']);

/** El único texto que puede valer una expresión, o `null`. */
const onlyValue = (expression) => {
  const values = expression ? valuesOf(expression) : null;
  return values?.length === 1 ? values[0] : null;
};

/** La tabla que declara `@Entity`, `@ViewEntity` o `@JoinTable`, o `null` si el archivo no escribe su nombre. */
function declaredTable(decorator) {
  const args = ts.isCallExpression(decorator.expression) ? decorator.expression.arguments.map(unwrap) : [];
  const options = args.find(ts.isObjectLiteralExpression);
  const option = (key) => options?.properties.find((p) => ts.isPropertyAssignment(p) && p.name.text === key)?.initializer;
  const name = onlyValue(args[0] === options ? option('name') : args[0]);
  if (!name || !option('schema')) return name && fullName(name);
  const schema = onlyValue(option('schema'));
  return schema && fullName(`${schema}.${name}`);
}

/** El método que llama una expresión (`delete` en `x.delete()`), o `null` si no llama a ninguno. */
const calledMethod = (expression) =>
  ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) ? expression.expression.name.text : null;

/** Si una expresión es un constructor de consultas: sale de `createQueryBuilder`, o lo dice su tipo. */
function isQueryBuilder(expression, imports) {
  const node = unwrap(expression);
  if (calledMethod(node)) return calledMethod(node) === 'createQueryBuilder' || isQueryBuilder(node.expression.expression, imports);
  if (!ts.isIdentifier(node)) return false;
  const type = declaredTypeOf(node);
  if (type) return namedTypes(type, imports).some(({ name }) => name.endsWith('QueryBuilder'));
  const value = declarationOf(node)?.initializer;
  return Boolean(value) && isQueryBuilder(value, imports);
}

/** El argumento en el que una llamada recibe la entidad o la tabla, o `undefined` si no recibe ninguna. */
function tableArgument(call, imports) {
  const method = calledMethod(call);
  if (!method || method === 'query') return undefined;
  const { arguments: args, expression: callee } = call;
  // `createQueryBuilder('factura')` dice un alias, y también `createQueryBuilder('factura', queryRunner)`.
  if (method === 'createQueryBuilder') return args.length > 1 && !isManager(args[1]) ? args[0] : undefined;
  const owner = unwrap(callee.expression);
  if (TAKES_TABLE.has(method)) {
    const isGlobal = ts.isIdentifier(owner) && !declarationOf(owner) && !imports.has(owner.text); // `Buffer.from(…)`
    return isGlobal ? undefined : args[TAKES_TABLE.get(method)];
  }
  return isManager(owner) || (method === 'update' && isQueryBuilder(owner, imports)) ? args[0] : undefined;
}

/** Lo que hace la llamada con la tabla que recibe. */
function actionOf(call) {
  const method = calledMethod(call);
  if (GIVES_REPOSITORY.has(method)) return TAKES_REPOSITORY;
  const isWriting = WRITING.has(method) || (method === 'from' && WRITES_WITH_FROM.has(calledMethod(unwrap(call.expression.expression))));
  return isWriting ? WRITES : READS;
}

const isStringType = (type) => Boolean(type) && (type.kind === ts.SyntaxKind.StringKeyword || (ts.isUnionTypeNode(type) && type.types.some(isStringType)));

/** Cómo se dice un nombre que no se puede leer: la expresión que lo escribe. */
const unreadable = (expression) => ({ expression: `\${${expression.getText().replace(/\s+/g, ' ')}}` });

/**
 * Las tablas que nombra un texto, `{ table | expression, line, action }`. Cada una sale una vez, y escribirla en una
 * parte de la consulta es escribirla.
 */
function namedInText(text, isGiven) {
  const found = new Map();
  for (const { schema, name, at, writes } of tablesIn(text.text)) {
    const written = schema === null ? name : `${schema}.${name}`;
    const hole = written.includes(HOLE) ? text.holeAt(at) : null;
    if (hole && isGiven(hole.expression)) continue;
    let named = [written];
    if (hole) named = written.split(HOLE).length === 2 && hole.values ? hole.values.map((value) => written.replace(HOLE, value)) : [];
    else if (written.includes(HOLE)) named = []; // el texto acaba detrás de `FROM`: el nombre se le añade en otra parte
    const tables = named.map((said) => ({ table: fullName(said.replaceAll('"', '')) }));
    for (const table of tables.length ? tables : [hole ? unreadable(hole.expression) : { expression: '…' }]) {
      const key = table.table ?? table.expression;
      const action = writes || found.get(key)?.action === WRITES ? WRITES : READS;
      found.set(key, { line: text.lineAt(at), ...found.get(key), ...table, action });
    }
  }
  return [...found.values()];
}

/**
 * Lo que dice un argumento que recibe una entidad o una tabla: `{ said }`, los nombres que puede valer; `{ className,
 * expression }`, la clase importada que da; o `{ expression }`, si es un nombre y el archivo no lo dice.
 */
function namedByArgument(argument, isAlwaysName, { imports, originals }) {
  const values = valuesOf(argument);
  if (values) return values.map((said) => ({ said }));
  const node = unwrap(argument);
  const declaration = ts.isIdentifier(node) ? declarationOf(node) : null;
  if (declaration && ts.isClassLike(declaration)) return [];
  if (ts.isIdentifier(node) && !declaration && imports.has(node.text)) return [{ className: originals.get(node.text) ?? node.text, ...unreadable(node) }];
  return isAlwaysName || isText(node) || isStringType(declaredTypeOf(node)) ? [unreadable(node)] : [];
}

/**
 * @param {string} file
 * @param {ts.SourceFile} sourceFile
 * @param {object[]} receivers los de `TABLE_NAME_RECEIVERS`
 * @returns `tables`, `{file,line,className,table}` (`className` es `null` en una tabla de unión); `names`, lo que
 *   nombra, `{file,line,action,receiver}` con `table`, `said`, `className` o `expression` (`resolveNames`); y
 *   `unreadable`, `{file,line,message}`.
 */
export function readTables(file, sourceFile, receivers) {
  const facts = { tables: [], names: [], unreadable: [] };
  const names = { imports: importedNames(sourceFile), originals: originalNames(sourceFile) };
  const { givenBy, isGiven } = receiversFrom(file, sourceFile, receivers);

  for (const text of textsOf(sourceFile)) facts.names.push(...namedInText(text, isGiven).map((named) => ({ file, ...named })));

  /** Lo que nombra un argumento, salvo que se lo dé quien llama a un receptor: entonces cuenta su llamada. */
  const addNamed = (argument, action, receiver = null) => {
    if (isGiven(argument)) return;
    const line = lineOf(argument);
    for (const named of namedByArgument(argument, receiver !== null, names)) facts.names.push({ file, line, action, ...named, ...(receiver ? { receiver } : {}) });
  };

  const visit = (node) => {
    if (ts.isClassDeclaration(node) || ts.isPropertyDeclaration(node)) {
      for (const decorator of ts.getDecorators(node) ?? []) {
        const kind = decoratorName(decorator);
        if (!DECLARING.has(kind)) continue;
        const table = declaredTable(decorator);
        if (table) facts.tables.push({ file, line: lineOf(decorator), className: kind === 'JoinTable' ? null : (node.name?.text ?? null), table });
        else facts.unreadable.push({ file, line: lineOf(decorator), message: `@${kind} sin el nombre de su tabla: escríbelo en el decorador` });
      }
    }
    const given = givenBy(node);
    if (given) addNamed(given.expression, READS, given.receiver);
    const argument = ts.isCallExpression(node) ? tableArgument(node, names.imports) : undefined;
    if (argument) addNamed(argument, actionOf(node));
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return facts;
}

/**
 * Los nombres con su tabla, leídos ya todos los archivos. Un nombre dado como texto es el de una entidad o el de una
 * tabla; una clase importada que es una entidad no es un nombre: su import ya se mide.
 *
 * @param {object[]} names los de `readTables`
 * @param {{ entities: object[], tables: object[] }} declared lo que declara producción
 * @returns `{file,line,action,receiver,table}`, con `table` `null` y `expression` si no se puede leer.
 */
export function resolveNames(names, { entities, tables }, unreadable) {
  const isEntity = new Set(entities.map(({ className }) => className));
  const tablesOf = (className) => [...new Set(tables.filter((t) => t.className === className).map(({ table }) => table))];
  return names.flatMap(({ said, className, table = null, expression, ...name }) => {
    if (className) return isEntity.has(className) ? [] : [{ ...name, table: null, expression }];
    if (said === undefined) return [table ? { ...name, table } : { ...name, table, expression }];
    const [first = fullName(said), ...others] = tablesOf(said);
    if (others.length) unreadable.push({ file: name.file, line: name.line, message: `${said} es la entidad de ${[first, ...others].join(' y de ')}: nombra la tabla` });
    return [{ ...name, table: first }];
  });
}
