import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The analytical cube becomes a table the database keeps current, with row-level security
 * (AUDIT-003).
 *
 * ## What it replaces, and why
 *
 * `analytical_report_data` was a MATERIALIZED VIEW. Three properties of that object were findings:
 *
 *   1. **No RLS.** PostgreSQL does not apply policies to a materialized view: it stores its own
 *      rows and the base tables' policies never reach them. Isolation depended entirely on the
 *      `WHERE organization_id` of each query — the one part of the product without a safety net.
 *   2. **DDL from the application.** Keeping it current meant `REFRESH MATERIALIZED VIEW`, and
 *      adding a dimension meant `DROP` + `CREATE MATERIALIZED VIEW` from a request. Both need the
 *      view's owner. The application role is not, and must not be, so both endpoints failed with
 *      «must be owner», and the hourly refresh failed with them, silently, every hour.
 *   3. **One object for every tenant.** A rebuild recomputed every company at once, and a tenant's
 *      action changed what every other tenant could query.
 *
 * ## The model now
 *
 * `analytical_ledger_facts` holds one row per ledger valuation of a line of a ledger entry
 * (`journal_entry_lines` × `journal_entry_line_valuations`, entries in `('Posted', 'Modified')`).
 * Dimensions are not columns any more: they are one `jsonb` object per row, with the key as the
 * query names it (lower case, spaces as `_`). A new dimension is new data, not new DDL.
 *
 *   - It has `organization_id` NOT NULL, so it takes `tenant_isolation`, FORCE included, like
 *     every other tenant table, and the verifier (`verify:rls`) requires it.
 *   - The application role may only READ it. Every write goes through a `SECURITY DEFINER`
 *     function owned by the migration role, with a fixed `search_path`, so no request can put a
 *     fact in it that the ledger does not hold.
 *   - Statement-level triggers with transition tables keep it current in the SAME transaction that
 *     changes the ledger: posting, modifying or voiding an entry, changing a line, a valuation, an
 *     account's name, type, category or code. There is no refresh window, and no row a tenant can
 *     see before the ledger commits it.
 *   - `analytics_rebuild_organization()` recomputes the facts of the CURRENT tenant only — it reads
 *     `app.current_organization` and refuses to run without it — and `analytics_fact_drift()`
 *     compares the facts with the ledger, which is what the hourly job checks and repairs.
 *
 * ## Why the definer functions scope by organization themselves
 *
 * The migration role is a superuser or has BYPASSRLS (`DB_MIGRATION_USERNAME`,
 * `1789006600000-ForceTenantRowLevelSecurity`), so inside a function it owns, policies do not
 * apply. The functions therefore never trust RLS to bound them: the trigger functions only touch
 * the entries and accounts named in the transition tables — rows the calling role was allowed to
 * write — and the two callable functions bound every statement by the session's organization.
 *
 * ## Deployment and recovery
 *
 *   - `up` creates the table, its functions and triggers, backfills every company in one
 *     statement, then drops the materialized view and its TypeORM metadata. Everything runs in
 *     the migration's transaction: a failure leaves the view untouched.
 *   - The backfill takes the triggers' tables' rows as they are; the triggers are created BEFORE
 *     the backfill, so a write committed concurrently either is seen by the backfill or fires the
 *     trigger. `analytics_fact_drift()` will say so if anything was missed.
 *   - `down` recreates the materialized view exactly as `1789320000000-AnalyticalViewLedgerStatuses`
 *     left it (dimension columns included) and drops everything this migration created.
 *   - The previous version still reads `analytical_report_data` by name; going back to it is how a
 *     bad release is undone. The name stays, as a plain view over the facts with the caller's row
 *     security (`previousVersionKeepsAnalyticView`); the next version drops it.
 */
export class AnalyticalLedgerFacts1790140800000 implements MigrationInterface {
  name = 'AnalyticalLedgerFacts1790140800000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "analytical_ledger_facts" (
        "journal_entry_line_id" uuid NOT NULL,
        "ledger_id" uuid NOT NULL,
        "journal_entry_id" uuid NOT NULL,
        "organization_id" uuid NOT NULL,
        "date" date NOT NULL,
        "year" integer NOT NULL,
        "month" integer NOT NULL,
        "quarter" integer NOT NULL,
        "account_id" uuid NOT NULL,
        "account_code" text,
        "account_name" jsonb,
        "account_type" "public"."accounts_type_enum",
        "account_category" "public"."accounts_category_enum",
        "debit" numeric(18,2) NOT NULL,
        "credit" numeric(18,2) NOT NULL,
        "net_change" numeric(18,2) NOT NULL,
        "dimensions" jsonb NOT NULL DEFAULT '{}'::jsonb,
        "refreshed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_analytical_ledger_facts" PRIMARY KEY ("journal_entry_line_id", "ledger_id"),
        CONSTRAINT "FK_analytical_ledger_facts_line" FOREIGN KEY ("journal_entry_line_id")
          REFERENCES "journal_entry_lines"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_analytical_ledger_facts_entry" FOREIGN KEY ("journal_entry_id")
          REFERENCES "journal_entries"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_analytical_ledger_facts_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_analytical_ledger_facts_dimensions" CHECK (jsonb_typeof("dimensions") = 'object')
      )
    `);
    await q.query(`CREATE INDEX "IDX_analytical_ledger_facts_org_ledger_date" ON "analytical_ledger_facts" ("organization_id", "ledger_id", "date")`);
    await q.query(`CREATE INDEX "IDX_analytical_ledger_facts_org_account" ON "analytical_ledger_facts" ("organization_id", "account_id")`);
    await q.query(`CREATE INDEX "IDX_analytical_ledger_facts_entry" ON "analytical_ledger_facts" ("journal_entry_id")`);
    await q.query(`CREATE INDEX "IDX_analytical_ledger_facts_dimensions" ON "analytical_ledger_facts" USING gin ("dimensions" jsonb_path_ops)`);

    // Like every foreign key between two tenant tables: the entry a fact points at must be of the
    // fact's own company, checked at commit (`1789300000000-SameTenantReferences`).
    await q.query(`SELECT virtex_install_same_tenant_guards()`);

    await q.query(`ALTER TABLE "analytical_ledger_facts" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "analytical_ledger_facts" FORCE ROW LEVEL SECURITY`);
    await q.query(`
      CREATE POLICY "tenant_isolation" ON "analytical_ledger_facts"
        USING ("organization_id" = NULLIF(current_setting('app.current_organization', true), '')::uuid)
        WITH CHECK ("organization_id" = NULLIF(current_setting('app.current_organization', true), '')::uuid)
    `);

    // `ALTER DEFAULT PRIVILEGES` (1789002100000) gave the app role write access to every new
    // table. This one is read-only for it: writes are the definer functions' alone.
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
        REVOKE ALL ON "analytical_ledger_facts" FROM virtex_app;
        GRANT SELECT ON "analytical_ledger_facts" TO virtex_app;
      END IF;
    END $$`);

    // ── Writers ──────────────────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE FUNCTION "public"."analytics_refresh_entries"(entry_ids uuid[]) RETURNS void
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF entry_ids IS NULL OR cardinality(entry_ids) = 0 THEN
          RETURN;
        END IF;
        DELETE FROM "public"."analytical_ledger_facts" f WHERE f."journal_entry_id" = ANY (entry_ids);
        ${insertFacts('je."id" = ANY (entry_ids)')}
      END
      $$
    `);

    await q.query(`
      CREATE FUNCTION "public"."analytics_refresh_accounts"(account_ids uuid[]) RETURNS void
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF account_ids IS NULL OR cardinality(account_ids) = 0 THEN
          RETURN;
        END IF;
        UPDATE "public"."analytical_ledger_facts" f
           SET "account_code" = ${ACCOUNT_CODE},
               "account_name" = acc."name",
               "account_type" = acc."type",
               "account_category" = acc."category",
               "refreshed_at" = now()
          FROM "public"."accounts" acc
         WHERE acc."id" = f."account_id"
           AND acc."id" = ANY (account_ids)
           AND f."organization_id" = acc."organization_id"
           AND (f."account_code" IS DISTINCT FROM ${ACCOUNT_CODE}
                OR f."account_name" IS DISTINCT FROM acc."name"
                OR f."account_type" IS DISTINCT FROM acc."type"
                OR f."account_category" IS DISTINCT FROM acc."category");
      END
      $$
    `);

    // ── Triggers ─────────────────────────────────────────────────────────────────────────────
    //
    // Statement level, so a bulk statement pays one refresh and not one per row. PostgreSQL does
    // not allow transition tables on a trigger with several events, nor with a column list, hence
    // one function per event shape, each filtering what actually changed.
    await q.query(`
      CREATE FUNCTION "public"."analytics_on_entries_changed"() RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        PERFORM "public"."analytics_refresh_entries"(ARRAY(
          SELECT n."id" FROM new_rows n JOIN old_rows o ON o."id" = n."id"
           WHERE n."status" IS DISTINCT FROM o."status"
              OR n."date" IS DISTINCT FROM o."date"
              OR n."organization_id" IS DISTINCT FROM o."organization_id"));
        RETURN NULL;
      END
      $$
    `);
    await q.query(`
      CREATE TRIGGER "trg_analytics_entries_update" AFTER UPDATE ON "journal_entries"
        REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
        FOR EACH STATEMENT EXECUTE FUNCTION "public"."analytics_on_entries_changed"()
    `);

    for (const [table, entryOf] of [
      ['journal_entry_lines', 'r."journal_entry_id"'],
      [
        'journal_entry_line_valuations',
        '(SELECT l."journal_entry_id" FROM "public"."journal_entry_lines" l WHERE l."id" = r."journal_entry_line_id")',
      ],
    ] as const) {
      for (const [event, rows] of [
        ['insert', ['new_rows']],
        ['update', ['new_rows', 'old_rows']],
        ['delete', ['old_rows']],
      ] as const) {
        const fn = `analytics_on_${table}_${event}`;
        const source = rows.map((t) => `SELECT ${entryOf} AS entry_id FROM ${t} r`).join(' UNION ');
        await q.query(`
          CREATE FUNCTION "public"."${fn}"() RETURNS trigger
          LANGUAGE plpgsql
          SECURITY DEFINER
          SET search_path = pg_catalog, pg_temp
          AS $$
          BEGIN
            PERFORM "public"."analytics_refresh_entries"(ARRAY(
              SELECT DISTINCT s.entry_id FROM (${source}) s WHERE s.entry_id IS NOT NULL));
            RETURN NULL;
          END
          $$
        `);
        const referencing = rows
          .map((t) => (t === 'new_rows' ? 'NEW TABLE AS new_rows' : 'OLD TABLE AS old_rows'))
          .join(' ');
        await q.query(`
          CREATE TRIGGER "trg_analytics_${table}_${event}" AFTER ${event.toUpperCase()} ON "${table}"
            REFERENCING ${referencing}
            FOR EACH STATEMENT EXECUTE FUNCTION "public"."${fn}"()
        `);
      }
    }

    await q.query(`
      CREATE FUNCTION "public"."analytics_on_accounts_update"() RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        PERFORM "public"."analytics_refresh_accounts"(ARRAY(
          SELECT n."id" FROM new_rows n JOIN old_rows o ON o."id" = n."id"
           WHERE n."name" IS DISTINCT FROM o."name"
              OR n."type" IS DISTINCT FROM o."type"
              OR n."category" IS DISTINCT FROM o."category"));
        RETURN NULL;
      END
      $$
    `);
    await q.query(`
      CREATE TRIGGER "trg_analytics_accounts_update" AFTER UPDATE ON "accounts"
        REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
        FOR EACH STATEMENT EXECUTE FUNCTION "public"."analytics_on_accounts_update"()
    `);

    for (const [event, rows] of [
      ['insert', ['new_rows']],
      ['update', ['new_rows', 'old_rows']],
      ['delete', ['old_rows']],
    ] as const) {
      const fn = `analytics_on_account_segments_${event}`;
      const source = rows.map((t) => `SELECT r."account_id" FROM ${t} r`).join(' UNION ');
      await q.query(`
        CREATE FUNCTION "public"."${fn}"() RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
        AS $$
        BEGIN
          PERFORM "public"."analytics_refresh_accounts"(ARRAY(
            SELECT DISTINCT s."account_id" FROM (${source}) s WHERE s."account_id" IS NOT NULL));
          RETURN NULL;
        END
        $$
      `);
      const referencing = rows
        .map((t) => (t === 'new_rows' ? 'NEW TABLE AS new_rows' : 'OLD TABLE AS old_rows'))
        .join(' ');
      await q.query(`
        CREATE TRIGGER "trg_analytics_account_segments_${event}" AFTER ${event.toUpperCase()} ON "account_segments"
          REFERENCING ${referencing}
          FOR EACH STATEMENT EXECUTE FUNCTION "public"."${fn}"()
      `);
    }

    // ── What the application may call ────────────────────────────────────────────────────────
    await q.query(`
      CREATE FUNCTION "public"."analytics_rebuild_organization"() RETURNS bigint
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        org uuid := NULLIF(current_setting('app.current_organization', true), '')::uuid;
        written bigint;
      BEGIN
        IF org IS NULL THEN
          RAISE EXCEPTION 'analytics_rebuild_organization() needs a tenant context'
            USING ERRCODE = '42501';
        END IF;
        -- Two rebuilds of the same company wait for each other instead of racing on the key.
        PERFORM pg_advisory_xact_lock(hashtextextended('analytics_rebuild:' || org::text, 0));
        DELETE FROM "public"."analytical_ledger_facts" f WHERE f."organization_id" = org;
        ${insertFacts('je."organization_id" = org')}
        GET DIAGNOSTICS written = ROW_COUNT;
        RETURN written;
      END
      $$
    `);

    await q.query(`
      CREATE FUNCTION "public"."analytics_fact_drift"()
      RETURNS TABLE ("missing" bigint, "unexpected" bigint)
      LANGUAGE plpgsql
      STABLE
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        org uuid := NULLIF(current_setting('app.current_organization', true), '')::uuid;
      BEGIN
        IF org IS NULL THEN
          RAISE EXCEPTION 'analytics_fact_drift() needs a tenant context'
            USING ERRCODE = '42501';
        END IF;
        RETURN QUERY
        WITH expected AS (
          SELECT ${FACT_SIGNATURE_SOURCE}
            ${SOURCE_FROM}
           WHERE je."organization_id" = org AND je."status" IN ${LEDGER_STATUSES}
        ), actual AS (
          SELECT ${FACT_SIGNATURE_TABLE}
            FROM "public"."analytical_ledger_facts" f
           WHERE f."organization_id" = org
        )
        SELECT (SELECT count(*) FROM (SELECT * FROM expected EXCEPT SELECT * FROM actual) m)::bigint,
               (SELECT count(*) FROM (SELECT * FROM actual EXCEPT SELECT * FROM expected) u)::bigint;
      END
      $$
    `);

    const functions = [
      'analytics_refresh_entries(uuid[])',
      'analytics_refresh_accounts(uuid[])',
      'analytics_on_entries_changed()',
      'analytics_on_accounts_update()',
      ...['insert', 'update', 'delete'].flatMap((e) => [
        `analytics_on_journal_entry_lines_${e}()`,
        `analytics_on_journal_entry_line_valuations_${e}()`,
        `analytics_on_account_segments_${e}()`,
      ]),
      'analytics_rebuild_organization()',
      'analytics_fact_drift()',
    ];
    for (const fn of functions) {
      await q.query(`REVOKE ALL ON FUNCTION "public".${fn} FROM PUBLIC`);
    }
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
        GRANT EXECUTE ON FUNCTION "public".analytics_rebuild_organization() TO virtex_app;
        GRANT EXECUTE ON FUNCTION "public".analytics_fact_drift() TO virtex_app;
      END IF;
    END $$`);

    // ── Backfill, then retire the view ───────────────────────────────────────────────────────
    await q.query(`DO $$ BEGIN ${insertFacts('TRUE')} END $$`);

    // The previous version reads the view by name, its dimensions as columns: they are read before
    // it goes, and the view comes back over the facts (`previousVersionKeepsAnalyticView`).
    const dimensionColumns = await previousVersionDimensionColumns(q);
    await q.query(`DROP MATERIALIZED VIEW IF EXISTS "analytical_report_data"`);
    await q.query(`DELETE FROM "typeorm_metadata" WHERE "type" = 'MATERIALIZED_VIEW' AND "name" = 'analytical_report_data'`);
    await previousVersionKeepsAnalyticView(q, dimensionColumns);
    // The schema's owner maintains every company's rows here too, as on every table under row-level
    // security (SchemaOwnerMaintainsEveryRow1790134400000); verify:rls refuses a table without it.
    await q.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // The previous version's view reads the facts: it goes first, and the materialized view takes
    // its name back below.
    await q.query(`DROP VIEW IF EXISTS "analytical_report_data"`);
    for (const [table, events] of [
      ['journal_entry_lines', ['insert', 'update', 'delete']],
      ['journal_entry_line_valuations', ['insert', 'update', 'delete']],
      ['account_segments', ['insert', 'update', 'delete']],
    ] as const) {
      for (const event of events) {
        await q.query(`DROP TRIGGER IF EXISTS "trg_analytics_${table}_${event}" ON "${table}"`);
        await q.query(`DROP FUNCTION IF EXISTS "public"."analytics_on_${table}_${event}"()`);
      }
    }
    await q.query(`DROP TRIGGER IF EXISTS "trg_analytics_entries_update" ON "journal_entries"`);
    await q.query(`DROP TRIGGER IF EXISTS "trg_analytics_accounts_update" ON "accounts"`);
    await q.query(`DROP FUNCTION IF EXISTS "public"."analytics_on_entries_changed"()`);
    await q.query(`DROP FUNCTION IF EXISTS "public"."analytics_on_accounts_update"()`);
    await q.query(`DROP FUNCTION IF EXISTS "public"."analytics_rebuild_organization"()`);
    await q.query(`DROP FUNCTION IF EXISTS "public"."analytics_fact_drift"()`);
    await q.query(`DROP FUNCTION IF EXISTS "public"."analytics_refresh_entries"(uuid[])`);
    await q.query(`DROP FUNCTION IF EXISTS "public"."analytics_refresh_accounts"(uuid[])`);
    await q.query(`DROP TABLE IF EXISTS "analytical_ledger_facts"`);

    // The view as 1789320000000 left it.
    const dimensions: Array<{ name: string }> = await q.query(`SELECT DISTINCT "name" FROM "dimensions"`);
    const dynamicColumns = [
      ...new Map(
        dimensions.map((dim) => [
          dim.name.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase(),
          `jel.dimensions ->> '${dim.name.replace(/'/g, "''")}' AS "${dim.name.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase()}"`,
        ]),
      ).values(),
    ].join(',\n');
    await q.query(`
      CREATE MATERIALIZED VIEW "analytical_report_data" AS
      SELECT
          je.id AS journal_entry_id,
          jel.id AS journal_entry_line_id,
          je.organization_id,
          jlv.ledger_id,
          je.date,
          EXTRACT(YEAR FROM je.date) AS year,
          EXTRACT(MONTH FROM je.date) AS month,
          EXTRACT(QUARTER FROM je.date) AS quarter,
          jel.account_id,
          (SELECT string_agg(seg."value", '-' ORDER BY seg."order")
             FROM "account_segments" seg
            WHERE seg."account_id" = acc."id") AS account_code,
          acc.name AS account_name,
          acc.type AS account_type,
          acc.category AS account_category,
          jlv.debit,
          jlv.credit,
          (jlv.debit - jlv.credit) AS net_change
          ${dynamicColumns ? `, ${dynamicColumns}` : ''}
      FROM journal_entry_lines jel
      INNER JOIN journal_entries je ON jel.journal_entry_id = je.id
      INNER JOIN accounts acc ON jel.account_id = acc.id
      INNER JOIN journal_entry_line_valuations jlv ON jlv.journal_entry_line_id = jel.id
      WHERE je.status IN ('Posted', 'Modified')
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS idx_analytical_data_org_ledger_date ON "analytical_report_data" (organization_id, ledger_id, date)`);
    await q.query(`CREATE INDEX IF NOT EXISTS idx_analytical_data_account ON "analytical_report_data" (account_id)`);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_analytical_report_data_line_ledger"
        ON "analytical_report_data" ("journal_entry_line_id", "ledger_id")
    `);
    await q.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
        GRANT SELECT ON "analytical_report_data" TO virtex_app;
      END IF;
    END $$`);
  }
}

/**
 * The ledger statuses the cube counts, frozen as of this migration (`LEDGER_STATUSES` today). A
 * migration describes the schema at ITS point in history; importing the live constant would make
 * replaying it produce whatever the constant says on the day it is replayed.
 */
const LEDGER_STATUSES = `('Posted', 'Modified')`;

const SOURCE_FROM = `
  FROM "public"."journal_entry_lines" jel
  JOIN "public"."journal_entries" je ON je."id" = jel."journal_entry_id"
  JOIN "public"."accounts" acc ON acc."id" = jel."account_id"
  JOIN "public"."journal_entry_line_valuations" jlv ON jlv."journal_entry_line_id" = jel."id"`;

const ACCOUNT_CODE = `(SELECT string_agg(seg."value", '-' ORDER BY seg."order")
                         FROM "public"."account_segments" seg
                        WHERE seg."account_id" = acc."id")`;

/**
 * The line's dimensions, keyed as `AnalyticalReportingService.query` names them: lower case, spaces
 * as underscores — the column names the materialized view used to give them. A line whose
 * `dimensions` is not an object contributes none rather than failing the posting.
 */
const DIMENSIONS = `CASE WHEN jsonb_typeof(jel."dimensions") = 'object' THEN
    COALESCE((SELECT jsonb_object_agg(lower(replace(d.key, ' ', '_')), d.value)
                FROM jsonb_each_text(jel."dimensions") AS d(key, value)), '{}'::jsonb)
  ELSE '{}'::jsonb END`;

/** What the drift check compares: everything a query can read, account attributes included. */
const FACT_SIGNATURE_SOURCE = `jel."id", jlv."ledger_id", je."id", je."date", jel."account_id",
            ${ACCOUNT_CODE}, acc."name", acc."type"::text, acc."category"::text,
            jlv."debit", jlv."credit", ${DIMENSIONS}`;
const FACT_SIGNATURE_TABLE = `f."journal_entry_line_id", f."ledger_id", f."journal_entry_id", f."date", f."account_id",
            f."account_code", f."account_name", f."account_type"::text, f."account_category"::text,
            f."debit", f."credit", f."dimensions"`;

function insertFacts(where: string): string {
  return `
        INSERT INTO "public"."analytical_ledger_facts" (
          "journal_entry_line_id", "ledger_id", "journal_entry_id", "organization_id", "date",
          "year", "month", "quarter", "account_id", "account_code", "account_name", "account_type",
          "account_category", "debit", "credit", "net_change", "dimensions", "refreshed_at")
        SELECT jel."id", jlv."ledger_id", je."id", je."organization_id", je."date",
               EXTRACT(YEAR FROM je."date")::int, EXTRACT(MONTH FROM je."date")::int,
               EXTRACT(QUARTER FROM je."date")::int,
               jel."account_id", ${ACCOUNT_CODE}, acc."name", acc."type", acc."category",
               jlv."debit", jlv."credit", jlv."debit" - jlv."credit", ${DIMENSIONS}, now()
          ${SOURCE_FROM}
         WHERE ${where} AND je."status" IN ${LEDGER_STATUSES}
        ON CONFLICT ("journal_entry_line_id", "ledger_id") DO UPDATE SET
          "journal_entry_id" = EXCLUDED."journal_entry_id",
          "organization_id" = EXCLUDED."organization_id",
          "date" = EXCLUDED."date", "year" = EXCLUDED."year", "month" = EXCLUDED."month",
          "quarter" = EXCLUDED."quarter", "account_id" = EXCLUDED."account_id",
          "account_code" = EXCLUDED."account_code", "account_name" = EXCLUDED."account_name",
          "account_type" = EXCLUDED."account_type", "account_category" = EXCLUDED."account_category",
          "debit" = EXCLUDED."debit", "credit" = EXCLUDED."credit",
          "net_change" = EXCLUDED."net_change", "dimensions" = EXCLUDED."dimensions",
          "refreshed_at" = EXCLUDED."refreshed_at";`;
}

/** The materialized view's own columns, before its dimensions. */
const BASELINE_COLUMNS = [
  'journal_entry_id', 'journal_entry_line_id', 'organization_id', 'ledger_id', 'date', 'year', 'month', 'quarter',
  'account_id', 'account_code', 'account_name', 'account_type', 'account_category', 'debit', 'credit', 'net_change',
] as const;

/** A dimension's column, as the previous version names it (`sanitizeColumnName`). */
const dimensionColumn = (name: string) => name.replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();

/**
 * The dimension columns the previous version may ask the view for, each with the dimension it
 * reads: every column the materialized view has now, and one for every dimension the installation
 * has — the columns a successful rebuild would have given it. A column whose dimension is gone reads
 * the key its column names.
 */
async function previousVersionDimensionColumns(q: QueryRunner): Promise<Array<{ column: string; name: string }>> {
  const dimensions: Array<{ name: string }> = await q.query(`SELECT DISTINCT "name" FROM "dimensions" ORDER BY "name"`);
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
    .filter(([column]) => !(BASELINE_COLUMNS as readonly string[]).includes(column))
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
async function previousVersionKeepsAnalyticView(q: QueryRunner, dimensions: Array<{ column: string; name: string }>): Promise<void> {
  const literal = (text: string) => `'${text.replace(/'/g, "''")}'`;
  const dimensionColumns = dimensions.map(
    ({ column, name }) => `,\n             f."dimensions" ->> lower(replace(${literal(name)}, ' ', '_')) AS "${column}"`,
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
