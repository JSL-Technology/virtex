import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * One numbering mechanism instead of two (ARQ-04).
 *
 * Documents were numbered two ways: sales documents by `document_sequences` (a configurable prefix,
 * a next number moved forward in Settings, never restarting) and everything else by
 * `journal_entry_sequences` — a table named after journal entries that twelve unrelated documents
 * borrowed through reserved "journal" uuids, with prefix and format fixed in code. A purchase order
 * could not be given a company's own prefix, and the journal-entry table was written by modules that
 * do not own it.
 *
 * Both become `number_series` (how a series numbers: prefix, pattern, reset) and
 * `number_series_counters` (the last number handed out, per period). Every counter is carried over
 * exactly, so the next document of every series gets the number it would have got before, in the
 * same format:
 *
 * - a `document_sequences` row becomes a series that never restarts, `{prefix}{number:8}`, whose
 *   counter is `nextNumber - 1`;
 * - a `journal_entry_sequences` row under a reserved scope becomes the series of its document type,
 *   `{prefix}-{year}-{number:6}`, one counter per year;
 * - any other `journal_entry_sequences` row is a journal's own series, with the journal's code as
 *   prefix, one counter per year.
 *
 * The `VENDOR_BILL` and `JOURNAL_ENTRY` rows of `document_sequences` were never read (supplier bills
 * carry the supplier's number; journal entries were numbered per journal) and are not carried over.
 *
 * An assertion at the end refuses the migration if any counter did not arrive exactly.
 *
 * The two old tables do not disappear: the previous version still numbers through them, and going
 * back to it is how a bad release is undone. They become views over the same counters
 * (`previousVersionKeepsNumbering`), so both versions number from one counter and never repeat a
 * number. They go with the next version (`tools/db/awaiting-removal.json`).
 */
export class NumberSeries1790140100000 implements MigrationInterface {
  name = 'NumberSeries1790140100000';

  public async up(q: QueryRunner): Promise<void> {
    const setting = `NULLIF(current_setting('app.current_organization', true), '')`;
    const appRole = async (statement: string) => {
      await q.query(`
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN ${statement}; END IF;
        END $$`);
    };

    // Nothing may number a document while the counters move.
    await q.query(`LOCK TABLE "document_sequences", "journal_entry_sequences" IN EXCLUSIVE MODE`);

    await q.query(`
      CREATE TABLE "number_series" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "document_type" character varying(40) NOT NULL,
        "scope_id" uuid NOT NULL,
        "scope_label" character varying(80),
        "prefix" character varying(20) NOT NULL,
        "pattern" character varying(60) NOT NULL,
        "reset_policy" character varying(10) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_number_series" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_number_series_reset" CHECK ("reset_policy" IN ('YEARLY', 'NEVER')),
        CONSTRAINT "CHK_number_series_pattern" CHECK (
          "pattern" LIKE '%{number%' AND ("reset_policy" = 'NEVER' OR "pattern" LIKE '%{year}%')),
        CONSTRAINT "FK_number_series_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_number_series_type_scope"
        ON "number_series" ("organization_id", "document_type", "scope_id")`);

    await q.query(`
      CREATE TABLE "number_series_counters" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "series_id" uuid NOT NULL,
        "period" integer NOT NULL,
        "organization_id" uuid NOT NULL,
        "last_number" bigint NOT NULL DEFAULT 0,
        "legacy_scope_id" uuid,
        CONSTRAINT "PK_number_series_counters" PRIMARY KEY ("series_id", "period"),
        CONSTRAINT "UQ_number_series_counters_id" UNIQUE ("id"),
        CONSTRAINT "CHK_number_series_counters_last" CHECK ("last_number" >= 0),
        CONSTRAINT "FK_number_series_counters_series" FOREIGN KEY ("series_id")
          REFERENCES "number_series"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_number_series_counters_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);

    // ── Sales documents: configurable, never restarted ───────────────────────────────────────────
    await q.query(`
      INSERT INTO "number_series" ("organization_id", "document_type", "scope_id", "prefix", "pattern", "reset_policy")
      SELECT "organization_id", "type"::text, '${UNSCOPED}', "prefix", '{prefix}{number:8}', 'NEVER'
        FROM "document_sequences"
       WHERE "type"::text IN (${SALES.map((t) => `'${t}'`).join(', ')})`);
    await q.query(`
      INSERT INTO "number_series_counters" ("series_id", "period", "organization_id", "last_number")
      SELECT s."id", 0, s."organization_id", d."nextNumber" - 1
        FROM "document_sequences" d
        JOIN "number_series" s
          ON s."organization_id" = d."organization_id" AND s."document_type" = d."type"::text AND s."scope_id" = '${UNSCOPED}'`);

    // ── Documents that borrowed the journal-entry table under a reserved scope ───────────────────
    await q.query(`
      INSERT INTO "number_series" ("organization_id", "document_type", "scope_id", "prefix", "pattern", "reset_policy")
      SELECT DISTINCT j."organization_id", "reserved"."type", '${UNSCOPED}'::uuid, "reserved"."prefix", '{prefix}-{year}-{number:6}', 'YEARLY'
        FROM "journal_entry_sequences" j
        JOIN ${RESERVED_ROWS} ON "reserved"."scope_id" = j."journal_id"`);
    await q.query(`
      INSERT INTO "number_series_counters" ("series_id", "period", "organization_id", "last_number", "legacy_scope_id")
      SELECT s."id", j."year", j."organization_id", j."last_number", j."journal_id"
        FROM "journal_entry_sequences" j
        JOIN ${RESERVED_ROWS} ON "reserved"."scope_id" = j."journal_id"
        JOIN "number_series" s
          ON s."organization_id" = j."organization_id" AND s."document_type" = "reserved"."type" AND s."scope_id" = '${UNSCOPED}'`);

    // ── Journals: one series each, prefixed by the journal's code ────────────────────────────────
    await q.query(`
      INSERT INTO "number_series" ("organization_id", "document_type", "scope_id", "scope_label", "prefix", "pattern", "reset_policy")
      SELECT DISTINCT j."organization_id", 'JOURNAL_ENTRY', j."journal_id", jr."code", jr."code", '{prefix}-{year}-{number:6}', 'YEARLY'
        FROM "journal_entry_sequences" j
        JOIN "journals" jr ON jr."id" = j."journal_id" AND jr."organization_id" = j."organization_id"
       WHERE j."journal_id" NOT IN (${RESERVED_SCOPES})`);
    await q.query(`
      INSERT INTO "number_series_counters" ("series_id", "period", "organization_id", "last_number", "legacy_scope_id")
      SELECT s."id", j."year", j."organization_id", j."last_number", j."journal_id"
        FROM "journal_entry_sequences" j
        JOIN "number_series" s
          ON s."organization_id" = j."organization_id" AND s."document_type" = 'JOURNAL_ENTRY' AND s."scope_id" = j."journal_id"`);

    // ── Every counter arrived, exactly ───────────────────────────────────────────────────────────
    // A journal-entry counter whose journal no longer exists numbers nothing: nothing can be posted
    // to a deleted journal. It is the only row allowed not to arrive, and it is counted apart.
    await q.query(`
      DO $$
      DECLARE
        missing integer;
      BEGIN
        SELECT count(*) INTO missing FROM (
          SELECT d."organization_id", d."type"::text AS "type", '${UNSCOPED}'::uuid AS "scope", 0 AS "period", d."nextNumber" - 1 AS "last"
            FROM "document_sequences" d
           WHERE d."type"::text IN (${SALES.map((t) => `'${t}'`).join(', ')})
          UNION ALL
          SELECT j."organization_id", "reserved"."type", '${UNSCOPED}'::uuid, j."year", j."last_number"
            FROM "journal_entry_sequences" j JOIN ${RESERVED_ROWS} ON "reserved"."scope_id" = j."journal_id"
          UNION ALL
          SELECT j."organization_id", 'JOURNAL_ENTRY', j."journal_id", j."year", j."last_number"
            FROM "journal_entry_sequences" j
            JOIN "journals" jr ON jr."id" = j."journal_id" AND jr."organization_id" = j."organization_id"
           WHERE j."journal_id" NOT IN (${RESERVED_SCOPES})
          EXCEPT ALL
          SELECT s."organization_id", s."document_type", s."scope_id", c."period", c."last_number"
            FROM "number_series_counters" c JOIN "number_series" s ON s."id" = c."series_id"
        ) AS "lost";
        IF missing > 0 THEN
          RAISE EXCEPTION 'ARQ-04: % numbering counter(s) did not carry over exactly', missing;
        END IF;
        IF (SELECT count(*) FROM "number_series_counters") <> (
              (SELECT count(*) FROM "document_sequences" WHERE "type"::text IN (${SALES.map((t) => `'${t}'`).join(', ')}))
            + (SELECT count(*) FROM "journal_entry_sequences" j
                WHERE j."journal_id" IN (${RESERVED_SCOPES})
                   OR EXISTS (SELECT 1 FROM "journals" jr WHERE jr."id" = j."journal_id" AND jr."organization_id" = j."organization_id"))) THEN
          RAISE EXCEPTION 'ARQ-04: the number of counters changed in the move';
        END IF;
      END $$`);

    // ── Tenancy: each company sees and numbers only its own series ───────────────────────────────
    for (const table of ['number_series', 'number_series_counters']) {
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = ${setting}::uuid)
          WITH CHECK ("organization_id" = ${setting}::uuid)`);
    }
    // A series is configured, not deleted: deleting a series or a counter would restart its numbers
    // and duplicate documents already issued. Default privileges would grant DELETE; it is taken
    // back. A company that is removed takes its series with it through the cascade, which runs as
    // the tables' owner.
    for (const table of ['number_series', 'number_series_counters']) {
      await appRole(`GRANT SELECT, INSERT, UPDATE ON TABLE "${table}" TO virtex_app`);
      await appRole(`REVOKE DELETE, TRUNCATE ON TABLE "${table}" FROM virtex_app`);
    }
    // A counter never points at another company's series.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);

    await previousVersionKeepsNumbering(q, appRole);
    // The schema's owner maintains every company's rows here too, as on every table under row-level
    // security (SchemaOwnerMaintainsEveryRow1790134400000); verify:rls refuses a table without it.
    await q.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    const setting = `NULLIF(current_setting('app.current_organization', true), '')`;
    const appRole = async (statement: string) => {
      await q.query(`
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN ${statement}; END IF;
        END $$`);
    };

    await q.query(`LOCK TABLE "number_series", "number_series_counters" IN EXCLUSIVE MODE`);

    // The views the previous version numbered through go first: the tables take their names back.
    // `document_sequences_type_enum` stayed for the view.
    await dropPreviousVersionNumbering(q);
    await q.query(`
      CREATE TABLE "document_sequences" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "type" "document_sequences_type_enum" NOT NULL,
        "prefix" character varying(20) NOT NULL,
        "nextNumber" bigint NOT NULL DEFAULT '1',
        "isElectronic" boolean NOT NULL DEFAULT false,
        CONSTRAINT "PK_be5517d83b0425544ef91e6c897" PRIMARY KEY ("id"),
        CONSTRAINT "FK_df2838661664e1f045916622a03" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE UNIQUE INDEX "IDX_87588032a9f47096209473e85e" ON "document_sequences" ("organization_id", "type")`);
    await q.query(`
      CREATE TABLE "journal_entry_sequences" (
        "organization_id" uuid NOT NULL,
        "journal_id" uuid NOT NULL,
        "year" integer NOT NULL,
        "last_number" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_journal_entry_sequences" PRIMARY KEY ("organization_id", "journal_id", "year"),
        CONSTRAINT "FK_journal_entry_sequences_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);

    // The earlier tables knew one fixed format per kind: prefixes and counters go back, a pattern
    // changed in Settings does not (it had nowhere to live).
    await q.query(`
      INSERT INTO "document_sequences" ("organization_id", "type", "prefix", "nextNumber")
      SELECT s."organization_id", s."document_type"::"document_sequences_type_enum", s."prefix",
             COALESCE((SELECT c."last_number" FROM "number_series_counters" c WHERE c."series_id" = s."id" AND c."period" = 0), 0) + 1
        FROM "number_series" s
       WHERE s."document_type" IN (${SALES.map((t) => `'${t}'`).join(', ')})`);
    await q.query(`
      INSERT INTO "journal_entry_sequences" ("organization_id", "journal_id", "year", "last_number")
      SELECT s."organization_id", COALESCE("reserved"."scope_id", s."scope_id"), c."period", c."last_number"
        FROM "number_series_counters" c
        JOIN "number_series" s ON s."id" = c."series_id"
        LEFT JOIN ${RESERVED_ROWS} ON "reserved"."type" = s."document_type"
       WHERE s."document_type" NOT IN (${SALES.map((t) => `'${t}'`).join(', ')})`);

    for (const table of ['document_sequences', 'journal_entry_sequences']) {
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = ${setting}::uuid)
          WITH CHECK ("organization_id" = ${setting}::uuid)`);
      await appRole(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "${table}" TO virtex_app`);
    }

    // Dropping the tables drops the same-tenant guards installed on them.
    await q.query(`DROP TABLE "number_series_counters"`);
    await q.query(`DROP TABLE "number_series"`);
  }
}

const UNSCOPED = '00000000-0000-0000-0000-000000000000';

/** The sales documents `document_sequences` numbered; its other two types were never read. */
const SALES = ['CUSTOMER_INVOICE', 'QUOTE', 'CREDIT_NOTE', 'DEBIT_NOTE'] as const;

/** The reserved "journals" other documents numbered under, frozen as they were in code. */
const RESERVED: ReadonlyArray<readonly [scope: string, type: string, prefix: string]> = [
  ['00000000-0000-4000-8000-000000000001', 'CUSTOMER_RECEIPT', 'REC'],
  ['00000000-0000-4000-8000-000000000002', 'PURCHASE_REQUISITION', 'REQ'],
  ['00000000-0000-4000-8000-000000000003', 'PURCHASE_ORDER', 'PO'],
  ['00000000-0000-4000-8000-000000000004', 'INVENTORY_ADJUSTMENT', 'AJ'],
  ['00000000-0000-4000-8000-000000000005', 'STOCK_TRANSFER', 'TR'],
  ['00000000-0000-4000-8000-000000000006', 'GOODS_RECEIPT', 'GR'],
  ['00000000-0000-4000-8000-000000000007', 'VENDOR_PAYMENT', 'PAY'],
  ['00000000-0000-4000-8000-000000000008', 'VENDOR_DEBIT_NOTE', 'ND'],
  ['00000000-0000-4000-8000-000000000009', 'FIXED_ASSET', 'AF'],
  ['00000000-0000-4000-8000-00000000000a', 'PURCHASE_RETURN', 'DEV'],
  ['00000000-0000-4000-8000-00000000000b', 'PURCHASE_RFQ', 'RFQ'],
  ['00000000-0000-4000-8000-00000000000c', 'PURCHASE_AGREEMENT', 'CTR'],
];

/** The reserved scopes as a relation, for joining: `(scope_id, type, prefix)`. */
const RESERVED_ROWS = `(VALUES ${RESERVED.map(([scope, type, prefix]) => `('${scope}'::uuid, '${type}', '${prefix}')`).join(', ')}) AS "reserved"("scope_id", "type", "prefix")`;
const RESERVED_SCOPES = RESERVED.map(([scope]) => `'${scope}'::uuid`).join(', ');

/**
 * The previous version keeps numbering, from the same counters as this one.
 *
 * Going back to the previous image is how a bad release is undone (docs/operacion/releases-y-reversion.md),
 * and during a rolling deploy both versions run at once. That version numbers sales documents
 * through `document_sequences` (SELECT … FOR UPDATE, then an UPDATE of `nextNumber`) and every other
 * document through `journal_entry_sequences` (`INSERT … ON CONFLICT … DO UPDATE … RETURNING`). Two
 * copies of a counter kept in step by triggers would hand the same number twice, or deadlock, the
 * moment both versions number the same series. So there is ONE counter, and the two tables become
 * views over it:
 *
 *  - `journal_entry_sequences` is an automatically updatable view over `number_series_counters`,
 *    keyed as that table was keyed: `legacy_scope_id` is the journal, or the reserved scope of the
 *    document type, and `(organization_id, legacy_scope_id, period)` is unique, so the previous
 *    version's `ON CONFLICT` finds its arbiter. A counter it inserts gets its series from the scope
 *    (the series is created as this migration maps it, if it does not exist yet).
 *  - `document_sequences` is a view of the sales series with their period-0 counter; INSTEAD OF
 *    triggers turn a change of `prefix` or `nextNumber` into a change of the series and of the
 *    counter. Its FOR UPDATE locks the series and the counter, in that order, the order this
 *    version's own `update` takes them in; `allocate` takes only the counter.
 *  - Every series that never restarts gets its period-0 counter when it is created, so the view
 *    (an inner join: FOR UPDATE cannot lock the nullable side of an outer one) shows every one.
 *  - The first counter of a period may be inserted by both versions at once, each with its own
 *    `ON CONFLICT` arbiter; the loser would fail on the other's index instead of taking the next
 *    number. The insert of a counter that does not exist yet waits on a transaction lock of its
 *    key, so the second one finds the first and takes the next number.
 *
 * Both views run with the invoker's rights (`security_invoker`): the counters' row-level security
 * applies to whoever reads or numbers through them. Nothing can be deleted through them, as nothing
 * can be deleted from the counters (above). The views, `legacy_scope_id`, its index and the
 * triggers go with the next version (`tools/db/awaiting-removal.json`).
 */
async function previousVersionKeepsNumbering(q: QueryRunner, appRole: (statement: string) => Promise<void>): Promise<void> {
  const sales = SALES.map((t) => `'${t}'`).join(', ');

  await q.query(`
    CREATE UNIQUE INDEX "UQ_number_series_counters_legacy_scope"
      ON "number_series_counters" ("organization_id", "legacy_scope_id", "period")`);

  // A counter's two keys, whichever version inserts it; and the first of a period, one at a time.
  await q.query(`
    CREATE FUNCTION virtex_number_series_counter_keys() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      kind text;
      kind_prefix text;
      journal_code text;
      series uuid;
    BEGIN
      IF NEW."series_id" IS NULL THEN
        -- The previous version, through journal_entry_sequences: the scope names the series.
        IF NEW."legacy_scope_id" IS NULL THEN
          RAISE EXCEPTION 'a number counter needs its series' USING ERRCODE = '23502';
        END IF;
        SELECT "reserved"."type", "reserved"."prefix" INTO kind, kind_prefix
          FROM ${RESERVED_ROWS} WHERE "reserved"."scope_id" = NEW."legacy_scope_id";
        IF kind IS NOT NULL THEN
          INSERT INTO "number_series" ("organization_id", "document_type", "scope_id", "prefix", "pattern", "reset_policy")
          VALUES (NEW."organization_id", kind, '${UNSCOPED}', kind_prefix, '{prefix}-{year}-{number:6}', 'YEARLY')
          ON CONFLICT ("organization_id", "document_type", "scope_id") DO NOTHING;
          SELECT "id" INTO series FROM "number_series"
           WHERE "organization_id" = NEW."organization_id" AND "document_type" = kind AND "scope_id" = '${UNSCOPED}';
        ELSE
          SELECT j."code" INTO journal_code FROM "journals" j
           WHERE j."id" = NEW."legacy_scope_id" AND j."organization_id" = NEW."organization_id";
          IF journal_code IS NULL THEN
            RAISE EXCEPTION 'company % has no journal % to number entries in', NEW."organization_id", NEW."legacy_scope_id"
              USING ERRCODE = '23503';
          END IF;
          INSERT INTO "number_series" ("organization_id", "document_type", "scope_id", "scope_label", "prefix", "pattern", "reset_policy")
          VALUES (NEW."organization_id", 'JOURNAL_ENTRY', NEW."legacy_scope_id", journal_code, journal_code, '{prefix}-{year}-{number:6}', 'YEARLY')
          ON CONFLICT ("organization_id", "document_type", "scope_id") DO NOTHING;
          SELECT "id" INTO series FROM "number_series"
           WHERE "organization_id" = NEW."organization_id" AND "document_type" = 'JOURNAL_ENTRY' AND "scope_id" = NEW."legacy_scope_id";
        END IF;
        NEW."series_id" := series;
      ELSIF NEW."legacy_scope_id" IS NULL THEN
        -- This version: the scope the previous version keys the same counter by, if it numbers it.
        SELECT CASE WHEN s."document_type" = 'JOURNAL_ENTRY' THEN s."scope_id" ELSE "reserved"."scope_id" END
          INTO NEW."legacy_scope_id"
          FROM "number_series" s
          LEFT JOIN ${RESERVED_ROWS} ON "reserved"."type" = s."document_type" AND s."scope_id" = '${UNSCOPED}'
         WHERE s."id" = NEW."series_id";
      END IF;
      IF NOT EXISTS (SELECT 1 FROM "number_series_counters" WHERE "series_id" = NEW."series_id" AND "period" = NEW."period") THEN
        PERFORM pg_advisory_xact_lock(hashtextextended('number_series_counters:' || NEW."series_id" || ':' || NEW."period", 0));
      END IF;
      RETURN NEW;
    END $$`);
  await q.query(`
    CREATE TRIGGER "tg_number_series_counter_keys" BEFORE INSERT ON "number_series_counters"
      FOR EACH ROW EXECUTE FUNCTION virtex_number_series_counter_keys()`);

  // A series that never restarts has its one counter from the start.
  await q.query(`
    CREATE FUNCTION virtex_number_series_opens_counter() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO "number_series_counters" ("series_id", "period", "organization_id", "last_number")
      VALUES (NEW."id", 0, NEW."organization_id", 0)
      ON CONFLICT ("series_id", "period") DO NOTHING;
      RETURN NULL;
    END $$`);
  await q.query(`
    CREATE TRIGGER "tg_number_series_opens_counter" AFTER INSERT ON "number_series"
      FOR EACH ROW WHEN (NEW."reset_policy" = 'NEVER') EXECUTE FUNCTION virtex_number_series_opens_counter()`);
  await q.query(`
    INSERT INTO "number_series_counters" ("series_id", "period", "organization_id", "last_number")
    SELECT s."id", 0, s."organization_id", 0 FROM "number_series" s
     WHERE s."reset_policy" = 'NEVER'
       AND NOT EXISTS (SELECT 1 FROM "number_series_counters" c WHERE c."series_id" = s."id" AND c."period" = 0)`);

  // ── journal_entry_sequences: the counters, as that table keyed them ──────────────────────────
  await q.query(`DROP TABLE "journal_entry_sequences"`);
  await q.query(`
    CREATE VIEW "journal_entry_sequences" WITH (security_invoker = true) AS
      SELECT "organization_id", "legacy_scope_id" AS "journal_id", "period" AS "year", "last_number"
        FROM "number_series_counters"
       WHERE "legacy_scope_id" IS NOT NULL`);

  // ── document_sequences: the sales series with their counter ──────────────────────────────────
  await q.query(`DROP TABLE "document_sequences"`);
  await q.query(`
    CREATE VIEW "document_sequences" WITH (security_invoker = true) AS
      SELECT s."id", s."organization_id", s."document_type"::"document_sequences_type_enum" AS "type", s."prefix",
             c."last_number" + 1 AS "nextNumber", false AS "isElectronic"
        FROM "number_series" s
        JOIN "number_series_counters" c ON c."series_id" = s."id" AND c."period" = 0
       WHERE s."scope_id" = '${UNSCOPED}' AND s."reset_policy" = 'NEVER' AND s."document_type" IN (${sales})`);
  await q.query(`ALTER VIEW "document_sequences" ALTER COLUMN "id" SET DEFAULT uuid_generate_v4()`);
  await q.query(`ALTER VIEW "document_sequences" ALTER COLUMN "nextNumber" SET DEFAULT 1`);
  await q.query(`ALTER VIEW "document_sequences" ALTER COLUMN "isElectronic" SET DEFAULT false`);

  // A new company's sequences, as the previous version provisions them.
  await q.query(`
    CREATE FUNCTION virtex_document_sequences_insert() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE series uuid;
    BEGIN
      -- VENDOR_BILL and JOURNAL_ENTRY: provisioned and never read (supplier bills carry the supplier's
      -- number, entries are numbered per journal). Not carried over by the move either.
      IF NEW."type"::text NOT IN (${sales}) THEN
        RETURN NEW;
      END IF;
      INSERT INTO "number_series" ("id", "organization_id", "document_type", "scope_id", "prefix", "pattern", "reset_policy")
      VALUES (coalesce(NEW."id", uuid_generate_v4()), NEW."organization_id", NEW."type"::text, '${UNSCOPED}', NEW."prefix", '{prefix}{number:8}', 'NEVER')
      ON CONFLICT ("organization_id", "document_type", "scope_id") DO NOTHING;
      SELECT "id" INTO series FROM "number_series"
       WHERE "organization_id" = NEW."organization_id" AND "document_type" = NEW."type"::text AND "scope_id" = '${UNSCOPED}';
      UPDATE "number_series_counters" SET "last_number" = NEW."nextNumber" - 1
       WHERE "series_id" = series AND "period" = 0 AND "last_number" < NEW."nextNumber" - 1;
      NEW."id" := series;
      RETURN NEW;
    END $$`);
  await q.query(`
    CREATE TRIGGER "tg_document_sequences_insert" INSTEAD OF INSERT ON "document_sequences"
      FOR EACH ROW EXECUTE FUNCTION virtex_document_sequences_insert()`);

  // The previous version takes a number (or moves the series forward, or renames its prefix).
  await q.query(`
    CREATE FUNCTION virtex_document_sequences_update() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."organization_id" IS DISTINCT FROM OLD."organization_id"
         OR NEW."type" IS DISTINCT FROM OLD."type" OR NEW."isElectronic" IS DISTINCT FROM OLD."isElectronic" THEN
        RAISE EXCEPTION 'only the prefix and the next number of a document sequence change' USING ERRCODE = '0A000';
      END IF;
      IF NEW."nextNumber" < OLD."nextNumber" THEN
        RAISE EXCEPTION 'document sequence % may not go back from % to %', OLD."id", OLD."nextNumber", NEW."nextNumber"
          USING ERRCODE = '23514';
      END IF;
      IF NEW."prefix" IS DISTINCT FROM OLD."prefix" THEN
        UPDATE "number_series" SET "prefix" = NEW."prefix", "updated_at" = now() WHERE "id" = OLD."id";
      END IF;
      IF NEW."nextNumber" > OLD."nextNumber" THEN
        UPDATE "number_series_counters" SET "last_number" = NEW."nextNumber" - 1
         WHERE "series_id" = OLD."id" AND "period" = 0 AND "last_number" <= NEW."nextNumber" - 1;
        -- The counter moved past what the caller read: the number it read is already taken.
        IF NOT FOUND THEN
          RAISE EXCEPTION 'document sequence % moved on since it was read', OLD."id" USING ERRCODE = '40001';
        END IF;
      END IF;
      RETURN NEW;
    END $$`);
  await q.query(`
    CREATE TRIGGER "tg_document_sequences_update" INSTEAD OF UPDATE ON "document_sequences"
      FOR EACH ROW EXECUTE FUNCTION virtex_document_sequences_update()`);

  for (const view of ['document_sequences', 'journal_entry_sequences']) {
    await q.query(`REVOKE ALL ON TABLE "${view}" FROM PUBLIC`);
    await appRole(`GRANT SELECT, INSERT, UPDATE ON TABLE "${view}" TO virtex_app`);
  }
}

/** Takes away what {@link previousVersionKeepsNumbering} added, before the tables come back. */
async function dropPreviousVersionNumbering(q: QueryRunner): Promise<void> {
  await q.query(`DROP VIEW IF EXISTS "document_sequences"`);
  await q.query(`DROP VIEW IF EXISTS "journal_entry_sequences"`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_document_sequences_insert()`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_document_sequences_update()`);
  await q.query(`DROP TRIGGER IF EXISTS "tg_number_series_opens_counter" ON "number_series"`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_number_series_opens_counter()`);
  await q.query(`DROP TRIGGER IF EXISTS "tg_number_series_counter_keys" ON "number_series_counters"`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_number_series_counter_keys()`);
}
