import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The receipt tolerance trigger reads the setting where it now lives.
 *
 * `DomainOwnedSettings` moved `po_receipt_over_tolerance_bps` from `organization_settings` to
 * `procurement_settings`. When that migration still dropped the old column, PostgreSQL — which does
 * not track what a PL/pgSQL body reads — let the DROP succeed, and
 * `virtex_po_line_received_within_tolerance` kept selecting the dropped column: every receipt above
 * the ordered quantity, the case the tolerance exists for, failed with «column does not exist»
 * (found by `verify:purchasing`; `verify:function-bodies` now catches the kind). The column stays
 * for the previous version, equal to the new one by trigger; the body reads the setting where its
 * owner keeps it.
 *
 * ## Deployment and recovery
 *
 * Forward-only change of a function body (`CREATE OR REPLACE`): no lock beyond the function's, no
 * data touched, safe to run online. `down` puts back the previous body, which is only correct
 * together with `DomainOwnedSettings.down` (that restores the column): run in reverse order, as
 * TypeORM does. A company with no `procurement_settings` row has the schema default, 0 bps — the
 * same answer the old body gave for a missing setting.
 */
export class ReceiptToleranceFromProcurementSettings1790140700000 implements MigrationInterface {
  name = 'ReceiptToleranceFromProcurementSettings1790140700000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(body('procurement_settings'));
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(body('organization_settings'));
  }
}

function body(table: 'procurement_settings' | 'organization_settings'): string {
  return `
    CREATE OR REPLACE FUNCTION "virtex_po_line_received_within_tolerance"() RETURNS trigger
    LANGUAGE plpgsql AS $$
      DECLARE
        bps integer;
      BEGIN
        IF NEW."received_quantity" <= NEW."quantity" THEN
          RETURN NEW;
        END IF;
        SELECT COALESCE(s."po_receipt_over_tolerance_bps", 0) INTO bps
          FROM "${table}" s WHERE s."organization_id" = NEW."organization_id";
        IF NEW."received_quantity" > NEW."quantity" * (1 + COALESCE(bps, 0) / 10000.0) + 0.000001 THEN
          RAISE EXCEPTION 'purchase order line % would receive % of % ordered, beyond the % bps tolerance',
            NEW."id", NEW."received_quantity", NEW."quantity", COALESCE(bps, 0)
            USING ERRCODE = 'check_violation', CONSTRAINT = 'CHK_purchase_order_lines_received_within_ordered';
        END IF;
        RETURN NEW;
      END
    $$`;
}
