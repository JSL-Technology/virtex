import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  RESERVED_ROWS,
  UNSCOPED,
  dropPreviousVersionNumbering,
  previousVersionKeepsNumbering,
} from './support/previous-version-numbering-1790140100000';

/**
 * Documents are numbered by their series and nothing else (the contraction of NumberSeries1790140100000).
 *
 * That migration kept the previous version numbering from the same counters: `document_sequences`
 * and `journal_entry_sequences` became views over them, with INSTEAD OF triggers, a second key on
 * each counter (`legacy_scope_id`, unique with the company and the period), a trigger that filled
 * both keys whichever version inserted a counter, and another that opened the period-0 counter of
 * every series that never restarts, for the views to show it. That version was never published (no
 * `v*` tag; release.yml publishes only from one), so all of it goes, with
 * `document_sequences_type_enum`, which only the view still used.
 *
 * Nothing is renumbered: every counter keeps its series, its period and its last number. A period-0
 * counter opened at zero stays, and counts as it did: the next number is 1.
 *
 * Down puts the layer back exactly as that migration installed it (the same function), after giving
 * each counter its second key again as the trigger would have.
 */
export class NumberingOnlyOnTheSeries1790202500000 implements MigrationInterface {
  name = 'NumberingOnlyOnTheSeries1790202500000';

  public async up(q: QueryRunner): Promise<void> {
    // Nothing numbers through the views while they go.
    await q.query(`LOCK TABLE "number_series", "number_series_counters" IN EXCLUSIVE MODE`);
    await dropPreviousVersionNumbering(q);
    await q.query(`DROP INDEX "public"."UQ_number_series_counters_legacy_scope"`);
    await q.query(`ALTER TABLE "number_series_counters" DROP COLUMN "legacy_scope_id"`);
    await q.query(`DROP TYPE "public"."document_sequences_type_enum"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    const appRole = async (statement: string) => {
      await q.query(`
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN ${statement}; END IF;
        END $$`);
    };

    await q.query(`LOCK TABLE "number_series", "number_series_counters" IN EXCLUSIVE MODE`);
    await q.query(
      `CREATE TYPE "public"."document_sequences_type_enum" AS ENUM('CUSTOMER_INVOICE', 'CREDIT_NOTE', 'VENDOR_BILL', 'JOURNAL_ENTRY', 'QUOTE', 'DEBIT_NOTE')`,
    );
    await q.query(`ALTER TABLE "number_series_counters" ADD "legacy_scope_id" uuid`);
    // The key the previous version numbered each counter by: the journal, or the reserved scope of
    // the document type. A sales series has none: that version read it through document_sequences.
    await q.query(`
      UPDATE "number_series_counters" c
         SET "legacy_scope_id" = CASE WHEN s."document_type" = 'JOURNAL_ENTRY' THEN s."scope_id" ELSE "reserved"."scope_id" END
        FROM "number_series" s
        LEFT JOIN ${RESERVED_ROWS} ON "reserved"."type" = s."document_type" AND s."scope_id" = '${UNSCOPED}'
       WHERE s."id" = c."series_id"`);
    await previousVersionKeepsNumbering(q, appRole);
  }
}
