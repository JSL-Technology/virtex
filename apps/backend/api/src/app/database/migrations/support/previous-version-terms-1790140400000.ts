import { QueryRunner } from 'typeorm';

/**
 * The payment terms' rules and the layer PaymentTerms1790140400000 kept for the previous version:
 * the day columns and the sentences, kept equal to the terms by trigger. Shared with
 * PaymentTermsOnlyOnTheTerms1790202700000, which retires them and whose down puts them back. Not in
 * `migrations/`: TypeORM takes every function a file there exports for a migration.
 *
 * The literal names are written out (not read from the i18n catalogue): a migration records what
 * the change was and must not move when a translation is edited later.
 */

export const STANDARD_DAYS = [0, 15, 30, 60];
/** Words that, in a sentence with no number, mean «due on receipt». */
export const CASH_WORDS = `'(contado|cash|inmediat|immediate|receipt|recibo|vista)'`;

/**
 * `NET00`, `NET15`, `NET30`, `NET120`… : language-neutral, stable. Padded to two digits, never cut:
 * `lpad` truncates a longer string, so `lpad('120', 2, '0')` is `'12'` — 120 days would have been
 * named `NET12` and collided with a company's 12 days.
 */
export const code = (days: string) => `'NET' || lpad(${days}::text, greatest(2, length(${days}::text)), '0')`;
/** The name in one language, for a single-installment term of `days`. */
export const nameIn = (lang: 'es' | 'en' | 'pt', days: string) => {
  const cash = { es: 'Contado', en: 'Due on receipt', pt: 'À vista' }[lang];
  const net = { es: `'Neto ' || ${days} || ' días'`, en: `'Net ' || ${days}`, pt: `'Líquido ' || ${days} || ' dias'` }[lang];
  return `CASE WHEN ${days} = 0 THEN '${cash}' ELSE ${net} END`;
};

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
export async function createTermRules(q: QueryRunner): Promise<void> {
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

export async function dropTermRules(q: QueryRunner): Promise<void> {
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
 * `organization_settings.default_payment_term_days`, shows the `"paymentTerms"` column of `customers`, and writes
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
 * Retired, with the day columns and the sentences, by PaymentTermsOnlyOnTheTerms1790202700000, whose
 * down puts them back with this same function.
 *
 * A write made from these triggers (`pg_trigger_depth() > 1`) is already the terms', and is not read
 * back as the previous version's. What the old model cannot hold — a split — reaches it as its last
 * installment, the date by which everything is due. The triggers run as the caller, under its row
 * security: a write for a company the caller cannot reach fails, it is never made for it.
 */
export async function previousVersionKeepsTerms(q: QueryRunner): Promise<void> {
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

export async function dropPreviousVersionTerms(q: QueryRunner): Promise<void> {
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
