import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Closing a company no longer takes its fiscal records with it (audit 2026-12-18, R-06).
 *
 * `FiscalRecordRetention1790080000000` refuses to delete an issued document for the years the law
 * keeps it, but let the deletion of its company through: the cascade removed every one of them.
 * The refusal of that deletion existed, was off unless a deployment set
 * `virtex.fiscal_retention_tenant`, and counted only invoices and till receipts, so a company that
 * had only received e-CF, or bought with NCF, went without a word even where it was on.
 *
 * Now:
 *
 *  - The refusal is on everywhere; there is no setting that turns it off.
 *  - It counts EVERY guarded table. The list is not written a second time: it is read from the
 *    retention triggers themselves (`virtex_held_fiscal_records`), so a table guarded tomorrow
 *    holds its company from that day. It counts as the company, so the row-level policies cannot
 *    hide the records from an operator whose role they apply to.
 *  - Two more records are guarded: a debit note given to a supplier under its NCF (evidence of the
 *    606), and what was filed with the authority and when (`fiscal_report_filings`).
 *  - Going ahead is still possible — the account may have to be closed, once the customer has its
 *    archive — but it takes the declared exception AND a stated reason
 *    (`virtex.fiscal_retention_reason`), and leaves a row in `fiscal_retention_closures` that
 *    outlives the company: who it was, what was held, until when, why, and which database user.
 *  - `TRUNCATE`, which fires no row trigger, is refused on the same tables.
 *  - The application's role can neither delete a company nor change how long the law keeps things.
 *    No route does either; now a defect in one could not.
 *
 * `docs/operacion/conservacion-fiscal.md` has the procedure.
 */
export class TenantFiscalRetentionByDefault1790133500000 implements MigrationInterface {
  name = 'TenantFiscalRetentionByDefault1790133500000';

  private readonly added: Array<{ table: string; date: string; required: string }> = [
    { table: 'vendor_debit_note', date: 'date', required: 'supplier_fiscal_number' },
    { table: 'fiscal_report_filings', date: 'created_at', required: '' },
  ];

  public async up(q: QueryRunner): Promise<void> {
    for (const { table, date, required } of this.added) {
      await q.query(`DROP TRIGGER IF EXISTS "trg_${table}_fiscal_retention" ON "${table}"`);
      await q.query(`
        CREATE TRIGGER "trg_${table}_fiscal_retention" BEFORE DELETE ON "${table}"
          FOR EACH ROW EXECUTE FUNCTION "virtex_guard_fiscal_record_delete"('${date}', '${required}')`);
    }

    // ── What a company still has to keep, table by table ────────────────────────────────────────
    await q.query(`
      CREATE OR REPLACE FUNCTION "virtex_held_fiscal_records"(p_organization uuid)
      RETURNS TABLE ("source" text, "records" bigint, "kept_until" date)
      LANGUAGE plpgsql AS $$
      DECLARE
        v_guard record;
        v_arguments text[];
        v_condition text;
        v_years integer := "virtex_fiscal_retention_years"(p_organization);
        v_acting_as text := current_setting('app.current_organization', true);
      BEGIN
        PERFORM set_config('app.current_organization', p_organization::text, true);
        FOR v_guard IN
          SELECT t."tgrelid"::regclass AS relation, t."tgargs" AS arguments
            FROM pg_trigger t
           WHERE t."tgfoid" = '"virtex_guard_fiscal_record_delete"'::regproc AND NOT t."tgisinternal"
           ORDER BY t."tgrelid"::regclass::text
        LOOP
          -- tgargs holds the arguments one after another, each ended by a zero byte.
          v_arguments := string_to_array(encode(v_guard.arguments, 'escape'), '\\000');
          v_condition := CASE WHEN COALESCE(v_arguments[2], '') = '' THEN 'true'
                              ELSE format('NULLIF(%I::text, '''') IS NOT NULL', v_arguments[2]) END;
          RETURN QUERY EXECUTE format(
            'SELECT %L::text, count(*), max(COALESCE(%I::timestamptz, now()) + make_interval(years => $2))::date
               FROM %s
              WHERE "organization_id" = $1 AND %s
                AND COALESCE(%I::timestamptz, now()) + make_interval(years => $2) > now()
             HAVING count(*) > 0',
            v_guard.relation::text, v_arguments[1], v_guard.relation, v_condition, v_arguments[1])
            USING p_organization, v_years;
        END LOOP;
        PERFORM set_config('app.current_organization', COALESCE(v_acting_as, ''), true);
      END;
      $$
    `);

    // ── The closures that went ahead ────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS "fiscal_retention_closures" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "closed_organization_id" uuid NOT NULL,
        "legal_name" text NOT NULL,
        "tax_id" text NULL,
        "country_code" varchar(2) NULL,
        "held_records" jsonb NOT NULL,
        "kept_until" date NOT NULL,
        "reason" text NOT NULL,
        "database_user" text NOT NULL DEFAULT session_user,
        "closed_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_fiscal_retention_closures" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_fiscal_retention_closures_reason" CHECK (btrim("reason") <> '')
      )
    `);
    await q.query(`
      COMMENT ON TABLE "fiscal_retention_closures" IS
        'Companies deleted while their fiscal records were still to be kept: what was held, why it went ahead, and who did it. Append-only.'
    `);
    await q.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_retention_closure"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'El registro de bajas con comprobantes en conservación no se modifica ni se borra.'
          USING ERRCODE = 'check_violation';
      END;
      $$
    `);
    await q.query(`DROP TRIGGER IF EXISTS "trg_fiscal_retention_closures_append_only" ON "fiscal_retention_closures"`);
    await q.query(`
      CREATE TRIGGER "trg_fiscal_retention_closures_append_only" BEFORE UPDATE OR DELETE ON "fiscal_retention_closures"
        FOR EACH ROW EXECUTE FUNCTION "virtex_guard_retention_closure"()`);

    // ── The company itself ──────────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_tenant_fiscal_retention"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE
        v_held jsonb;
        v_until date;
        v_reason text := NULLIF(btrim(COALESCE(current_setting('virtex.fiscal_retention_reason', true), '')), '');
      BEGIN
        SELECT jsonb_object_agg(h."source", h."records"), max(h."kept_until") INTO v_held, v_until
          FROM "virtex_held_fiscal_records"(OLD."id") h;
        IF v_held IS NULL THEN
          RETURN OLD;
        END IF;
        IF current_setting('virtex.fiscal_retention_override', true) IS DISTINCT FROM 'on' THEN
          RAISE EXCEPTION
            'La empresa tiene registros fiscales en período de conservación (hasta %): %. No se elimina sin entregar antes su archivo fiscal y declarar la excepción (docs/operacion/conservacion-fiscal.md).',
            to_char(v_until, 'YYYY-MM-DD'), v_held
            USING ERRCODE = 'check_violation';
        END IF;
        IF v_reason IS NULL THEN
          RAISE EXCEPTION
            'Eliminar una empresa con registros fiscales en período de conservación exige declarar el motivo (SET LOCAL virtex.fiscal_retention_reason).'
            USING ERRCODE = 'check_violation';
        END IF;
        INSERT INTO "fiscal_retention_closures"
          ("closed_organization_id", "legal_name", "tax_id", "country_code", "held_records", "kept_until", "reason")
        VALUES (OLD."id", OLD."legal_name", to_jsonb(OLD) ->> 'tax_id', OLD."country", v_held, v_until, v_reason);
        RETURN OLD;
      END;
      $$
    `);

    // ── TRUNCATE fires no row trigger ───────────────────────────────────────────────────────────
    await q.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_fiscal_truncate"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        IF current_setting('virtex.fiscal_retention_override', true) = 'on' THEN
          RETURN NULL;
        END IF;
        RAISE EXCEPTION 'La tabla % guarda registros fiscales en período de conservación: no se vacía.', TG_TABLE_NAME
          USING ERRCODE = 'check_violation';
      END;
      $$
    `);
    await q.query(`
      DO $do$
      DECLARE
        v_table text;
      BEGIN
        FOR v_table IN
          SELECT c."relname" FROM pg_trigger t JOIN pg_class c ON c."oid" = t."tgrelid"
           WHERE t."tgfoid" = '"virtex_guard_fiscal_record_delete"'::regproc AND NOT t."tgisinternal"
          UNION SELECT 'organizations' UNION SELECT 'fiscal_retention_closures'
        LOOP
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', 'trg_' || v_table || '_no_truncate', v_table);
          EXECUTE format('CREATE TRIGGER %I BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION "virtex_guard_fiscal_truncate"()',
                         'trg_' || v_table || '_no_truncate', v_table);
        END LOOP;
      END
      $do$
    `);

    await q.query(`
      DO $do$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          REVOKE DELETE ON "organizations" FROM "virtex_app";
          REVOKE INSERT, UPDATE, DELETE ON "fiscal_retention_policies" FROM "virtex_app";
          REVOKE ALL ON "fiscal_retention_closures" FROM "virtex_app";
        END IF;
      END
      $do$
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DO $do$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT DELETE ON "organizations" TO "virtex_app";
          GRANT INSERT, UPDATE, DELETE ON "fiscal_retention_policies" TO "virtex_app";
        END IF;
      END
      $do$
    `);
    await q.query(`
      DO $do$
      DECLARE
        v_trigger record;
      BEGIN
        FOR v_trigger IN
          SELECT t."tgname" AS name, t."tgrelid"::regclass AS relation FROM pg_trigger t
           WHERE t."tgfoid" = '"virtex_guard_fiscal_truncate"'::regproc AND NOT t."tgisinternal"
        LOOP
          EXECUTE format('DROP TRIGGER %I ON %s', v_trigger.name, v_trigger.relation);
        END LOOP;
      END
      $do$
    `);
    await q.query(`DROP FUNCTION IF EXISTS "virtex_guard_fiscal_truncate"()`);

    // The guard as `FiscalRecordRetention1790080000000` left it: on request, invoices and till receipts.
    await q.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_tenant_fiscal_retention"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE
        v_years integer;
      BEGIN
        IF current_setting('virtex.fiscal_retention_tenant', true) IS DISTINCT FROM 'on'
           OR current_setting('virtex.fiscal_retention_override', true) = 'on' THEN
          RETURN OLD;
        END IF;
        v_years := "virtex_fiscal_retention_years"(OLD."id");
        IF EXISTS (
          SELECT 1 FROM "invoices"
           WHERE "organization_id" = OLD."id" AND "fiscal_number" IS NOT NULL
             AND "issueDate" + make_interval(years => v_years) > now()
        ) OR EXISTS (
          SELECT 1 FROM "pos_sales"
           WHERE "organization_id" = OLD."id" AND "fiscal_number" IS NOT NULL
             AND "createdAt" + make_interval(years => v_years) > now()
        ) THEN
          RAISE EXCEPTION
            'La empresa tiene comprobantes fiscales en período de conservación (% años). Entregue su exportación y declare la excepción (virtex.fiscal_retention_override) para eliminarla.',
            v_years USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
      END;
      $$
    `);
    await q.query(`DROP FUNCTION IF EXISTS "virtex_held_fiscal_records"(uuid)`);
    // The record of a closure is evidence: the table goes with the rule only while it holds none.
    await q.query(`
      DO $do$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM "fiscal_retention_closures") THEN
          DROP TABLE "fiscal_retention_closures";
          DROP FUNCTION "virtex_guard_retention_closure"();
        END IF;
      END
      $do$
    `);
    for (const { table } of this.added) {
      await q.query(`DROP TRIGGER IF EXISTS "trg_${table}_fiscal_retention" ON "${table}"`);
    }
  }
}
