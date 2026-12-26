import { MigrationInterface, QueryRunner } from 'typeorm';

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
 *    (`previousVersionKeepsTerms`). The next version drops them.
 *  - `suppliers.currency_code` references `currency(code)`, like every document's currency already
 *    did.
 *
 * The literal names are written out (not read from the i18n catalogue): a migration records what
 * the change was and must not move when a translation is edited later.
 */
const STANDARD_DAYS = [0, 15, 30, 60];
/** Words that, in a sentence with no number, mean «due on receipt». */
const CASH_WORDS = `'(contado|cash|inmediat|immediate|receipt|recibo|vista)'`;

/**
 * `NET00`, `NET15`, `NET30`, `NET120`… : language-neutral, stable. Padded to two digits, never cut:
 * `lpad` truncates a longer string, so `lpad('120', 2, '0')` is `'12'` — 120 days would have been
 * named `NET12` and collided with a company's 12 days.
 */
const code = (days: string) => `'NET' || lpad(${days}::text, greatest(2, length(${days}::text)), '0')`;
/** The name in one language, for a single-installment term of `days`. */
const nameIn = (lang: 'es' | 'en' | 'pt', days: string) => {
  const cash = { es: 'Contado', en: 'Due on receipt', pt: 'À vista' }[lang];
  const net = { es: `'Neto ' || ${days} || ' días'`, en: `'Net ' || ${days}`, pt: `'Líquido ' || ${days} || ' dias'` }[lang];
  return `CASE WHEN ${days} = 0 THEN '${cash}' ELSE ${net} END`;
};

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

/**
 * The rules the normalisation reads a party's terms by, as functions: the migration applies them to
 * the rows it finds, and `previousVersionKeepsTerms` to every row the previous version writes after
 * it — one set of rules, not two copies that drift.
 *
 *  - `virtex_payment_term_days_of_text`: the days a sentence states — its only number, when it has
 *    exactly one of at most four digits and that is at most 3 650 days; 0 when it names no number
 *    and says «cash»; nothing otherwise. (The sentence used to be cast whole to `integer`: «Ref.
 *    12345678901» stopped the migration with «integer out of range».)
 *  - `virtex_payment_term_text_reason`: why a sentence is reported, or nothing when its days explain
 *    it («Neto 30» beside 30, «Contado» beside 0 or none).
 *  - `virtex_payment_term_last_days`: the days of a term's last installment — the date by which
 *    everything is due, which is all the old model could hold of a split term.
 *  - `virtex_payment_term_name` / `_translations`: a single-installment term's name in the books'
 *    language and the other two, the same words as the catalogue's standard terms.
 */
async function createTermRules(q: QueryRunner): Promise<void> {
  await q.query(`
    CREATE FUNCTION virtex_payment_term_days_of_text(sentence text) RETURNS integer
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
      SELECT CASE
        WHEN sentence ~ '^\\D*\\d{1,4}\\D*$' AND (regexp_match(sentence, '(\\d+)'))[1]::integer <= 3650
          THEN (regexp_match(sentence, '(\\d+)'))[1]::integer
        WHEN sentence !~ '\\d' AND lower(sentence) ~ ${CASH_WORDS} THEN 0
      END
    $$`);
  await q.query(`
    CREATE FUNCTION virtex_payment_term_text_reason(sentence text, days integer, term uuid) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
      SELECT CASE
        WHEN nullif(btrim(sentence), '') IS NULL THEN NULL
        -- The sentence's only number is the days it already had: «Neto 30» beside 30.
        WHEN sentence ~ '\\d' AND days IS NOT NULL AND virtex_payment_term_days_of_text(sentence) = days THEN NULL
        -- A cash sentence beside zero days, or beside none.
        WHEN sentence !~ '\\d' AND coalesce(days, 0) = 0 AND virtex_payment_term_days_of_text(sentence) = 0 THEN NULL
        WHEN days IS NULL AND term IS NOT NULL THEN 'DAYS_FROM_TEXT'
        WHEN sentence ~ '\\d' THEN 'TEXT_CONTRADICTS_DAYS'
        ELSE 'TEXT_NOT_UNDERSTOOD'
      END
    $$`);
  await q.query(`
    CREATE FUNCTION virtex_payment_term_last_days(term uuid) RETURNS integer
    LANGUAGE sql STABLE PARALLEL SAFE AS $$
      SELECT max(i."due_days") FROM "payment_term_installments" i WHERE i."payment_term_id" = term
    $$`);
  await q.query(`
    CREATE FUNCTION virtex_payment_term_name(lang text, days integer) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
      SELECT CASE coalesce(lang, 'es')
        WHEN 'en' THEN ${nameIn('en', 'days')} WHEN 'pt' THEN ${nameIn('pt', 'days')} ELSE ${nameIn('es', 'days')} END
    $$`);
  await q.query(`
    CREATE FUNCTION virtex_payment_term_translations(lang text, days integer) RETURNS jsonb
    LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
      SELECT jsonb_strip_nulls(jsonb_build_object(
        'es', CASE WHEN coalesce(lang, 'es') <> 'es' THEN ${nameIn('es', 'days')} END,
        'en', CASE WHEN lang IS DISTINCT FROM 'en' THEN ${nameIn('en', 'days')} END,
        'pt', CASE WHEN lang IS DISTINCT FROM 'pt' THEN ${nameIn('pt', 'days')} END))
    $$`);
}

async function dropTermRules(q: QueryRunner): Promise<void> {
  await q.query(`DROP FUNCTION IF EXISTS virtex_payment_term_translations(text, integer)`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_payment_term_name(text, integer)`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_payment_term_last_days(uuid)`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_payment_term_text_reason(text, integer, uuid)`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_payment_term_days_of_text(text)`);
}

/**
 * The days and the sentences stay, equal to the terms, for the version before this one.
 *
 * Going back to the previous image is how a bad release is undone (docs/operacion/releases-y-
 * reversion.md), and a rolling deploy runs both images at once. The previous version computes a due
 * date from `customers.payment_term_days`, `suppliers.payment_term_days` and
 * `organization_settings.default_payment_term_days`, shows `customers."paymentTerms"`, and writes
 * all four; this one reads and writes `payment_term_id` and `payment_terms.is_default`. Whichever
 * writes, both must give the same date:
 *
 *  - A party: when this version picks its term, the days become those of the term's last
 *    installment and the sentence its name. When the previous version writes days, or a sentence
 *    with none, the party takes the term for those days (`virtex_payment_term_for_days`: the
 *    company's active single-installment term of those days, the default first, as the public API
 *    maps days; a new `NETxx` when there is none). A sentence its days do not explain is reported, as
 *    the migration reported them — one open report per party.
 *  - A term: when its installments change, so do the days of every party on it; when it is renamed,
 *    so does the sentence of every party that carried its name; when the company's default changes,
 *    or its installments, so does `default_payment_term_days`. Deferred to commit, like the check that
 *    a term totals 100 %: a term and its installments are written in any order in one transaction.
 *  - The company's default days, written by the previous version, make the term for those days the
 *    default.
 *  - A company the previous version creates gets the standard terms when its transaction commits,
 *    named as this version names them, and its default from its days. One this version creates
 *    already has a default term by then (the provisioning step, on the same transaction), and
 *    nothing changes.
 *
 * A write made from these triggers (`pg_trigger_depth() > 1`) is already the terms', and is not read
 * back as the previous version's. What the old model cannot hold — a split — reaches it as its last
 * installment, the date by which everything is due. The triggers run as the caller, under its row
 * security: a write for a company the caller cannot reach fails, it is never made for it.
 */
async function previousVersionKeepsTerms(q: QueryRunner): Promise<void> {
  // Both sides start equal: a party the normalisation gave a term from its sentence has its days.
  for (const table of ['customers', 'suppliers']) {
    await q.query(`
      UPDATE "${table}" SET "payment_term_days" = virtex_payment_term_last_days("payment_term_id")
       WHERE "payment_term_id" IS NOT NULL AND "payment_term_days" IS DISTINCT FROM virtex_payment_term_last_days("payment_term_id")`);
  }

  await q.query(`
    CREATE FUNCTION virtex_payment_term_for_days(company uuid, wanted integer) RETURNS uuid
    LANGUAGE plpgsql VOLATILE AS $$
    DECLARE
      term uuid; lang text; attempt integer := 1;
    BEGIN
      IF wanted IS NULL THEN RETURN NULL; END IF;
      IF wanted < 0 OR wanted > 3650 THEN
        RAISE EXCEPTION 'a payment term of % days is outside 0 to 3650', wanted USING ERRCODE = '23514';
      END IF;
      LOOP
        SELECT p."id" INTO term FROM "payment_terms" p
         WHERE p."organization_id" = company AND p."is_active"
           AND (SELECT count(*) FROM "payment_term_installments" i WHERE i."payment_term_id" = p."id") = 1
           AND EXISTS (SELECT 1 FROM "payment_term_installments" i WHERE i."payment_term_id" = p."id" AND i."due_days" = wanted)
         ORDER BY p."is_default" DESC, p."code" LIMIT 1;
        IF FOUND THEN RETURN term; END IF;
        SELECT o."books_language" INTO lang FROM "organizations" o WHERE o."id" = company;
        -- A writer beside this one may be making the same term: the unique code makes one of them
        -- wait for the other, and the one that waited finds the term on its next pass.
        INSERT INTO "payment_terms" ("organization_id", "code", "name", "name_translations")
        VALUES (company, ${code('wanted')} || CASE WHEN attempt > 1 THEN '-' || attempt ELSE '' END,
                virtex_payment_term_name(lang, wanted), virtex_payment_term_translations(lang, wanted))
        ON CONFLICT ("organization_id", "code") DO NOTHING
        RETURNING "id" INTO term;
        IF term IS NOT NULL THEN
          INSERT INTO "payment_term_installments" ("organization_id", "payment_term_id", "sequence", "percentage", "due_days")
          VALUES (company, term, 1, 100, wanted);
          RETURN term;
        END IF;
        -- The code is taken by a term that is not this one (edited, split or inactive): the next.
        attempt := attempt + 1;
      END LOOP;
    END $$`);

  const party = (table: 'customers' | 'suppliers') => {
    const sentence = table === 'customers';
    const kind = sentence ? 'CUSTOMER' : 'SUPPLIER';
    return `
    CREATE FUNCTION virtex_${table}_keep_payment_days() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      written integer; reason text;
    BEGIN
      IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
      IF (TG_OP = 'INSERT' AND NEW."payment_term_id" IS NOT NULL)
         OR (TG_OP = 'UPDATE' AND NEW."payment_term_id" IS DISTINCT FROM OLD."payment_term_id") THEN
        -- This version chose the term: the days${sentence ? ' and the sentence' : ''} follow it.
        NEW."payment_term_days" := virtex_payment_term_last_days(NEW."payment_term_id");${
          sentence
            ? `
        IF TG_OP = 'INSERT' OR NEW."paymentTerms" IS NOT DISTINCT FROM OLD."paymentTerms" THEN
          NEW."paymentTerms" := (SELECT p."name" FROM "payment_terms" p WHERE p."id" = NEW."payment_term_id");
        END IF;`
            : ''
        }
        RETURN NEW;
      END IF;
      IF TG_OP = 'UPDATE' AND NEW."payment_term_days" IS NOT DISTINCT FROM OLD."payment_term_days"${
        sentence ? ` AND NEW."paymentTerms" IS NOT DISTINCT FROM OLD."paymentTerms"` : ''
      } THEN
        RETURN NEW;
      END IF;
      -- The previous version wrote the days${sentence ? ' or the sentence' : ''}: the term for them.
      written := NEW."payment_term_days";${sentence ? `
      IF written IS NULL THEN written := virtex_payment_term_days_of_text(NEW."paymentTerms"); END IF;` : ''}
      IF written IS NULL THEN
        NEW."payment_term_id" := NULL;
      ELSIF NEW."payment_term_id" IS NULL OR virtex_payment_term_last_days(NEW."payment_term_id") IS DISTINCT FROM written THEN
        NEW."payment_term_id" := virtex_payment_term_for_days(NEW."organization_id", written);
      END IF;${sentence ? `
      reason := virtex_payment_term_text_reason(NEW."paymentTerms", NEW."payment_term_days", NEW."payment_term_id");
      IF reason IS NOT NULL THEN
        INSERT INTO "payment_term_migration_exceptions"
          ("organization_id", "party_type", "party_id", "party_name", "original_text", "original_days", "assigned_term_id", "reason")
        VALUES (NEW."organization_id", '${kind}', NEW."id", NEW."companyName", left(NEW."paymentTerms", 255),
                NEW."payment_term_days", NEW."payment_term_id", reason)
        ON CONFLICT ("party_type", "party_id") WHERE "resolved_at" IS NULL DO UPDATE
          SET "party_name" = EXCLUDED."party_name", "original_text" = EXCLUDED."original_text",
              "original_days" = EXCLUDED."original_days", "assigned_term_id" = EXCLUDED."assigned_term_id",
              "reason" = EXCLUDED."reason";
      END IF;` : ''}
      NEW."payment_term_days" := coalesce(virtex_payment_term_last_days(NEW."payment_term_id"), NEW."payment_term_days");
      RETURN NEW;
    END $$`;
  };
  for (const table of ['customers', 'suppliers'] as const) {
    await q.query(party(table));
    await q.query(`
      CREATE TRIGGER "tg_${table}_keep_payment_days"
        BEFORE INSERT OR UPDATE OF "payment_term_id", "payment_term_days"${table === 'customers' ? ', "paymentTerms"' : ''} ON "${table}"
        FOR EACH ROW EXECUTE FUNCTION virtex_${table}_keep_payment_days()`);
  }

  await q.query(`
    CREATE FUNCTION virtex_payment_term_reaches_previous_version() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      term uuid; company uuid; days integer; default_days integer;
    BEGIN
      -- Each branch names only what its row has: on DELETE there is no NEW, on INSERT no OLD.
      IF TG_OP = 'DELETE' THEN
        company := OLD."organization_id";
        IF TG_TABLE_NAME = 'payment_terms' THEN term := OLD."id"; ELSE term := OLD."payment_term_id"; END IF;
      ELSE
        company := NEW."organization_id";
        IF TG_TABLE_NAME = 'payment_terms' THEN term := NEW."id"; ELSE term := NEW."payment_term_id"; END IF;
      END IF;
      IF EXISTS (SELECT 1 FROM "payment_terms" WHERE "id" = term) THEN
        days := virtex_payment_term_last_days(term);
        UPDATE "customers" SET "payment_term_days" = days
         WHERE "organization_id" = company AND "payment_term_id" = term AND "payment_term_days" IS DISTINCT FROM days;
        UPDATE "suppliers" SET "payment_term_days" = days
         WHERE "organization_id" = company AND "payment_term_id" = term AND "payment_term_days" IS DISTINCT FROM days;
        -- Nested, not joined by AND: an expression names every field it holds, and an installment
        -- row has no name.
        IF TG_TABLE_NAME = 'payment_terms' AND TG_OP = 'UPDATE' THEN
          IF OLD."name" IS DISTINCT FROM NEW."name" THEN
            UPDATE "customers" SET "paymentTerms" = NEW."name"
             WHERE "organization_id" = company AND "payment_term_id" = term AND "paymentTerms" IS NOT DISTINCT FROM OLD."name";
          END IF;
        END IF;
      END IF;
      -- Due on receipt when the company has no default, as this version computes it.
      SELECT virtex_payment_term_last_days(p."id") INTO default_days
        FROM "payment_terms" p WHERE p."organization_id" = company AND p."is_default";
      UPDATE "organization_settings" SET "default_payment_term_days" = coalesce(default_days, 0)
       WHERE "organization_id" = company AND "default_payment_term_days" IS DISTINCT FROM coalesce(default_days, 0);
      RETURN NULL;
    END $$`);
  await q.query(`
    CREATE CONSTRAINT TRIGGER "tg_payment_term_reaches_previous_version" AFTER INSERT OR UPDATE OR DELETE ON "payment_terms"
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION virtex_payment_term_reaches_previous_version()`);
  await q.query(`
    CREATE CONSTRAINT TRIGGER "tg_payment_term_installments_reach_previous_version" AFTER INSERT OR UPDATE OR DELETE ON "payment_term_installments"
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION virtex_payment_term_reaches_previous_version()`);

  await q.query(`
    CREATE FUNCTION virtex_organization_default_days_to_terms() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      current uuid; term uuid;
    BEGIN
      IF pg_trigger_depth() > 1 THEN RETURN NULL; END IF;
      SELECT p."id" INTO current FROM "payment_terms" p WHERE p."organization_id" = NEW."organization_id" AND p."is_default";
      IF current IS NOT NULL AND virtex_payment_term_last_days(current) IS NOT DISTINCT FROM NEW."default_payment_term_days" THEN
        RETURN NULL;
      END IF;
      term := virtex_payment_term_for_days(NEW."organization_id", NEW."default_payment_term_days");
      -- One default per company: the old one gives way first.
      UPDATE "payment_terms" SET "is_default" = false, "version" = "version" + 1, "updated_at" = now()
       WHERE "organization_id" = NEW."organization_id" AND "is_default" AND "id" <> term;
      UPDATE "payment_terms" SET "is_default" = true, "version" = "version" + 1, "updated_at" = now()
       WHERE "id" = term AND NOT "is_default";
      RETURN NULL;
    END $$`);
  await q.query(`
    CREATE TRIGGER "tg_organization_default_days_to_terms" AFTER UPDATE OF "default_payment_term_days" ON "organization_settings"
      FOR EACH ROW WHEN (OLD."default_payment_term_days" IS DISTINCT FROM NEW."default_payment_term_days")
      EXECUTE FUNCTION virtex_organization_default_days_to_terms()`);

  await q.query(`
    CREATE FUNCTION virtex_organization_has_terms() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      days integer; term uuid;
    BEGIN
      -- A default term is what the provisioning step leaves (seedStandardTerms gives one to every
      -- company): a company that has one was provisioned, here or by hand. Having terms is not the
      -- same thing: the previous version's signup has put «Consumidor final» on the cash term by now.
      IF EXISTS (SELECT 1 FROM "payment_terms" WHERE "organization_id" = NEW."organization_id" AND "is_default") THEN
        RETURN NULL;
      END IF;
      -- Gone with its company before the commit: nothing to give.
      SELECT "default_payment_term_days" INTO days FROM "organization_settings" WHERE "organization_id" = NEW."organization_id";
      IF NOT FOUND THEN RETURN NULL; END IF;
      -- Each standard term the company has already is the one for_days finds, and is left as it is.
      PERFORM virtex_payment_term_for_days(NEW."organization_id", d) FROM unnest(ARRAY[${STANDARD_DAYS.join(', ')}]) d;
      term := virtex_payment_term_for_days(NEW."organization_id", days);
      UPDATE "payment_terms" SET "is_default" = true WHERE "id" = term;
      RETURN NULL;
    END $$`);
  await q.query(`
    CREATE CONSTRAINT TRIGGER "tg_organization_has_terms" AFTER INSERT ON "organization_settings"
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION virtex_organization_has_terms()`);

  for (const [table, column] of [
    ['customers', 'payment_term_days'],
    ['customers', 'paymentTerms'],
    ['suppliers', 'payment_term_days'],
    ['organization_settings', 'default_payment_term_days'],
  ]) {
    await q.query(`
      COMMENT ON COLUMN "${table}"."${column}" IS
        'Kept for the previous version, equal to the payment terms by trigger (PaymentTerms1790140400000). Read payment_term_id / payment_terms.is_default.'`);
  }
}

async function dropPreviousVersionTerms(q: QueryRunner): Promise<void> {
  for (const [table, column] of [
    ['customers', 'payment_term_days'],
    ['customers', 'paymentTerms'],
    ['suppliers', 'payment_term_days'],
    ['organization_settings', 'default_payment_term_days'],
  ]) {
    await q.query(`COMMENT ON COLUMN "${table}"."${column}" IS NULL`);
  }
  await q.query(`DROP TRIGGER IF EXISTS "tg_organization_has_terms" ON "organization_settings"`);
  await q.query(`DROP TRIGGER IF EXISTS "tg_organization_default_days_to_terms" ON "organization_settings"`);
  await q.query(`DROP TRIGGER IF EXISTS "tg_payment_term_installments_reach_previous_version" ON "payment_term_installments"`);
  await q.query(`DROP TRIGGER IF EXISTS "tg_payment_term_reaches_previous_version" ON "payment_terms"`);
  await q.query(`DROP TRIGGER IF EXISTS "tg_suppliers_keep_payment_days" ON "suppliers"`);
  await q.query(`DROP TRIGGER IF EXISTS "tg_customers_keep_payment_days" ON "customers"`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_organization_has_terms()`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_organization_default_days_to_terms()`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_payment_term_reaches_previous_version()`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_suppliers_keep_payment_days()`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_customers_keep_payment_days()`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_payment_term_for_days(uuid, integer)`);
}
