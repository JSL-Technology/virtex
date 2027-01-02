import { QueryRunner } from 'typeorm';

/**
 * The numbering of NumberSeries1790140100000 that the previous version read, and the constants of
 * its move. Shared with NumberingOnlyOnTheSeries1790202500000, which retires the layer and whose down
 * puts it back. Not in `migrations/`: TypeORM takes every function a file there exports for a migration.
 */

export const UNSCOPED = '00000000-0000-0000-0000-000000000000';

/** The sales documents `document_sequences` numbered; its other two types were never read. */
export const SALES = ['CUSTOMER_INVOICE', 'QUOTE', 'CREDIT_NOTE', 'DEBIT_NOTE'] as const;

/** The reserved "journals" other documents numbered under, frozen as they were in code. */
export const RESERVED: ReadonlyArray<readonly [scope: string, type: string, prefix: string]> = [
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
export const RESERVED_ROWS = `(VALUES ${RESERVED.map(([scope, type, prefix]) => `('${scope}'::uuid, '${type}', '${prefix}')`).join(', ')}) AS "reserved"("scope_id", "type", "prefix")`;
export const RESERVED_SCOPES = RESERVED.map(([scope]) => `'${scope}'::uuid`).join(', ');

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
 * can be deleted from the counters. The views, `legacy_scope_id`, its index and the triggers went
 * with NumberingOnlyOnTheSeries1790202500000, whose down puts them back with this same function.
 *
 * The caller has dropped `document_sequences` and `journal_entry_sequences` (the tables), or never
 * had them: the views take their names.
 */
export async function previousVersionKeepsNumbering(q: QueryRunner, appRole: (statement: string) => Promise<void>): Promise<void> {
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
  await q.query(`
    CREATE VIEW "journal_entry_sequences" WITH (security_invoker = true) AS
      SELECT "organization_id", "legacy_scope_id" AS "journal_id", "period" AS "year", "last_number"
        FROM "number_series_counters"
       WHERE "legacy_scope_id" IS NOT NULL`);

  // ── document_sequences: the sales series with their counter ──────────────────────────────────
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
export async function dropPreviousVersionNumbering(q: QueryRunner): Promise<void> {
  await q.query(`DROP VIEW IF EXISTS "document_sequences"`);
  await q.query(`DROP VIEW IF EXISTS "journal_entry_sequences"`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_document_sequences_insert()`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_document_sequences_update()`);
  await q.query(`DROP TRIGGER IF EXISTS "tg_number_series_opens_counter" ON "number_series"`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_number_series_opens_counter()`);
  await q.query(`DROP TRIGGER IF EXISTS "tg_number_series_counter_keys" ON "number_series_counters"`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_number_series_counter_keys()`);
}
