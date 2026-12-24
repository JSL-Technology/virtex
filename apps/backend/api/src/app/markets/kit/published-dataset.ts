import type {
  PublishedCell,
  PublishedColumn,
  PublishedContent,
  PublishedDatasetDefinition,
  PublishedDatasetHandle,
  PublishedIssue,
  PublishedRow,
  PublishedTable,
  PublishedVersionRef,
} from '../contracts/publications';

/** A content larger than this is not a table somebody reads and signs. */
export const MAX_PUBLISHED_ROWS = 20_000;

const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const FACTORY: PublishedVersionRef = { versionId: null, revision: 0 };
const NOTHING: PublishedContent = {};

const isRealDate = (value: string): boolean => ISO_DATE.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const isBlank = (value: PublishedCell | undefined): boolean => value === null || value === undefined || value === '';

/**
 * A fact an authority publishes, answered from memory.
 *
 * A return, an invoice line or a deadline asks for it by calling `current`, without a query and
 * without knowing there are versions: `published-data` installs the one in force when the process
 * starts and whenever another takes its place. Until then, and in a test, it is what the program
 * ships with.
 */
export function publishedDataset<T>(definition: PublishedDatasetDefinition<T>): PublishedDatasetHandle<T> {
  let content = definition.factory?.content ?? emptyContent(definition.tables);
  let current = definition.read(content);
  let inForce = FACTORY;
  return {
    definition,
    get current() {
      return current;
    },
    get content() {
      return content;
    },
    get inForce() {
      return inForce;
    },
    install(next, version) {
      // Read first: a content that cannot be read never leaves the dataset half changed.
      const read = definition.read(next);
      content = next;
      current = read;
      inForce = version;
    },
    reset() {
      content = definition.factory?.content ?? emptyContent(definition.tables);
      current = definition.read(content);
      inForce = FACTORY;
    },
  };
}

export const emptyContent = (tables: readonly PublishedTable[]): PublishedContent => Object.fromEntries(tables.map((table) => [table.name, []]));

/**
 * The content in the one form it is stored, compared and signed: only the tables and columns
 * declared, dates without a time, numbers as numbers, blanks as null, rows by their key.
 *
 * Values that cannot be read as their column's type are kept as they came: `issuesOf` names them.
 */
export function canonicalContent(tables: readonly PublishedTable[], input: unknown): PublishedContent {
  const given = (typeof input === 'object' && input !== null ? input : NOTHING) as Record<string, unknown>;
  return Object.fromEntries(
    tables.map((table) => {
      const rows = Array.isArray(given[table.name]) ? (given[table.name] as unknown[]) : [];
      const canonical = rows
        .filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
        .map((row) => Object.fromEntries(table.columns.map((column) => [column.name, canonicalCell(column, row[column.name])])) as PublishedRow);
      return [table.name, canonical.sort((a, b) => compareText(keyOf(table, a), keyOf(table, b)))];
    }),
  );
}

function canonicalCell(column: PublishedColumn, value: unknown): PublishedCell {
  if (value === null || value === undefined) return null;
  const text = typeof value === 'string' ? value.normalize('NFC').trim() : value;
  if (text === '') return null;
  if ((column.type === 'integer' || column.type === 'decimal') && typeof text === 'string' && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (column.type === 'boolean' && (text === 'true' || text === 'false')) return text === 'true';
  if (typeof text === 'string' || typeof text === 'number' || typeof text === 'boolean') return text;
  return String(text);
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** What tells a row from the others of its table. */
export const keyOf = (table: PublishedTable, row: PublishedRow): string => table.key.map((name) => String(row[name] ?? '')).join('\u001f');

/** Everything wrong with a content, by table and row: its shape first, then what its owner checks. */
export function issuesOf(definition: PublishedDatasetDefinition<unknown>, content: PublishedContent): readonly PublishedIssue[] {
  const issues = definition.tables.flatMap((table) => tableIssues(table, content[table.name] ?? []));
  return issues.length > 0 ? issues : (definition.check?.(content) ?? []);
}

function tableIssues(table: PublishedTable, rows: readonly PublishedRow[]): PublishedIssue[] {
  const at = (key: string, row: number | null, column: string | null, args?: PublishedIssue['args']): PublishedIssue => ({
    key: `published_data.issue.${key}`,
    table: table.name,
    row,
    column,
    ...(args ? { args } : {}),
  });
  const minimum = table.minRows ?? 0;
  if (rows.length < minimum) return [at('too_few_rows', null, null, { minimum, found: rows.length })];
  if (rows.length > MAX_PUBLISHED_ROWS) return [at('too_many_rows', null, null, { maximum: MAX_PUBLISHED_ROWS, found: rows.length })];

  const issues: PublishedIssue[] = [];
  const seen = new Map<string, number>();
  rows.forEach((row, index) => {
    for (const column of table.columns) {
      const wrong = cellIssue(column, row[column.name]);
      if (wrong) issues.push(at(wrong.key, index + 1, column.name, wrong.args));
    }
    const key = keyOf(table, row);
    const first = seen.get(key);
    if (first === undefined) seen.set(key, index + 1);
    else issues.push(at('repeated_row', index + 1, table.key[0], { first }));
  });
  if (issues.length > 0 || !table.validity) return issues;
  return overlaps(table, rows).map(([row, other]) => at('overlapping_period', row, table.validity?.from ?? null, { first: other }));
}

function cellIssue(column: PublishedColumn, value: PublishedCell | undefined): { key: string; args?: Record<string, string | number> } | null {
  if (isBlank(value)) return column.required ? { key: 'required' } : null;
  switch (column.type) {
    case 'integer':
    case 'decimal':
      if (typeof value !== 'number' || !Number.isFinite(value)) return { key: 'not_a_number' };
      if (column.type === 'integer' && !Number.isInteger(value)) return { key: 'not_an_integer' };
      if (column.min !== undefined && value < column.min) return { key: 'below_minimum', args: { minimum: column.min } };
      if (column.max !== undefined && value > column.max) return { key: 'above_maximum', args: { maximum: column.max } };
      return null;
    case 'date':
      return typeof value === 'string' && isRealDate(value) ? null : { key: 'not_a_date' };
    case 'boolean':
      return typeof value === 'boolean' ? null : { key: 'not_yes_or_no' };
    case 'choice':
      return typeof value === 'string' && column.choices?.includes(value) ? null : { key: 'not_a_choice', args: { choices: (column.choices ?? []).join(', ') } };
    default:
      if (typeof value !== 'string') return { key: 'not_text' };
      if (column.maxLength !== undefined && value.length > column.maxLength) return { key: 'too_long', args: { maximum: column.maxLength } };
      if (column.pattern !== undefined && !new RegExp(`^(?:${column.pattern})$`, 'u').test(value)) return { key: 'wrong_format' };
      return null;
  }
}

/** Pairs of rows, from 1, that would both answer for the same day. */
function overlaps(table: PublishedTable, rows: readonly PublishedRow[]): Array<[number, number]> {
  const { from, to, per } = table.validity as NonNullable<PublishedTable['validity']>;
  const groups = new Map<string, Array<{ row: number; from: string; to: string }>>();
  rows.forEach((row, index) => {
    const group = per.map((name) => String(row[name] ?? '')).join('\u001f');
    const period = { row: index + 1, from: String(row[from]), to: isBlank(row[to]) ? '9999-12-31' : String(row[to]) };
    groups.set(group, [...(groups.get(group) ?? []), period]);
  });
  const found: Array<[number, number]> = [];
  for (const periods of groups.values()) {
    periods.sort((a, b) => compareText(a.from, b.from));
    for (let i = 0; i < periods.length; i++) {
      if (periods[i].to < periods[i].from) found.push([periods[i].row, periods[i].row]);
      if (i > 0 && periods[i].from <= periods[i - 1].to) found.push([periods[i].row, periods[i - 1].row]);
    }
  }
  return found;
}

/** The rows of a table in force on a day. */
export function inForceOn(table: PublishedTable, rows: readonly PublishedRow[], day: string): readonly PublishedRow[] {
  if (!table.validity) return rows;
  const { from, to } = table.validity;
  return rows.filter((row) => String(row[from]) <= day && (isBlank(row[to]) || day <= String(row[to])));
}

/** One row that is new, gone, or says something else. */
export interface PublishedRowChange {
  readonly table: string;
  readonly change: 'added' | 'removed' | 'changed';
  readonly key: PublishedRow;
  readonly before: PublishedRow | null;
  readonly after: PublishedRow | null;
  /** The columns that differ, for a changed row. */
  readonly columns: readonly string[];
}

/** What a content changes with respect to another, row by row: what whoever approves it reads. */
export function changesBetween(tables: readonly PublishedTable[], before: PublishedContent, after: PublishedContent): readonly PublishedRowChange[] {
  return tables.flatMap((table) => {
    const was = new Map((before[table.name] ?? []).map((row) => [keyOf(table, row), row]));
    const is = new Map((after[table.name] ?? []).map((row) => [keyOf(table, row), row]));
    const identity = (row: PublishedRow): PublishedRow => Object.fromEntries(table.key.map((name) => [name, row[name] ?? null]));
    const changes: PublishedRowChange[] = [];
    for (const [key, row] of is) {
      const old = was.get(key);
      if (!old) {
        changes.push({ table: table.name, change: 'added', key: identity(row), before: null, after: row, columns: [] });
        continue;
      }
      const columns = table.columns.map((column) => column.name).filter((name) => (old[name] ?? null) !== (row[name] ?? null));
      if (columns.length > 0) changes.push({ table: table.name, change: 'changed', key: identity(row), before: old, after: row, columns });
    }
    for (const [key, row] of was) {
      if (!is.has(key)) changes.push({ table: table.name, change: 'removed', key: identity(row), before: row, after: null, columns: [] });
    }
    return changes;
  });
}

/** The latest of the dates a column holds; null when it holds none, or one row has no end. */
export function lastDayOf(rows: readonly PublishedRow[], column: string): string | null {
  let last: string | null = null;
  for (const row of rows) {
    const day = row[column];
    if (isBlank(day)) return null;
    if (last === null || String(day) > last) last = String(day);
  }
  return last;
}
