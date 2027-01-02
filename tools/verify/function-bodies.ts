/**
 * Every column a PL/pgSQL function of the schema reads or writes exists.
 *
 * ## Why
 *
 * PostgreSQL does not track what a PL/pgSQL body references: `ALTER TABLE … DROP COLUMN` succeeds
 * while a trigger still selects that column, and the first statement that fires the trigger fails
 * in production with «column does not exist». That happened when `DomainOwnedSettings` moved the
 * receipt tolerance out of `organization_settings`: the tolerance trigger kept reading the dropped
 * column and every over-receipt failed (fixed by `ReceiptToleranceFromProcurementSettings`).
 *
 * `plpgsql_check` would validate the bodies exhaustively, but it is an extension the deployment does
 * not have. This check resolves what the bodies of this schema actually use — `"table" alias` after
 * FROM / JOIN / UPDATE / INTO, `alias."column"`, and `NEW."column"` / `OLD."column"` against the
 * table each trigger is on — against the catalog. It is not a parser: a reference it cannot
 * attribute to a table is not reported, so it can miss a mistake, never invent one.
 *
 * An alias names a table within its statement, as SQL scopes it. Resolved over the whole body, the
 * last `UPDATE "x" t` decided what every `t."column"` of the function was: the settings sync, nine
 * UPDATEs each aliased `t`, was reported with 52 columns «missing» from the ninth table.
 *
 * Runs against the migrated database (`DB_*`), in CI after migrations.
 */
import { Client } from 'pg';

interface Fn {
  name: string;
  body: string;
  triggerTables: string[];
}

async function main(): Promise<void> {
  const client = new Client({
    host: process.env['DB_HOST'],
    port: Number(process.env['DB_PORT'] ?? 5432),
    user: process.env['DB_USERNAME'],
    password: process.env['DB_PASSWORD'] || undefined,
    database: process.env['DB_NAME'],
  });
  await client.connect();
  try {
    const columns = new Map<string, Set<string>>();
    for (const row of (
      await client.query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`,
      )
    ).rows) {
      if (!columns.has(row.table_name)) columns.set(row.table_name, new Set());
      columns.get(row.table_name)!.add(row.column_name);
    }

    const functions: Fn[] = (
      await client.query<{ name: string; body: string; trigger_tables: string[] | null }>(
        `SELECT p.proname AS name, p.prosrc AS body,
                (SELECT array_agg(DISTINCT c.relname::text) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
                  WHERE t.tgfoid = p.oid AND NOT t.tgisinternal) AS trigger_tables
           FROM pg_proc p
           JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_language l ON l.oid = p.prolang
          WHERE n.nspname = 'public' AND l.lanname = 'plpgsql'`,
      )
    ).rows.map((r) => ({ name: r.name, body: r.body, triggerTables: r.trigger_tables ?? [] }));

    const problems: string[] = [];
    for (const fn of functions) {
      // Drop comments and string literals: neither names a column.
      const body = fn.body.replace(/--[^\n]*/g, '').replace(/'(?:[^']|'')*'/g, "''");

      // With literals blanked, a `;` ends a statement. A FOR … IN SELECT … LOOP stays with the first
      // statement of its loop, which is where its query's aliases are used.
      for (const statement of body.split(';')) {
        const aliases = aliasesOf(statement, columns);
        for (const m of statement.matchAll(/\b"?(\w+)"?\."(\w+)"/g)) {
          const [, qualifier, column] = m;
          const tables =
            /^(NEW|OLD)$/i.test(qualifier) ? fn.triggerTables : aliases.has(qualifier) ? [aliases.get(qualifier)!] : [];
          if (tables.length === 0) continue;
          // A trigger function shared by several tables branches on TG_TABLE_NAME: a NEW column is
          // wrong only when NO table it fires on has it.
          const missing = tables.filter((t) => !columns.get(t)?.has(column));
          if (missing.length === tables.length) problems.push(`${fn.name}: ${qualifier}."${column}" — no such column in ${missing.join(', ')}`);
        }
      }
    }

    if (problems.length) {
      console.error(`✗ PL/pgSQL functions that reference columns that do not exist:\n`);
      for (const p of [...new Set(problems)]) console.error(`  ${p}`);
      process.exit(1);
    }
    console.log(`✓ function-bodies: ${functions.length} PL/pgSQL functions, every attributable column exists.`);
  } finally {
    await client.end();
  }
}

/** The tables one statement names after FROM / JOIN / UPDATE / INTO, by name and by alias. */
function aliasesOf(statement: string, columns: ReadonlyMap<string, ReadonlySet<string>>): Map<string, string> {
  const aliases = new Map<string, string>();
  // The alias may not be a keyword — and must not CONSUME one: `INTO v FROM "t" x` would
  // otherwise swallow the FROM and never see the table.
  const KEYWORD = '(?:WHERE|SET|ON|USING|VALUES|SELECT|FROM|JOIN|LEFT|RIGHT|INNER|CROSS|GROUP|ORDER|LIMIT|RETURNING|FOR|AND|OR|DEFAULT|STRICT|WITH)\\b';
  const reference = new RegExp(
    `\\b(?:FROM|JOIN|UPDATE|INTO)\\s+(?:ONLY\\s+)?(?:public\\.)?"?(\\w+)"?(?:\\s+(?:AS\\s+)?(?!${KEYWORD})"?(\\w+)"?)?`,
    'gi',
  );
  for (const m of statement.matchAll(reference)) {
    const table = m[1];
    if (!columns.has(table)) continue;
    aliases.set(table, table);
    if (m[2]) aliases.set(m[2], table);
  }
  return aliases;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
