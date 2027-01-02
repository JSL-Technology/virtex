import { QueryRunner } from 'typeorm';

/**
 * `analytical_report_data`, the view AnalyticalLedgerFacts1790140800000 kept for the previous
 * version over `analytical_ledger_facts`, and AnalyticViewRetired1790202900000 drops: that version was
 * never published. Its down puts the view back with these same functions.
 */

/** The materialized view's own columns, before its dimensions. */
export const BASELINE_COLUMNS = [
  'journal_entry_id',
  'journal_entry_line_id',
  'organization_id',
  'ledger_id',
  'date',
  'year',
  'month',
  'quarter',
  'account_id',
  'account_code',
  'account_name',
  'account_type',
  'account_category',
  'debit',
  'credit',
  'net_change',
] as const;

/** A dimension's column, as the previous version names it (`sanitizeColumnName`). */
export const dimensionColumn = (name: string) =>
  name.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();

/**
 * The dimension columns the previous version may ask the view for, each with the dimension it
 * reads: every column the materialized view has now, and one for every dimension the installation
 * has — the columns a successful rebuild would have given it. A column whose dimension is gone reads
 * the key its column names.
 */
export async function previousVersionDimensionColumns(
  q: QueryRunner,
): Promise<Array<{ column: string; name: string }>> {
  const dimensions: Array<{ name: string }> = await q.query(
    `SELECT DISTINCT "name" FROM "dimensions" ORDER BY "name"`,
  );
  const existing: Array<{ column: string }> = await q.query(`
    SELECT a."attname" AS "column"
      FROM pg_attribute a JOIN pg_class c ON c."oid" = a."attrelid" JOIN pg_namespace n ON n."oid" = c."relnamespace"
     WHERE n."nspname" = 'public' AND c."relname" = 'analytical_report_data' AND c."relkind" = 'm'
       AND a."attnum" > 0 AND NOT a."attisdropped"
     ORDER BY a."attnum"`);
  const columns = new Map<string, string>();
  for (const { name } of dimensions) {
    const column = dimensionColumn(name);
    if (!columns.has(column)) columns.set(column, name);
  }
  for (const { column } of existing) {
    if (!columns.has(column)) columns.set(column, column);
  }
  return [...columns]
    .filter(
      ([column]) => !(BASELINE_COLUMNS as readonly string[]).includes(column),
    )
    .map(([column, name]) => ({ column, name }));
}

/**
 * `analytical_report_data`, for the previous version, over the facts.
 *
 * That version queries it by name — `SELECT … FROM analytical_report_data WHERE organization_id = …`,
 * its dimensions as columns — and going back to it is how a bad release is undone. A plain view
 * keeps the name and the columns: the measures and the account as they were, `year`, `month` and
 * `quarter` as the numeric `EXTRACT` gave, each dimension the value the facts hold under its key
 * (lower case, spaces as `_`, the key the facts were written with).
 *
 * `security_invoker`: the view reads the facts as the caller, under their row security. A plain
 * view runs as its owner, the schema's owner, whom row security does not bind — it would have
 * handed every company's facts to any caller, the first finding about the materialized view
 * (AUDIT-003). What the previous version can no longer do is rebuild or refresh it: both failed for
 * the application role already («must be owner»), and now fail as «is not a materialized view».
 */
export async function previousVersionKeepsAnalyticView(
  q: QueryRunner,
  dimensions: Array<{ column: string; name: string }>,
): Promise<void> {
  const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;
  const dimensionColumns = dimensions.map(
    ({ column, name }) =>
      `,\n             f."dimensions" ->> lower(replace(${literal(name)}, ' ', '_')) AS "${column}"`,
  );
  await q.query(`
    CREATE VIEW "analytical_report_data" WITH (security_invoker = true) AS
      SELECT f."journal_entry_id", f."journal_entry_line_id", f."organization_id", f."ledger_id", f."date",
             f."year"::numeric AS "year", f."month"::numeric AS "month", f."quarter"::numeric AS "quarter",
             f."account_id", f."account_code", f."account_name", f."account_type", f."account_category",
             f."debit", f."credit", f."net_change"${dimensionColumns.join('')}
        FROM "analytical_ledger_facts" f`);
  await q.query(`
    COMMENT ON VIEW "analytical_report_data" IS
      'Kept for the previous version, over analytical_ledger_facts (AnalyticalLedgerFacts1790140800000). Read the facts.'`);
  await q.query(`REVOKE ALL ON "analytical_report_data" FROM PUBLIC`);
  await q.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
      GRANT SELECT ON "analytical_report_data" TO virtex_app;
    END IF;
  END $$`);
}

/** The view, and nothing it reads. */
export async function dropPreviousVersionAnalyticView(
  q: QueryRunner,
): Promise<void> {
  await q.query(`DROP VIEW IF EXISTS "analytical_report_data"`);
}
