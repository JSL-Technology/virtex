import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The industry a company answered at signup, by the code the server and both forms now share.
 *
 * The signup form stored `TECHNOLOGY` and the shared list said `technology`, so which one a company
 * carried depended on who wrote it, and its own profile printed the other as raw text (V-14). An
 * answer that is on no list is left as it was given.
 */
const CODES = ['technology', 'retail', 'manufacturing', 'services', 'healthcare', 'finance', 'construction', 'other'];

export class IndustryCodesInOneCase1790270000000 implements MigrationInterface {
  name = 'IndustryCodesInOneCase1790270000000';

  public async up(q: QueryRunner): Promise<void> {
    for (const table of ['organizations', 'pending_registrations']) {
      await q.query(
        `UPDATE "${table}" SET "industry" = lower(trim("industry"))
          WHERE lower(trim("industry")) = ANY($1) AND "industry" <> lower(trim("industry"))`,
        [CODES],
      );
    }
  }

  public async down(): Promise<void> {
    // The previous version accepts either case; there is nothing to put back.
  }
}
