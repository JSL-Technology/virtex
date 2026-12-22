/**
 * Qué tablas nombra un texto SQL, y si las lee o las escribe (ADR-0045 §3).
 *
 * No es un analizador de SQL: busca las palabras clave detrás de las que va una tabla. Un analizador no lee
 * trozos de consulta ni interpolaciones, y buena parte del SQL de la aplicación se arma así. Pero no las busca
 * en el texto crudo, sino en sus piezas: un comentario, una cadena, `EXTRACT(… FROM …)` o `IS DISTINCT FROM`
 * no se confunden con una consulta.
 *
 * Los textos que no son SQL también dicen «from customers». Por eso un nombre de una sola palabra y sin
 * comillas solo cuenta si lo que lo rodea es SQL.
 */

/** Marca una interpolación (`${…}`) dentro del texto: un carácter de uso privado de Unicode, que ninguna consulta lleva. */
export const HOLE = '\uE000';

const PIECES = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|\$[a-z_]*\$|"((?:[^"]|"")+)"|[a-z_\uE000][\w$\uE000]*|\d[\w.]*|\S/gi;

/** Funciones cuyo `FROM` separa argumentos: `EXTRACT(YEAR FROM fecha)`. */
const FROM_IS_AN_ARGUMENT = new Set(['extract', 'overlay', 'substring', 'trim']);

/** Lo que cierra una lista de tablas en su nivel de paréntesis. */
const ENDS_LIST = new Set([
  ...['except', 'fetch', 'for', 'group', 'having', 'in', 'intersect', 'limit', 'offset', 'order', 'returning', 'select', 'set'],
  ...['union', 'values', 'when', 'where', 'window', ';'],
]);

/** Lo que no puede ser el nombre de una tabla ni su alias. */
const RESERVED = new Set([
  ...ENDS_LIST,
  ...['and', 'as', 'cross', 'do', 'from', 'full', 'inner', 'into', 'is', 'join', 'lateral', 'left', 'natural', 'not', 'on', 'only', 'or'],
  ...['right', 'table', 'then', 'to', 'using', 'with'],
]);

/** Lo que solo puede ir detrás de una tabla en una consulta. */
const CONTINUES_QUERY = new Set(['cross', 'full', 'inner', 'join', 'left', 'natural', 'right', 'where']);

/** Lo que hace que `UPDATE` no sea la sentencia: `FOR UPDATE`, `DO UPDATE SET`, `ON UPDATE CASCADE`. */
const BEFORE_CLAUSE_UPDATE = new Set(['do', 'for', 'key', 'on', 'or']);

/**
 * Las piezas de un texto, sin comentarios ni cadenas. `word` está en minúsculas, y un nombre entre comillas no la
 * tiene: nunca es una palabra clave. `loud` dice si está escrita en mayúsculas, como van aquí las palabras clave
 * del SQL y no van las de una frase. El cuerpo de `DO $$ … $$` es SQL: sus delimitadores solo lo separan.
 */
function piecesOf(text) {
  const pieces = [];
  for (const { 0: raw, 1: quoted, index: at } of text.matchAll(PIECES)) {
    if (/^(--|\/\*|')/.test(raw)) continue;
    if (quoted !== undefined) pieces.push({ at, name: quoted.replaceAll('""', '"'), quoted: true, word: null, loud: false });
    else if (/^\$[a-z_]*\$$/i.test(raw)) pieces.push({ at, name: null, quoted: false, word: ';', loud: false });
    else {
      const word = raw.toLowerCase();
      pieces.push({ at, name: /^[a-z_\uE000]/.test(word) ? word : null, quoted: false, word, loud: raw !== word && raw === raw.toUpperCase() });
    }
  }
  return pieces;
}

const isName = (piece) => piece?.name != null && (piece.quoted || !RESERVED.has(piece.word));

/** Dónde se cierra el paréntesis que se abre en `open`. */
function closingOf(pieces, open) {
  let depth = 0;
  for (let i = open; i < pieces.length; i += 1) {
    if (pieces[i].word === '(') depth += 1;
    else if (pieces[i].word === ')' && (depth -= 1) === 0) return i;
  }
  return pieces.length;
}

/**
 * Las tablas temporales de la consulta (`WITH nombre AS (…)`), y detrás de qué pieza tapan a una real con el
 * mismo nombre: del final de su definición, o de ninguna si la consulta es recursiva. Dentro de
 * `WITH invoices AS (SELECT … FROM invoices)`, `invoices` es la tabla real.
 */
function temporaryNames(pieces) {
  const hiddenAfter = new Map();
  const recursive = pieces.some((piece, i) => piece.word === 'recursive' && pieces[i - 1]?.word === 'with');
  pieces.forEach((piece, i) => {
    if (piece.word !== 'as') return;
    let open = i + 1;
    while (['materialized', 'not'].includes(pieces[open]?.word)) open += 1;
    if (pieces[open]?.word !== '(') return;
    let before = i - 1;
    if (pieces[before]?.word === ')') {
      while (before >= 0 && pieces[before].word !== '(') before -= 1;
      before -= 1;
    }
    if (!isName(pieces[before])) return;
    const { name } = pieces[before];
    hiddenAfter.set(name, Math.min(recursive ? -1 : closingOf(pieces, open), hiddenAfter.get(name) ?? Infinity));
  });
  return hiddenAfter;
}

/**
 * El nombre que empieza en `i`: `tabla`, `esquema.tabla` o `base.esquema.tabla`. Es `explicit` si por su forma solo
 * puede ser de SQL: va entre comillas, lleva esquema o tiene un guion bajo.
 */
function nameAt(pieces, i) {
  const parts = [pieces[i]];
  let end = i + 1;
  while (pieces[end]?.word === '.' && pieces[end + 1]?.name != null) {
    parts.push(pieces[end + 1]);
    end += 2;
  }
  const [table, schema] = parts.reverse();
  const explicit = table.quoted || schema != null || (table.name.includes('_') && !table.name.includes(HOLE));
  return { schema: schema?.name ?? null, name: table.name, explicit, end };
}

/** La pieza que sigue a la tabla y a su alias. */
function afterAlias(pieces, end) {
  let next = pieces[end]?.word === 'as' ? end + 1 : end;
  if (isName(pieces[next])) next += 1;
  return pieces[next];
}

/**
 * @param {string} text con cada interpolación reemplazada por `HOLE`
 * @returns {{ schema: string | null, name: string, at: number, writes: boolean }[]} en orden. `name` y `schema`
 *   llevan `HOLE` donde se interpolan. Si el texto acaba justo donde iría la tabla, `name` es `HOLE`: el nombre
 *   se le añade en otro sitio.
 */
export function tablesIn(text) {
  const pieces = piecesOf(text);
  const temporary = temporaryNames(pieces);
  const found = [];
  /** El nivel de paréntesis: la función que lo abre y, si va por una lista de tablas, cómo es. */
  let level = { opener: null, list: null };
  const outer = [];
  /** Si ya hay una sentencia: el `FROM` o el `USING` que sigue es el suyo. */
  let statement = false;

  /** Anota la tabla que empieza en `i`, si la hay. `certain` dice si lo que la rodea ya es SQL. */
  const table = (i, { writes = false, mayCall = false, dangling = false, certain }) => {
    let start = i;
    while (['lateral', 'only'].includes(pieces[start]?.word)) start += 1;
    if (pieces[start]?.word === '(') {
      while (pieces[start]?.word === '(') start += 1;
      if (pieces[start]?.word === HOLE) return false; // una subconsulta interpolada: su texto se lee donde está
    }
    if (!pieces[start] && dangling) found.push({ schema: null, name: HOLE, at: text.length - 1, writes });
    if (!isName(pieces[start])) return false;
    const { schema, name, explicit, end } = nameAt(pieces, start);
    if (mayCall && pieces[end]?.word === '(') return false; // una función: `FROM unnest(…)`
    if (schema === null && start > (temporary.get(name) ?? Infinity)) return false;
    if (!explicit && !certain(end)) return false;
    found.push({ schema, name, at: pieces[start].at, writes });
    return true;
  };

  pieces.forEach((piece, i) => {
    const { word, loud } = piece;
    const previous = pieces[i - 1];
    const next = pieces[i + 1];
    const continues = (end) => CONTINUES_QUERY.has(afterAlias(pieces, end)?.word);
    switch (word) {
      case '(':
        outer.push(level);
        level = { opener: previous?.word ?? null, list: null };
        break;
      case ')':
        level = outer.pop() ?? { opener: null, list: null };
        break;
      case ',':
        if (level.list) table(i + 1, { mayCall: true, ...level.list });
        break;
      case 'select':
      case 'delete':
        statement = true;
        level.list = null;
        break;
      case 'from': {
        if (previous?.word === 'distinct' || FROM_IS_AN_ARGUMENT.has(level.opener)) break;
        const inQuery = statement || loud;
        level.list = { certain: () => inQuery };
        // Un trozo de consulta puede empezar en su `FROM`, o detrás de sus columnas interpoladas.
        const opens = i === 0 || previous?.name === HOLE;
        table(i + 1, { writes: previous?.word === 'delete', mayCall: true, dangling: inQuery, certain: (end) => inQuery || (opens && continues(end)) });
        break;
      }
      case 'using':
        if (next?.word === '(' || !statement) break;
        level.list = { certain: () => true };
        table(i + 1, { mayCall: true, certain: () => true });
        break;
      case 'join': {
        const joins = ['cross', 'natural'].includes(previous?.word);
        table(i + 1, { mayCall: true, dangling: statement || loud, certain: (end) => loud || joins || ['on', 'using'].includes(afterAlias(pieces, end)?.word) });
        break;
      }
      case 'into': {
        const writes = ['insert', 'merge'].includes(previous?.word);
        if (table(i + 1, { writes: true, dangling: writes, certain: () => writes })) statement = true;
        break;
      }
      case 'update':
        if (BEFORE_CLAUSE_UPDATE.has(previous?.word)) break;
        if (table(i + 1, { writes: true, certain: (end) => afterAlias(pieces, end)?.word === 'set' })) statement = true;
        break;
      case 'truncate': {
        const names = next?.word === 'table' ? i + 2 : i + 1;
        if (table(names, { writes: true, certain: () => next?.word === 'table' })) level.list = { writes: true, certain: () => true };
        break;
      }
      case 'lock':
        if (next?.word === 'table' && table(i + 2, { certain: () => true })) level.list = { certain: () => true };
        break;
      case 'view':
        if (previous?.word !== 'materialized' || pieces[i - 2]?.word !== 'refresh') break;
        table(next?.word === 'concurrently' ? i + 2 : i + 1, { certain: () => true });
        break;
      default:
        if (ENDS_LIST.has(word)) level.list = null;
    }
  });
  return found;
}
