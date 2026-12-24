import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A correction or a reversal can wait for approval like any other entry a person proposes (audit
 * 2026-12-21, C-02, C-13).
 *
 * Correcting a 300,000 entry, or undoing one, used to post at once whatever the approval policy said.
 * Both now go through the policy, so each can be pending — with the original untouched — and can be
 * refused or withdrawn. One entry could be corrected or reversed by a single row whatever became of
 * that row: a refused correction would have barred every later one. The uniqueness is now among the
 * ones still standing; a refused or withdrawn proposal keeps its link to what it proposed to change.
 *
 *  - `Withdrawn`: a proposal its author took back. The row stays, as a refused one does.
 *  - `approval_requests.status = CANCELLED`: the request that went with it.
 *  - `recurring_journal_entries.created_by_user_id`: its author, who cannot approve its entries.
 *    Unknown for the templates written before this column.
 */
export class CorrectionsUnderApproval1790210200000 implements MigrationInterface {
  name = 'CorrectionsUnderApproval1790210200000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TYPE "journal_entries_status_enum" ADD VALUE IF NOT EXISTS 'Withdrawn'`);
    await q.query(`ALTER TYPE "approval_requests_status_enum" ADD VALUE IF NOT EXISTS 'CANCELLED'`);
    await q.query(`ALTER TABLE "recurring_journal_entries" ADD COLUMN IF NOT EXISTS "created_by_user_id" uuid`);

    await q.query(`
      ALTER TABLE "journal_entries"
        DROP CONSTRAINT IF EXISTS "REL_4b318306bb3dc240b0cb6dff9d",
        DROP CONSTRAINT IF EXISTS "REL_7949bc8795e39bd522296be195"
    `);
    // Written as the statuses still standing: an enum value cannot be used in the transaction adding it.
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_journal_entries_modified_from_standing" ON "journal_entries" ("modified_from_entry_id")
        WHERE "modified_from_entry_id" IS NOT NULL AND "status" IN ('Draft', 'Pending Approval', 'Posted', 'Modified')
    `);
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_journal_entries_reverses_standing" ON "journal_entries" ("reverses_entry_id")
        WHERE "reverses_entry_id" IS NOT NULL AND "status" IN ('Draft', 'Pending Approval', 'Posted', 'Modified')
    `);
  }

  /** The enum values stay: PostgreSQL cannot drop one, and nothing writes them once the code is back. */
  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      UPDATE "journal_entries" SET "modified_from_entry_id" = NULL, "reverses_entry_id" = NULL
       WHERE "status"::text IN ('Rejected', 'Withdrawn')
    `);
    await q.query(`SET CONSTRAINTS ALL IMMEDIATE`);
    await q.query(`DROP INDEX IF EXISTS "UQ_journal_entries_reverses_standing"`);
    await q.query(`DROP INDEX IF EXISTS "UQ_journal_entries_modified_from_standing"`);
    await q.query(`
      ALTER TABLE "journal_entries"
        ADD CONSTRAINT "REL_4b318306bb3dc240b0cb6dff9d" UNIQUE ("modified_from_entry_id"),
        ADD CONSTRAINT "REL_7949bc8795e39bd522296be195" UNIQUE ("reverses_entry_id")
    `);
    await q.query(`ALTER TABLE "recurring_journal_entries" DROP COLUMN IF EXISTS "created_by_user_id"`);
  }
}
