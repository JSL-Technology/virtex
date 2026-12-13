import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An issued invoice is a financial and fiscal snapshot: what was charged stays what was charged
 * (audit 2026-12-13 mission, A-02).
 *
 * The ledger has been immutable inside the database since `LedgerInvariants1789000000000`; the
 * invoice it was posted from was not. Its amounts, its taxes and its lines were protected only by
 * `InvoicesService` refusing to edit anything but a draft — a rule any other code path, a script
 * or a console could step around, after which the PDF, the e-CF already signed and transmitted,
 * the ledger entry and the 606/607 would disagree with the row they all claim to describe.
 *
 * ## What is frozen, and from when
 *
 * Once the transaction that took the document out of draft has committed, nothing may change:
 * - on `invoices`: every amount and total, the currency and rate, the tax determination and
 *   withholding decisions, the issue date, the type, the consideration, the branch, the internal
 *   number and the document it modifies; nor may the status go back to draft;
 * - on `invoice_line_item`: a line may be neither added nor removed, and none of what it charged
 *   (quantity, price, discounts, base, rate, tax, excise, treatment, codes) may change.
 *
 * Still writable, because they are the life of the document after issue and not its content:
 * status (except back to draft), balance, credited total and credited quantities, collections,
 * cost of sale and its entries, voiding and cancellation, notes, and the fiscal number, type and
 * buyer identification a reissue after a rejection replaces (the amounts never change there).
 *
 * ## Why a transaction id and not the status alone
 *
 * The issuing transaction itself writes the lines and totals as it confirms the document, and a
 * credit note is inserted already issued together with its lines. A guard keyed on the status
 * alone would refuse both. So the database records WHICH transaction sealed the document
 * (`pg_current_xact_id()`, the top-level id, the same inside a savepoint) and lets that one
 * finish; every later transaction finds it frozen. Rows issued before this migration carry no id
 * and are frozen from the start: no backfill, no window.
 *
 * ## The deliberate exception
 *
 * `SET LOCAL virtex.fiscal_retention_override = 'on'`, the switch `FiscalRecordRetention` already
 * defines for a correction ordered by the authority, a restore or a test's own cleanup: one switch
 * for every deliberate exception to the fiscal record, visible in the statement log.
 */
export class IssuedInvoiceSnapshotImmutable1790131200000 implements MigrationInterface {
  name = 'IssuedInvoiceSnapshotImmutable1790131200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "sealed_by_transaction" bigint NULL`);
    await queryRunner.query(`
      COMMENT ON COLUMN "invoices"."sealed_by_transaction" IS
        'Transaction that took the document out of draft (pg_current_xact_id). Written only by trg_invoices_snapshot_immutable; NULL on a draft and on documents issued before the guard existed.'
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "virtex_fiscal_override_active"() RETURNS boolean
      LANGUAGE sql STABLE AS $$
        SELECT COALESCE(current_setting('virtex.fiscal_retention_override', true), '') = 'on'
      $$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_issued_invoice"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE
        v_current bigint := pg_current_xact_id()::text::bigint;
      BEGIN
        IF TG_OP = 'INSERT' THEN
          -- Nobody but this trigger writes the seal.
          NEW."sealed_by_transaction" := CASE WHEN NEW."status" = 'Draft' THEN NULL ELSE v_current END;
          RETURN NEW;
        END IF;

        IF OLD."status" = 'Draft' THEN
          NEW."sealed_by_transaction" := CASE WHEN NEW."status" = 'Draft' THEN NULL ELSE v_current END;
          RETURN NEW;
        END IF;

        -- Issued: the seal never moves.
        NEW."sealed_by_transaction" := OLD."sealed_by_transaction";
        IF OLD."sealed_by_transaction" IS NOT DISTINCT FROM v_current OR "virtex_fiscal_override_active"() THEN
          RETURN NEW;
        END IF;

        IF NEW."status" = 'Draft' THEN
          RAISE EXCEPTION 'La factura emitida % no puede volver a borrador.',
            COALESCE(OLD."fiscal_number", OLD."invoiceNumber")
            USING ERRCODE = 'check_violation';
        END IF;

        IF NEW."organization_id"          IS DISTINCT FROM OLD."organization_id"
           OR NEW."branch_id"             IS DISTINCT FROM OLD."branch_id"
           OR NEW."invoiceNumber"         IS DISTINCT FROM OLD."invoiceNumber"
           OR NEW."type"                  IS DISTINCT FROM OLD."type"
           OR NEW."consideration"         IS DISTINCT FROM OLD."consideration"
           OR NEW."original_invoice_id"   IS DISTINCT FROM OLD."original_invoice_id"
           OR NEW."issueDate"             IS DISTINCT FROM OLD."issueDate"
           OR NEW."currency_code"         IS DISTINCT FROM OLD."currency_code"
           OR NEW."exchange_rate"         IS DISTINCT FROM OLD."exchange_rate"
           OR NEW."subtotal"              IS DISTINCT FROM OLD."subtotal"
           OR NEW."discount_total"        IS DISTINCT FROM OLD."discount_total"
           OR NEW."document_discount_rate" IS DISTINCT FROM OLD."document_discount_rate"
           OR NEW."taxed_total"           IS DISTINCT FROM OLD."taxed_total"
           OR NEW."exempt_total"          IS DISTINCT FROM OLD."exempt_total"
           OR NEW."goods_total"           IS DISTINCT FROM OLD."goods_total"
           OR NEW."services_total"        IS DISTINCT FROM OLD."services_total"
           OR NEW."tax"                   IS DISTINCT FROM OLD."tax"
           OR NEW."excise"                IS DISTINCT FROM OLD."excise"
           OR NEW."service_charge"        IS DISTINCT FROM OLD."service_charge"
           OR NEW."service_charge_rate"   IS DISTINCT FROM OLD."service_charge_rate"
           OR NEW."tax_withheld"          IS DISTINCT FROM OLD."tax_withheld"
           OR NEW."income_tax_withheld"   IS DISTINCT FROM OLD."income_tax_withheld"
           OR NEW."withholding_regime_codes" IS DISTINCT FROM OLD."withholding_regime_codes"
           OR NEW."withholding_override_reason" IS DISTINCT FROM OLD."withholding_override_reason"
           OR NEW."withholding_override_tax_rate" IS DISTINCT FROM OLD."withholding_override_tax_rate"
           OR NEW."withholding_override_income_tax_rate" IS DISTINCT FROM OLD."withholding_override_income_tax_rate"
           OR NEW."tax_determination"     IS DISTINCT FROM OLD."tax_determination"
           OR NEW."total"                 IS DISTINCT FROM OLD."total"
           OR NEW."net_receivable"        IS DISTINCT FROM OLD."net_receivable"
           OR NEW."total_in_base_currency" IS DISTINCT FROM OLD."total_in_base_currency" THEN
          RAISE EXCEPTION 'Los importes de la factura emitida % no se pueden modificar; corríjala con una nota de crédito o de débito.',
            COALESCE(OLD."fiscal_number", OLD."invoiceNumber")
            USING ERRCODE = 'check_violation',
                  HINT = 'Un documento emitido es la base de su e-CF, su asiento y sus reportes fiscales.';
        END IF;
        RETURN NEW;
      END;
      $$;
    `);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_invoices_snapshot_immutable" ON "invoices"`);
    await queryRunner.query(`
      CREATE TRIGGER "trg_invoices_snapshot_immutable"
      BEFORE INSERT OR UPDATE ON "invoices"
      FOR EACH ROW EXECUTE FUNCTION "virtex_guard_issued_invoice"()
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION "virtex_guard_issued_invoice_line"() RETURNS trigger
      LANGUAGE plpgsql AS $$
      DECLARE
        v_invoice_id uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD."invoiceId" ELSE NEW."invoiceId" END;
        v_parent record;
      BEGIN
        SELECT "status", "sealed_by_transaction", "fiscal_number", "invoiceNumber"
          INTO v_parent FROM "invoices" WHERE "id" = v_invoice_id;
        -- No parent: the invoice is being removed with its lines (a draft, or the tenant's cascade,
        -- which FiscalRecordRetention governs).
        IF NOT FOUND OR v_parent."status" = 'Draft'
           OR v_parent."sealed_by_transaction" IS NOT DISTINCT FROM pg_current_xact_id()::text::bigint
           OR "virtex_fiscal_override_active"() THEN
          RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
        END IF;

        IF TG_OP = 'UPDATE' AND NOT (
             NEW."invoiceId"                IS DISTINCT FROM OLD."invoiceId"
          OR NEW."description"              IS DISTINCT FROM OLD."description"
          OR NEW."quantity"                 IS DISTINCT FROM OLD."quantity"
          OR NEW."price"                    IS DISTINCT FROM OLD."price"
          OR NEW."list_price"               IS DISTINCT FROM OLD."list_price"
          OR NEW."price_list_id"            IS DISTINCT FROM OLD."price_list_id"
          OR NEW."productId"                IS DISTINCT FROM OLD."productId"
          OR NEW."unit_of_measure"          IS DISTINCT FROM OLD."unit_of_measure"
          OR NEW."sort_order"               IS DISTINCT FROM OLD."sort_order"
          OR NEW."discount_rate"            IS DISTINCT FROM OLD."discount_rate"
          OR NEW."discount_amount"          IS DISTINCT FROM OLD."discount_amount"
          OR NEW."line_subtotal"            IS DISTINCT FROM OLD."line_subtotal"
          OR NEW."document_discount_amount" IS DISTINCT FROM OLD."document_discount_amount"
          OR NEW."taxable_base"             IS DISTINCT FROM OLD."taxable_base"
          OR NEW."taxRate"                  IS DISTINCT FROM OLD."taxRate"
          OR NEW."taxAmount"                IS DISTINCT FROM OLD."taxAmount"
          OR NEW."tax_treatment"            IS DISTINCT FROM OLD."tax_treatment"
          OR NEW."is_service"               IS DISTINCT FROM OLD."is_service"
          OR NEW."excise_amount"            IS DISTINCT FROM OLD."excise_amount"
          OR NEW."excise_unit_amount"       IS DISTINCT FROM OLD."excise_unit_amount"
          OR NEW."excise_details"           IS DISTINCT FROM OLD."excise_details"
          OR NEW."fiscal_codes"             IS DISTINCT FROM OLD."fiscal_codes"
          OR NEW."source_line_id"           IS DISTINCT FROM OLD."source_line_id") THEN
          -- What changed is the line's life after issue (cost relieved, quantity credited).
          RETURN NEW;
        END IF;

        RAISE EXCEPTION 'Las líneas de la factura emitida % no se pueden % ni modificar; corríjala con una nota de crédito o de débito.',
          COALESCE(v_parent."fiscal_number", v_parent."invoiceNumber"),
          CASE TG_OP WHEN 'INSERT' THEN 'añadir' WHEN 'DELETE' THEN 'eliminar' ELSE 'cambiar' END
          USING ERRCODE = 'check_violation';
      END;
      $$;
    `);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_invoice_lines_snapshot_immutable" ON "invoice_line_item"`);
    await queryRunner.query(`
      CREATE TRIGGER "trg_invoice_lines_snapshot_immutable"
      BEFORE INSERT OR UPDATE OR DELETE ON "invoice_line_item"
      FOR EACH ROW EXECUTE FUNCTION "virtex_guard_issued_invoice_line"()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_invoice_lines_snapshot_immutable" ON "invoice_line_item"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "virtex_guard_issued_invoice_line"()`);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_invoices_snapshot_immutable" ON "invoices"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "virtex_guard_issued_invoice"()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS "virtex_fiscal_override_active"()`);
    await queryRunner.query(`ALTER TABLE "invoices" DROP COLUMN IF EXISTS "sealed_by_transaction"`);
  }
}
