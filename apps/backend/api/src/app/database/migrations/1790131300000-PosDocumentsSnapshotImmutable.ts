import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A till sale and a till return are immutable snapshots too, as an issued invoice is
 * (IssuedInvoiceSnapshotImmutable1790131200000, ADR-0030).
 *
 * A till sale carries its lines in its own row (`items`, JSON), and its e-CF is built from them
 * (`posSaleAsInvoice`). It has no draft: it is written complete, by the transaction that rings it
 * up, and afterwards only its life changes — voiding, its entries and cost, the fiscal number the
 * outbox assigns, a rejection, the offline synchronisation. What it charged (lines, amounts,
 * tenders, change) and where (company, branch, terminal, shift, time) never do. The same holds of a
 * return and what it refunded.
 *
 * The rule and its reasons are the invoice's: the transaction that wrote the row may finish it;
 * every later one finds it frozen; rows written before this migration are frozen from the start;
 * the declared exception is `virtex.fiscal_retention_override`.
 */
export class PosDocumentsSnapshotImmutable1790131300000 implements MigrationInterface {
  name = 'PosDocumentsSnapshotImmutable1790131300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of ['pos_sales', 'pos_sale_returns']) {
      await queryRunner.query(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "sealed_by_transaction" bigint NULL`);
      await queryRunner.query(`
        COMMENT ON COLUMN "${table}"."sealed_by_transaction" IS
          'Transaction that wrote the document (pg_current_xact_id). Written only by its snapshot trigger; NULL on documents written before the guard existed.'
      `);
    }

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_pos_sale"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE
        v_current bigint := pg_current_xact_id()::text::bigint;
      BEGIN
        IF TG_OP = 'INSERT' THEN
          NEW."sealed_by_transaction" := v_current;
          RETURN NEW;
        END IF;
        NEW."sealed_by_transaction" := OLD."sealed_by_transaction";
        IF OLD."sealed_by_transaction" IS NOT DISTINCT FROM v_current OR "virtex_fiscal_override_active"() THEN
          RETURN NEW;
        END IF;
        IF NEW."organization_id"   IS DISTINCT FROM OLD."organization_id"
           OR NEW."branch_id"      IS DISTINCT FROM OLD."branch_id"
           OR NEW."terminalId"     IS DISTINCT FROM OLD."terminalId"
           OR NEW."shiftId"        IS DISTINCT FROM OLD."shiftId"
           OR NEW."createdAt"      IS DISTINCT FROM OLD."createdAt"
           OR NEW."items"          IS DISTINCT FROM OLD."items"
           OR NEW."subtotal"       IS DISTINCT FROM OLD."subtotal"
           OR NEW."tax"            IS DISTINCT FROM OLD."tax"
           OR NEW."total"          IS DISTINCT FROM OLD."total"
           OR NEW."paymentMethod"  IS DISTINCT FROM OLD."paymentMethod"
           OR NEW."payments"       IS DISTINCT FROM OLD."payments"
           OR NEW."amount_tendered" IS DISTINCT FROM OLD."amount_tendered"
           OR NEW."change_due"     IS DISTINCT FROM OLD."change_due" THEN
          RAISE EXCEPTION 'La venta de caja % no se puede modificar: lo cobrado queda como se cobró; corríjala con una devolución.',
            COALESCE(OLD."fiscal_number", OLD."id"::text)
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    `);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_pos_sales_snapshot_immutable" ON "pos_sales"`);
    await queryRunner.query(`
      CREATE TRIGGER "trg_pos_sales_snapshot_immutable"
      BEFORE INSERT OR UPDATE ON "pos_sales"
      FOR EACH ROW EXECUTE FUNCTION "virtex_guard_pos_sale"()
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_pos_sale_return"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE
        v_current bigint := pg_current_xact_id()::text::bigint;
      BEGIN
        IF TG_OP = 'INSERT' THEN
          NEW."sealed_by_transaction" := v_current;
          RETURN NEW;
        END IF;
        NEW."sealed_by_transaction" := OLD."sealed_by_transaction";
        IF OLD."sealed_by_transaction" IS NOT DISTINCT FROM v_current OR "virtex_fiscal_override_active"() THEN
          RETURN NEW;
        END IF;
        IF NEW."organization_id"  IS DISTINCT FROM OLD."organization_id"
           OR NEW."pos_sale_id"   IS DISTINCT FROM OLD."pos_sale_id"
           OR NEW."branch_id"     IS DISTINCT FROM OLD."branch_id"
           OR NEW."terminal_id"   IS DISTINCT FROM OLD."terminal_id"
           OR NEW."shift_id"      IS DISTINCT FROM OLD."shift_id"
           OR NEW."created_at"    IS DISTINCT FROM OLD."created_at"
           OR NEW."items"         IS DISTINCT FROM OLD."items"
           OR NEW."subtotal"      IS DISTINCT FROM OLD."subtotal"
           OR NEW."tax"           IS DISTINCT FROM OLD."tax"
           OR NEW."total"         IS DISTINCT FROM OLD."total"
           OR NEW."refund_method" IS DISTINCT FROM OLD."refund_method"
           OR NEW."full_return"   IS DISTINCT FROM OLD."full_return"
           OR NEW."late"          IS DISTINCT FROM OLD."late" THEN
          RAISE EXCEPTION 'La devolución de caja % no se puede modificar: lo devuelto queda como se devolvió.',
            COALESCE(OLD."fiscal_number", OLD."id"::text)
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $$;
    `);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_pos_sale_returns_snapshot_immutable" ON "pos_sale_returns"`);
    await queryRunner.query(`
      CREATE TRIGGER "trg_pos_sale_returns_snapshot_immutable"
      BEFORE INSERT OR UPDATE ON "pos_sale_returns"
      FOR EACH ROW EXECUTE FUNCTION "virtex_guard_pos_sale_return"()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_pos_sale_returns_snapshot_immutable" ON "pos_sale_returns"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "virtex_guard_pos_sale_return"()`);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_pos_sales_snapshot_immutable" ON "pos_sales"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "virtex_guard_pos_sale"()`);
    for (const table of ['pos_sale_returns', 'pos_sales']) {
      await queryRunner.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "sealed_by_transaction"`);
    }
  }
}
