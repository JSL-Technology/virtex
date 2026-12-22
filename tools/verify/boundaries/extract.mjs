/**
 * Los hechos del árbol, sin interpretar la frontera: qué importa cada archivo, qué entidades declara y con cuáles las
 * relaciona por su nombre, cuáles registra con `forFeature`, a quién entrega su transacción, qué `forwardRef` usa y qué
 * tablas nombra.
 *
 * Las reglas (`rules.mjs`) los interpretan con un modelo (qué carpeta es de qué grupo, qué grupo puede
 * depender de cuál). Separar los hechos del modelo permite medir el mismo árbol con dos modelos y
 * comparar el resultado instancia por instancia. Del modelo, el lector solo necesita dos cosas:
 *
 * - qué archivos son código de prueba: ninguno declara una entidad ni una tabla de la aplicación, sus consultas
 *   no son de ella y producción no puede importarlos;
 * - qué funciones reciben el nombre de una tabla: sus llamadas la nombran.
 *
 * Los lee el compilador de TypeScript (`syntax.mjs`), no expresiones regulares: un decorador con
 * paréntesis anidados, un `/*` dentro de una cadena o un texto que cita un import no cambian lo que
 * hay en el árbol (ADR-0044 §2).
 */
import ts from 'typescript';
import { declarationOf, decoratorName, importedNames, lineOf, memberOf, namedTypes, parseSources, unwrap } from './syntax.mjs';
import { missingReceivers } from './receivers.mjs';
import { folderOf, resolveSpecifier } from './source.mjs';
import { readTables, resolveNames } from './tables.mjs';
import { handedOver } from './transactions.mjs';

/** Identifica el lector en las instantáneas: dos mediciones con lectores distintos no se mezclan. */
export const EXTRACTOR = 'typescript-2';

const ENTITY_DECORATORS = new Set(['ChildEntity', 'Entity', 'ViewEntity']);
const RELATION_DECORATORS = new Set(['ManyToMany', 'ManyToOne', 'OneToMany', 'OneToOne']);

/** El especificador de un nodo que importa otro archivo, o `null`. Un import de solo tipos también acopla. */
function specifierOf(node) {
  let literal = null;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) literal = node.moduleSpecifier;
  else if (ts.isExternalModuleReference(node)) literal = node.expression;
  else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) literal = node.argument.literal;
  else if (ts.isCallExpression(node)) {
    const { expression, arguments: args } = node;
    const loads = expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(expression) && expression.text === 'require');
    if (loads) [literal] = args;
  }
  return literal && ts.isStringLiteralLike(literal) && literal.text.startsWith('.') ? literal : null;
}

/** El último nombre de un identificador o de un acceso (`Entity`, `entities.Entity`), o `null`. */
const lastName = (node) => (ts.isIdentifier(node) ? node.text : ts.isPropertyAccessExpression(node) ? node.name.text : null);

/** La lista de entidades de `TypeOrmModule.forFeature([…])`, o `null` si la llamada es otra. */
function registrationOf(call) {
  const { expression, arguments: args } = call;
  if (!ts.isPropertyAccessExpression(expression) || expression.name.text !== 'forFeature') return null;
  if (lastName(expression.expression) !== 'TypeOrmModule') return null;
  return { at: expression.name, entities: args[0] && ts.isArrayLiteralExpression(args[0]) ? [...args[0].elements] : [null] };
}

/** La entidad que una relación dice por su nombre (`@ManyToOne('Organization')`), o `null` si dice su clase. */
function relatedByName(decorator) {
  if (!RELATION_DECORATORS.has(decoratorName(decorator)) || !ts.isCallExpression(decorator.expression)) return null;
  const [entity] = decorator.expression.arguments;
  return entity && ts.isStringLiteralLike(unwrap(entity)) ? unwrap(entity).text : null;
}

/** El módulo del que viene el valor o el tipo de una declaración: `x: Servicio` o `x = new Servicio()`. */
function moduleOfDeclaration({ type, initializer }, imports) {
  if (type) return namedTypes(type, imports).find((t) => t.specifier)?.specifier ?? null;
  const value = initializer && unwrap(initializer);
  return value && ts.isNewExpression(value) && ts.isIdentifier(value.expression) ? (imports.get(value.expression.text) ?? null) : null;
}

/**
 * Quién recibe una llamada y de qué módulo viene, si el archivo lo dice: un servicio inyectado
 * (`this.ledger.post`), una función importada (`closePeriod`), un método estático o un espacio de
 * nombres (`periods.close`), una variable con tipo (`port.post`) o una clase (`new Post`).
 */
function receiverOf(call, imports) {
  const callee = unwrap(call.expression);
  const imported = (identifier) => (declarationOf(identifier) ? null : (imports.get(identifier.text) ?? null));
  if (ts.isIdentifier(callee)) return { name: ts.isNewExpression(call) ? `new ${callee.text}` : callee.text, module: imported(callee) };
  if (!ts.isPropertyAccessExpression(callee)) return null;
  const owner = unwrap(callee.expression);
  const method = callee.name.text;
  if (ts.isPropertyAccessExpression(owner) && owner.expression.kind === ts.SyntaxKind.ThisKeyword) {
    const member = memberOf(call, owner.name.text);
    return { name: `${owner.name.text}.${method}`, module: member && moduleOfDeclaration(member, imports) };
  }
  if (!ts.isIdentifier(owner)) return null;
  const declaration = declarationOf(owner);
  return { name: `${owner.text}.${method}`, module: declaration ? moduleOfDeclaration(declaration, imports) : imported(owner) };
}

/** La clase de `forwardRef(() => Clase)`, o `null` si el argumento no la dice así. */
function forwardedClass(call) {
  const [factory] = call.arguments;
  return factory && ts.isArrowFunction(factory) && !ts.isBlock(factory.body) ? lastName(unwrap(factory.body)) : null;
}

/**
 * @param {Map<string, string>} sources ruta relativa → texto
 * @param {Set<string>} folders carpetas de primer nivel
 * @param {object} m el modelo compilado (`compile`)
 * @returns `imports` `{file,line,specifier,target}` (`target` es `null` si sale de la aplicación);
 *   `entities` `{file,className}`; `registrations` `{file,line,className,entityFile}`; `relations`, con la misma forma,
 *   las que producción declara por el nombre de la entidad: las que dicen su clase la importan, y ya se ven; `handoffs`
 *   `{file,line,receiver,argument,target}`: a quién se entrega la transacción y qué archivo lo declara;
 *   `forwardRefs` `{file,line,target}`; `tables` `{file,line,className,table}` y `tableNames`
 *   `{file,line,action,table,expression,receiver}`, las que declara y las que nombra producción (`tables.mjs`); y
 *   `unreadable` `{file,line,message}`: lo que no se puede leer, o se contaría como prueba sin serlo, y dejaría la
 *   medición corta.
 */
export function extractFacts(sources, folders, m) {
  const { files, unreadable } = parseSources(sources);
  const facts = { folders, imports: [], entities: [], registrations: [], relations: [], handoffs: [], forwardRefs: [], tables: [], tableNames: [], unreadable };
  unreadable.push(...missingReceivers(m.receivers, files));

  for (const [file, sourceFile] of files) {
    if (!m.isTest(file)) {
      const { tables, names, unreadable: unnamed } = readTables(file, sourceFile, m.receivers);
      facts.tables.push(...tables);
      facts.tableNames.push(...names);
      unreadable.push(...unnamed);
    }
    const imports = importedNames(sourceFile);
    const targetOf = (specifier) => (specifier?.startsWith('.') ? resolveSpecifier(file, specifier) : null);
    const cannotRead = (node, message) => unreadable.push({ file, line: lineOf(node), message });

    const visit = (node) => {
      const specifier = specifierOf(node);
      if (specifier) facts.imports.push({ file, line: lineOf(specifier), specifier: specifier.text, target: targetOf(specifier.text) });

      if (ts.isClassDeclaration(node) && node.name && ts.getDecorators(node)?.some((d) => ENTITY_DECORATORS.has(decoratorName(d)))) {
        facts.entities.push({ file, className: node.name.text });
      }

      const related = ts.isDecorator(node) && !m.isTest(file) ? relatedByName(node) : null;
      if (related) facts.relations.push({ file, line: lineOf(node), className: related });

      if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
        const registration = ts.isCallExpression(node) ? registrationOf(node) : null;
        for (const entity of registration?.entities ?? []) {
          const className = entity && lastName(entity);
          if (className) facts.registrations.push({ file, line: lineOf(registration.at), className, target: targetOf(imports.get(className)) });
          else cannotRead(entity ?? node, 'forFeature sin la lista de entidades escrita en la llamada');
        }
        const argument = (node.arguments ?? []).map(handedOver).find(Boolean);
        const receiver = argument && receiverOf(node, imports);
        const target = receiver && targetOf(receiver.module);
        if (target != null) facts.handoffs.push({ file, line: lineOf(node), receiver: receiver.name, argument, target });
        if (file.endsWith('.module.ts') && ts.isIdentifier(node.expression) && node.expression.text === 'forwardRef') {
          const target = forwardedClass(node);
          if (target) facts.forwardRefs.push({ file, line: lineOf(node), target });
          else cannotRead(node, 'forwardRef sin una clase: escribe forwardRef(() => Clase)');
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  for (const { file, line, target } of facts.imports) {
    if (target === null || m.isTest(file) || !m.isTestModule(target)) continue;
    unreadable.push({ file, line, message: `producción importa ${target}, que es código de prueba (TEST_FILES)` });
  }
  const production = facts.entities.filter((entity) => !m.isTest(entity.file));
  facts.tableNames = resolveNames(facts.tableNames, { entities: production, tables: facts.tables }, unreadable);
  const withEntity = ({ target, ...named }) => ({ ...named, entityFile: entityFileOf({ target, ...named }, production, folders, unreadable) });
  facts.registrations = facts.registrations.map(withEntity);
  facts.relations = facts.relations.map(withEntity);
  return facts;
}

/**
 * El archivo que declara una entidad, o `null` si no es de la aplicación. Dos contextos pueden tener una entidad con el
 * mismo nombre: entonces lo dice el import. Sin él, solo puede ser la de su carpeta.
 */
function entityFileOf({ file, line, className, target }, entities, folders, unreadable) {
  const declared = entities.filter((e) => e.className === className).map((e) => e.file);
  if (declared.length < 2) return declared[0] ?? null;
  const folder = folderOf(target ?? file, folders);
  const own = declared.filter((path) => folderOf(path, folders) === folder);
  if (own.length !== 1) unreadable.push({ file, line, message: `${className} está declarada en ${declared.join(' y ')}: impórtala desde su archivo` });
  return own[0] ?? null;
}
