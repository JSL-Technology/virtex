import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fiscal records cannot be deleted while the law requires them kept (audit 2026-12-12, H-07).
 *
 * The Dominican Código Tributario, art. 50, lit. h, obliges the taxpayer to keep its comprobantes,
 * books and records for ten years, and Norma General 01-2020, art. 16, applies it to the e-CF and
 * their electronic evidence. The product is where those records live, so a `DELETE` of an issued
 * invoice, a till receipt, what was sent to or received from the authority, or a supplier's bill
 * with its NCF, is refused inside the database for that period — whatever path issues it.
 *
 * ## What is guarded, and from when
 *
 * Each row is held from its own date (issue date, document date or creation) for the years of the
 * company's market (`fiscal_retention_policies`, ten where the market is not listed — the longest
 * period among the markets served, so an unlisted one errs on keeping). Only rows that ARE fiscal
 * records are held: a draft invoice with no fiscal number is the company's to discard.
 *
 * ## What is not refused
 *
 * - Deleting the TENANT. PostgreSQL removes the organization first and its cascade then reaches
 *   these rows with it already gone; the guard lets that through, as the ledger guards do
 *   (`LedgerInvariants1789000000000`). Closing an account is an operator's decision taken after the
 *   customer has received its export; `docs/operacion/conservacion-fiscal.md` describes it. A
 *   deployment that wants the database itself to refuse it sets
 *   `ALTER DATABASE … SET virtex.fiscal_retention_tenant = 'on'`.
 * - A transaction that declares itself the deliberate exception with
 *   `SET LOCAL virtex.fiscal_retention_override = 'on'`: a correction ordered by the authority, a
 *   restore, a test's own cleanup. It leaves no doubt in the statement log about who meant it.
 */
export class FiscalRecordRetention1790080000000 implements MigrationInterface {
  name = 'FiscalRecordRetention1790080000000';

  private readonly guarded: Array<{ table: string; date: string; required: string | null }> = [
    { table: 'invoices', date: 'issueDate', required: 'fiscal_number' },
    { table: 'pos_sales', date: 'createdAt', required: 'fiscal_number' },
    { table: 'pos_sale_returns', date: 'created_at', required: 'fiscal_number' },
    { table: 'fiscal_submissions', date: 'created_at', required: null },
    { table: 'received_fiscal_documents', date: 'received_at', required: null },
    { table: 'fiscal_document_events', date: 'created_at', required: null },
    { table: 'fiscal_contingencies', date: 'created_at', required: null },
    { table: 'vendor_bills', date: 'date', required: 'supplier_fiscal_number' },
  ];

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "fiscal_retention_policies" (
        "country_code" varchar(2) NOT NULL,
        "years" smallint NOT NULL,
        "legal_basis" text NOT NULL,
        CONSTRAINT "PK_fiscal_retention_policies" PRIMARY KEY ("country_code"),
        CONSTRAINT "CHK_fiscal_retention_policies_years" CHECK ("years" BETWEEN 1 AND 30)
      )
    `);
    await queryRunner.query(`
      INSERT INTO "fiscal_retention_policies" ("country_code", "years", "legal_basis") VALUES
        ('DO', 10, 'Código Tributario (Ley 11-92), art. 50, lit. h; Norma General 01-2020, art. 16')
      ON CONFLICT ("country_code") DO NOTHING
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "virtex_fiscal_retention_years"(p_organization uuid) RETURNS integer
      LANGUAGE sql STABLE AS $$
        SELECT COALESCE(
          (SELECT p."years" FROM "fiscal_retention_policies" p
             JOIN "organizations" o ON upper(o."country") = p."country_code"
            WHERE o."id" = p_organization),
          10)
      $$
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_fiscal_record_delete"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE
        v_row jsonb := to_jsonb(OLD);
        v_date_column text := TG_ARGV[0];
        v_required text := NULLIF(TG_ARGV[1], '');
        v_date timestamptz;
        v_years integer;
      BEGIN
        IF current_setting('virtex.fiscal_retention_override', true) = 'on' THEN
          RETURN OLD;
        END IF;
        IF v_required IS NOT NULL AND NULLIF(v_row ->> v_required, '') IS NULL THEN
          RETURN OLD;
        END IF;
        -- The tenant's own deletion: its cascade reaches here with the organization gone.
        IF NOT EXISTS (SELECT 1 FROM "organizations" WHERE "id" = OLD."organization_id") THEN
          RETURN OLD;
        END IF;
        v_date := COALESCE((v_row ->> v_date_column)::timestamptz, now());
        v_years := "virtex_fiscal_retention_years"(OLD."organization_id");
        IF v_date + make_interval(years => v_years) > now() THEN
          RAISE EXCEPTION
            'Registro fiscal en período de conservación (% años, hasta %): no puede eliminarse. Anúlelo o emita la nota correspondiente.',
            v_years, to_char(v_date + make_interval(years => v_years), 'YYYY-MM-DD')
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
      END;
      $$
    `);

    for (const { table, date, required } of this.guarded) {
      await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_${table}_fiscal_retention" ON "${table}"`);
      await queryRunner.query(
        `CREATE TRIGGER "trg_${table}_fiscal_retention" BEFORE DELETE ON "${table}"
           FOR EACH ROW EXECUTE FUNCTION "virtex_guard_fiscal_record_delete"('${date}', '${required ?? ''}')`,
      );
    }

    // Optional, per deployment: the tenant itself, while any of its fiscal records is held.
    await queryRunner.query(`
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
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_organizations_fiscal_retention" ON "organizations"`);
    await queryRunner.query(
      `CREATE TRIGGER "trg_organizations_fiscal_retention" BEFORE DELETE ON "organizations"
         FOR EACH ROW EXECUTE FUNCTION "virtex_guard_tenant_fiscal_retention"()`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_organizations_fiscal_retention" ON "organizations"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "virtex_guard_tenant_fiscal_retention"()`);
    for (const { table } of this.guarded) {
      await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_${table}_fiscal_retention" ON "${table}"`);
    }
    await queryRunner.query(`DROP FUNCTION IF EXISTS "virtex_guard_fiscal_record_delete"()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "virtex_fiscal_retention_years"(uuid)`);
    await queryRunner.query(`DROP TABLE IF EXISTS "fiscal_retention_policies"`);
  }
}
