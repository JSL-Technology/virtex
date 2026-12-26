import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  code,
  createTermRules,
  dropPreviousVersionTerms,
  dropTermRules,
  previousVersionKeepsTerms,
  STANDARD_DAYS,
} from './support/previous-version-terms-1790140400000';

/**
 * Payment terms become a master record, and a supplier's currency a reference (ARQ-11).
 *
 * Before: a free-text sentence and a number of days on the customer, a number of days on the
 * supplier, a third number on the company — three fallbacks that disagreed (a quote turned into an
 * invoice fell back to 30 days, an invoice to 0, a bill ignored the company's default) — and a
 * «Términos de pago» screen that admitted in its own source that there was nothing behind it.
 * «50 % deposit, the rest at 30 days» could not be expressed.
 *
 * After:
 *  - `payment_terms` (code, name in the books' language and translations, early-payment discount,
 *    one company default) and `payment_term_installments` (share and days). A deferred trigger
 *    holds what a CHECK cannot: a term has at least one installment and they total exactly 100 %.
 *  - `customers.payment_term_id`, `suppliers.payment_term_id`, and on the documents that fall due —
 *    `invoices`, `vendor_bills` — the term and the schedule it gave (a snapshot: editing a term
 *    later does not move the dates of a document already issued).
 *  - Existing values are normalised by grouping on days: every company gets the standard terms
 *    plus one per number of days it actually used; each customer and supplier points at the term
 *    for its days; the company default becomes the term marked default. Every free-text sentence
 *    the days do not explain is written to `payment_term_migration_exceptions` for a person to
 *    review — nothing is guessed silently and nothing is lost.
 *  - The day columns and the free text stay, for the version before this one, which computes every
 *    due date from them; the database keeps them equal to the terms whichever version writes
 *    (`previousVersionKeepsTerms`). PaymentTermsOnlyOnTheTerms1790202700000 drops them.
 *  - `suppliers.currency_code` references `currency(code)`, like every document's currency already
 *    did.
 *
 * The literal names are written out (not read from the i18n catalogue): a migration records what
 * the change was and must not move when a translation is edited later.
 */
export class PaymentTerms1790140400000 implements MigrationInterface {
  name = 'PaymentTerms1790140400000';

  public async up(q: QueryRunner): Promise<void> {
    const setting = `NULLIF(current_setting('app.current_organization', true), '')`;
    const appRole = async (statement: string) => {
      await q.query(`
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN ${statement}; END IF;
        END $$`);
    };

    // ── The master ───────────────────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "payment_terms" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "code" character varying(20) NOT NULL,
        "name" character varying(100) NOT NULL,
        "name_translations" jsonb NOT NULL DEFAULT '{}',
        "is_default" boolean NOT NULL DEFAULT false,
        "is_active" boolean NOT NULL DEFAULT true,
        "early_discount_percentage" numeric(5,2),
        "early_discount_days" integer,
        "version" integer NOT NULL DEFAULT 1,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_terms" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payment_terms_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_payment_terms_name_translations" CHECK (jsonb_typeof("name_translations") = 'object'),
        CONSTRAINT "CHK_payment_terms_code" CHECK ("code" ~ '^[A-Z0-9][A-Z0-9_-]*$'),
        CONSTRAINT "CHK_payment_terms_default_active" CHECK (NOT "is_default" OR "is_active"),
        CONSTRAINT "CHK_payment_terms_discount" CHECK (
          ("early_discount_percentage" IS NULL AND "early_discount_days" IS NULL)
          OR ("early_discount_percentage" > 0 AND "early_discount_percentage" < 100 AND "early_discount_days" >= 0))
      )`);
    await q.query(`CREATE UNIQUE INDEX "UQ_payment_terms_code" ON "payment_terms" ("organization_id", "code")`);
    // One company default, at most.
    await q.query(`CREATE UNIQUE INDEX "UQ_payment_terms_default" ON "payment_terms" ("organization_id") WHERE "is_default"`);

    await q.query(`
      CREATE TABLE "payment_term_installments" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "payment_term_id" uuid NOT NULL,
        "sequence" smallint NOT NULL,
        "percentage" numeric(5,2) NOT NULL,
        "due_days" integer NOT NULL,
        CONSTRAINT "PK_payment_term_installments" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payment_term_installments_term" FOREIGN KEY ("payment_term_id") REFERENCES "payment_terms"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_payment_term_installments_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_payment_term_installments_percentage" CHECK ("percentage" > 0 AND "percentage" <= 100),
        CONSTRAINT "CHK_payment_term_installments_days" CHECK ("due_days" >= 0 AND "due_days" <= 3650),
        CONSTRAINT "CHK_payment_term_installments_sequence" CHECK ("sequence" >= 1)
      )`);
    await q.query(`CREATE UNIQUE INDEX "UQ_payment_term_installments_sequence" ON "payment_term_installments" ("payment_term_id", "sequence")`);
    await q.query(`CREATE UNIQUE INDEX "UQ_payment_term_installments_days" ON "payment_term_installments" ("payment_term_id", "due_days")`);

    // A CHECK sees one row; "the installments total 100 %" is about all of them. Deferred to commit,
    // so a term and its installments are written in one transaction in any order.
    await q.query(`
      CREATE OR REPLACE FUNCTION virtex_payment_term_is_whole() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        term uuid; parts integer; total numeric; discount_days integer; first_days integer;
      BEGIN
        -- Each branch names only the columns its table has: a CASE would evaluate them all.
        IF TG_TABLE_NAME = 'payment_terms' THEN
          term := NEW."id";
        ELSIF TG_OP = 'DELETE' THEN
          term := OLD."payment_term_id";
        ELSE
          term := NEW."payment_term_id";
        END IF;
        IF NOT EXISTS (SELECT 1 FROM "payment_terms" WHERE "id" = term) THEN RETURN NULL; END IF;
        SELECT count(*), coalesce(sum("percentage"), 0), min("due_days")
          INTO parts, total, first_days FROM "payment_term_installments" WHERE "payment_term_id" = term;
        IF parts = 0 THEN
          RAISE EXCEPTION 'payment term % has no installments', term USING ERRCODE = '23514';
        END IF;
        IF total <> 100 THEN
          RAISE EXCEPTION 'installments of payment term % total % %%, not 100 %%', term, total USING ERRCODE = '23514';
        END IF;
        SELECT "early_discount_days" INTO discount_days FROM "payment_terms" WHERE "id" = term;
        IF discount_days IS NOT NULL AND discount_days >= first_days THEN
          RAISE EXCEPTION 'early-payment discount of payment term % must end before its first installment', term USING ERRCODE = '23514';
        END IF;
        RETURN NULL;
      END $$`);
    // What the normalisation could not explain, for a person to review.
    await q.query(`
      CREATE TABLE "payment_term_migration_exceptions" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "party_type" character varying(10) NOT NULL,
        "party_id" uuid NOT NULL,
        "party_name" character varying(255),
        "original_text" character varying(255),
        "original_days" integer,
        "assigned_term_id" uuid,
        "reason" character varying(30) NOT NULL,
        "resolved_at" TIMESTAMP WITH TIME ZONE,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_payment_term_migration_exceptions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_payment_term_migration_exceptions_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_payment_term_migration_exceptions_term" FOREIGN KEY ("assigned_term_id") REFERENCES "payment_terms"("id") ON DELETE SET NULL,
        CONSTRAINT "CHK_payment_term_migration_exceptions_party" CHECK ("party_type" IN ('CUSTOMER', 'SUPPLIER')),
        CONSTRAINT "CHK_payment_term_migration_exceptions_reason" CHECK ("reason" IN ('TEXT_NOT_UNDERSTOOD', 'TEXT_CONTRADICTS_DAYS', 'DAYS_FROM_TEXT'))
      )`);
    await q.query(`CREATE INDEX "IDX_payment_term_migration_exceptions_open" ON "payment_term_migration_exceptions" ("organization_id") WHERE "resolved_at" IS NULL`);

    await createTermRules(q);

    // ── Normalisation: one term per number of days each company uses, plus the standard ones ────
    await q.query(`
      CREATE TEMP TABLE "_term_days" ON COMMIT DROP AS
      SELECT DISTINCT o."id" AS "organization_id", d."days"
        FROM "organizations" o
        CROSS JOIN LATERAL (
          SELECT unnest(ARRAY[${STANDARD_DAYS.join(', ')}]) AS "days"
          UNION SELECT c."payment_term_days" FROM "customers" c WHERE c."organization_id" = o."id" AND c."payment_term_days" IS NOT NULL
          UNION SELECT s."payment_term_days" FROM "suppliers" s WHERE s."organization_id" = o."id" AND s."payment_term_days" IS NOT NULL
          UNION SELECT st."default_payment_term_days" FROM "organization_settings" st WHERE st."organization_id" = o."id"
          -- A sentence with no days beside it that states them ("30 días", "Neto 45", "Contado").
          UNION SELECT virtex_payment_term_days_of_text(c."paymentTerms")
                  FROM "customers" c
                 WHERE c."organization_id" = o."id" AND c."payment_term_days" IS NULL
        ) d
       WHERE d."days" IS NOT NULL AND d."days" BETWEEN 0 AND 3650`);

    await q.query(`
      INSERT INTO "payment_terms" ("organization_id", "code", "name", "name_translations")
      SELECT t."organization_id", ${code('t."days"')},
             virtex_payment_term_name(o."books_language", t."days"), virtex_payment_term_translations(o."books_language", t."days")
        FROM "_term_days" t JOIN "organizations" o ON o."id" = t."organization_id"`);
    await q.query(`
      INSERT INTO "payment_term_installments" ("organization_id", "payment_term_id", "sequence", "percentage", "due_days")
      SELECT p."organization_id", p."id", 1, 100, t."days"
        FROM "_term_days" t
        JOIN "payment_terms" p ON p."organization_id" = t."organization_id" AND p."code" = ${code('t."days"')}`);
    // Dropped once used, not left to the commit: a run inside a longer transaction may run again.
    await q.query(`DROP TABLE "_term_days"`);

    // The company default: the term for the days the company had, `Contado` when it had none.
    await q.query(`
      UPDATE "payment_terms" p SET "is_default" = true
        FROM "organizations" o
        LEFT JOIN "organization_settings" st ON st."organization_id" = o."id"
       WHERE p."organization_id" = o."id" AND p."code" = ${code('coalesce(st."default_payment_term_days", 0)')}`);

    // ── Parties point at their term ──────────────────────────────────────────────────────────────
    for (const table of ['customers', 'suppliers']) {
      await q.query(`ALTER TABLE "${table}" ADD COLUMN "payment_term_id" uuid`);
      await q.query(`
        ALTER TABLE "${table}" ADD CONSTRAINT "FK_${table}_payment_term"
          FOREIGN KEY ("payment_term_id") REFERENCES "payment_terms"("id") ON DELETE RESTRICT`);
      await q.query(`CREATE INDEX "IDX_${table}_payment_term" ON "${table}" ("payment_term_id") WHERE "payment_term_id" IS NOT NULL`);
      await q.query(`
        UPDATE "${table}" x SET "payment_term_id" = p."id"
          FROM "payment_terms" p
         WHERE p."organization_id" = x."organization_id" AND x."payment_term_days" IS NOT NULL
           AND p."code" = ${code('x."payment_term_days"')}`);
    }

    // Customers' sentences, by the rules of `createTermRules`: a customer with no days takes the
    // days its sentence states; every sentence its days do not explain is reported, never guessed.
    await q.query(`
      UPDATE "customers" c SET "payment_term_id" = p."id"
        FROM "payment_terms" p
       WHERE c."payment_term_days" IS NULL
         AND p."organization_id" = c."organization_id"
         AND p."code" = ${code('virtex_payment_term_days_of_text(c."paymentTerms")')}`);
    await q.query(`
      INSERT INTO "payment_term_migration_exceptions"
        ("organization_id", "party_type", "party_id", "party_name", "original_text", "original_days", "assigned_term_id", "reason")
      SELECT c."organization_id", 'CUSTOMER', c."id", c."companyName", left(c."paymentTerms", 255), c."payment_term_days", c."payment_term_id", r."reason"
        FROM "customers" c
        CROSS JOIN LATERAL (SELECT virtex_payment_term_text_reason(c."paymentTerms", c."payment_term_days", c."payment_term_id") AS "reason") r
       WHERE r."reason" IS NOT NULL`);
    // A party has one open report at most: the previous version's later sentences update it.
    await q.query(`
      CREATE UNIQUE INDEX "UQ_payment_term_migration_exceptions_open_party"
        ON "payment_term_migration_exceptions" ("party_type", "party_id") WHERE "resolved_at" IS NULL`);

    // ── Documents that fall due carry their term and the schedule it gave ────────────────────────
    for (const table of ['invoices', 'vendor_bills']) {
      await q.query(`
        ALTER TABLE "${table}"
          ADD COLUMN "payment_term_id" uuid,
          ADD COLUMN "payment_schedule" jsonb,
          ADD COLUMN "early_payment_discount" jsonb`);
      await q.query(`
        ALTER TABLE "${table}" ADD CONSTRAINT "FK_${table}_payment_term"
          FOREIGN KEY ("payment_term_id") REFERENCES "payment_terms"("id") ON DELETE RESTRICT`);
      await q.query(`CREATE INDEX "IDX_${table}_payment_term" ON "${table}" ("payment_term_id") WHERE "payment_term_id" IS NOT NULL`);
      await q.query(`
        ALTER TABLE "${table}" ADD CONSTRAINT "CHK_${table}_payment_schedule"
          CHECK ("payment_schedule" IS NULL OR (jsonb_typeof("payment_schedule") = 'array' AND jsonb_array_length("payment_schedule") >= 1))`);
    }

    // ── What the previous version still reads ────────────────────────────────────────────────────
    // The days, the sentence and the company's default days stay: going back to the previous image is
    // how a bad release is undone, and that version computes every due date from them. The database
    // keeps them equal to the terms (`previousVersionKeepsTerms`, below, once the terms are whole).
    // A supplier's days may now be those of any term's last installment, which the installments
    // bound to ten years: the old bound of a year would refuse this version's writes.
    await q.query(`ALTER TABLE "suppliers" DROP CONSTRAINT IF EXISTS "CHK_suppliers_payment_term_days"`);
    await q.query(`
      ALTER TABLE "suppliers" ADD CONSTRAINT "CHK_suppliers_payment_term_days"
        CHECK ("payment_term_days" IS NULL OR ("payment_term_days" >= 0 AND "payment_term_days" <= 3650))`);

    // ── A supplier's currency is a currency ──────────────────────────────────────────────────────
    await q.query(`UPDATE "suppliers" SET "currency_code" = upper("currency_code") WHERE "currency_code" <> upper("currency_code")`);
    await q.query(`
      ALTER TABLE "suppliers" ADD CONSTRAINT "FK_suppliers_currency"
        FOREIGN KEY ("currency_code") REFERENCES "currency"("code") ON DELETE NO ACTION`);

    // ── Who reads the master ─────────────────────────────────────────────────────────────────────
    // The screen asked for `treasury:view`; it has its own permission now. Every role that could open
    // it keeps it, and the system accountant gets it, as `roles.config` gives new companies. Nobody
    // gets `payment_terms:manage`: the screen could not change anything before. Administrators hold '*'.
    await q.query(`
      UPDATE "roles"
         SET "permissions" = "permissions" || ',payment_terms:view'
       WHERE ('treasury:view' = ANY (string_to_array(coalesce("permissions", ''), ','))
              OR ("name" = 'ACCOUNTANT' AND "is_system_role"))
         AND coalesce("permissions", '') <> ''
         AND NOT ('payment_terms:view' = ANY (string_to_array("permissions", ',')))`);
    await q.query(`
      UPDATE "roles" SET "permissions" = 'payment_terms:view'
       WHERE "name" = 'ACCOUNTANT' AND "is_system_role" AND coalesce("permissions", '') = ''`);

    // ── Tenancy ──────────────────────────────────────────────────────────────────────────────────
    for (const table of ['payment_terms', 'payment_term_installments', 'payment_term_migration_exceptions']) {
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = ${setting}::uuid)
          WITH CHECK ("organization_id" = ${setting}::uuid)`);
      await appRole(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "${table}" TO virtex_app`);
    }
    // No reference to a term may point at another company's.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);

    // Every term the normalisation wrote is whole — checked once here, then held by the triggers,
    // which are created last: a deferred trigger with events pending would forbid the ALTERs above.
    await q.query(`
      DO $$ BEGIN
        IF EXISTS (
          SELECT 1 FROM "payment_terms" p
           WHERE coalesce((SELECT sum(i."percentage") FROM "payment_term_installments" i WHERE i."payment_term_id" = p."id"), 0) <> 100
        ) THEN RAISE EXCEPTION 'ARQ-11: a migrated payment term does not total 100 %%'; END IF;
      END $$`);
    await q.query(`
      CREATE CONSTRAINT TRIGGER "tg_payment_term_whole" AFTER INSERT OR UPDATE ON "payment_terms"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION virtex_payment_term_is_whole()`);
    await q.query(`
      CREATE CONSTRAINT TRIGGER "tg_payment_term_installments_whole" AFTER INSERT OR UPDATE OR DELETE ON "payment_term_installments"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION virtex_payment_term_is_whole()`);
    await previousVersionKeepsTerms(q);
    // The schema's owner maintains every company's rows here too, as on every table under row-level
    // security (SchemaOwnerMaintainsEveryRow1790134400000); verify:rls refuses a table without it.
    await q.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await dropPreviousVersionTerms(q);
    await q.query(`
      UPDATE "roles"
         SET "permissions" = array_to_string(
               array_remove(array_remove(string_to_array("permissions", ','), 'payment_terms:view'), 'payment_terms:manage'), ',')
       WHERE string_to_array(coalesce("permissions", ''), ',') && ARRAY['payment_terms:view', 'payment_terms:manage']`);
    await q.query(`ALTER TABLE "suppliers" DROP CONSTRAINT IF EXISTS "FK_suppliers_currency"`);

    // The day columns and the sentences never left, and the triggers kept them equal to the terms:
    // they are what the previous version reads, as they stand. Only the old bound of a year comes
    // back — a longer term is held at a year, as the old model always held it.
    await q.query(`ALTER TABLE "suppliers" DROP CONSTRAINT IF EXISTS "CHK_suppliers_payment_term_days"`);
    await q.query(`UPDATE "suppliers" SET "payment_term_days" = 365 WHERE "payment_term_days" > 365`);
    await q.query(`
      ALTER TABLE "suppliers" ADD CONSTRAINT "CHK_suppliers_payment_term_days"
        CHECK ("payment_term_days" IS NULL OR ("payment_term_days" >= 0 AND "payment_term_days" <= 365))`);

    // The same-tenant guard on each foreign key to a term depends on its column; it goes first.
    for (const table of ['invoices', 'vendor_bills', 'customers', 'suppliers']) {
      await q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', 'tg_same_tenant_' || substr(md5('FK_${table}_payment_term'), 1, 24), '${table}');
        END $$`);
    }
    for (const table of ['invoices', 'vendor_bills']) {
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "CHK_${table}_payment_schedule"`);
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "FK_${table}_payment_term"`);
      await q.query(`DROP INDEX IF EXISTS "IDX_${table}_payment_term"`);
      await q.query(`ALTER TABLE "${table}" DROP COLUMN "early_payment_discount", DROP COLUMN "payment_schedule", DROP COLUMN "payment_term_id"`);
    }
    for (const table of ['customers', 'suppliers']) {
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "FK_${table}_payment_term"`);
      await q.query(`DROP INDEX IF EXISTS "IDX_${table}_payment_term"`);
      await q.query(`ALTER TABLE "${table}" DROP COLUMN "payment_term_id"`);
    }
    await q.query(`DROP TABLE "payment_term_migration_exceptions"`);
    await q.query(`DROP TABLE "payment_term_installments"`);
    await q.query(`DROP TABLE "payment_terms"`);
    await q.query(`DROP FUNCTION IF EXISTS virtex_payment_term_is_whole()`);
    await dropTermRules(q);
  }
}
