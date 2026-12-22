import { MigrationInterface, QueryRunner } from 'typeorm';

const TYPE_GUARDS = ['trg_journal_entries_immutable', 'trg_journal_entries_provenance'] as const;

/**
 * The reversal of a closing entry is a closing entry (audit 2026-12-21, C-42).
 *
 * The income statement leaves closing entries out, because a close moves the year's result rather
 * than being part of it. Their reversals were stored as `SYSTEM_GENERATED`, so they were left in: a
 * year with one 20,000 sale, closed and reopened, reported 40,000, and closing it again transferred
 * 40,000 to retained earnings — with the balance sheet balanced all along.
 *
 * From now on a reversal takes the type of what it reverses. This gives the ones already posted
 * theirs. Only the type changes: no amount, account, date, number or author. The two triggers that
 * hold the type still are suspended for this one statement, inside this transaction, and restored
 * before it ends: one because the entry is posted, the other because a reversal older than
 * `system_reason` does not say which process wrote it, and this is not the place to invent it.
 *
 * A year that was closed again after being reopened carries a transfer that is twice its result. That
 * is a figure in the books, and a migration does not rewrite it: `accounting/ledger-diagnostics` lists
 * those years, and reopening and closing them once more posts the right one.
 */
export class ClosingReversalsKeepTheirType1790210100000 implements MigrationInterface {
  name = 'ClosingReversalsKeepTheirType1790210100000';

  public async up(q: QueryRunner): Promise<void> {
    await this.setType(q, `'CLOSING_ENTRY'`, `r."entryType" <> 'CLOSING_ENTRY'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await this.setType(q, `'SYSTEM_GENERATED'`, `r."entryType" = 'CLOSING_ENTRY'`);
  }

  private async setType(q: QueryRunner, type: string, where: string): Promise<void> {
    for (const trigger of TYPE_GUARDS) await q.query(`ALTER TABLE "journal_entries" DISABLE TRIGGER "${trigger}"`);
    await q.query(`
      UPDATE "journal_entries" r SET "entryType" = ${type}
        FROM "journal_entries" o
       WHERE r."reverses_entry_id" = o."id" AND o."entryType" = 'CLOSING_ENTRY' AND ${where}
    `);
    // With deferred checks pending, the table could not be altered back.
    await q.query(`SET CONSTRAINTS ALL IMMEDIATE`);
    for (const trigger of TYPE_GUARDS) await q.query(`ALTER TABLE "journal_entries" ENABLE TRIGGER "${trigger}"`);
  }
}
