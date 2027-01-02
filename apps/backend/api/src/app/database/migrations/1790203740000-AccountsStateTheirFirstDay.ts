import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An account's first day is stated by whoever writes the account, never taken from the server (L-9e).
 *
 * `accounts.effective_from` defaulted to `CURRENT_DATE`: the day of the database session's
 * `TimeZone`, which is neither the company's calendar nor a fixed one. An account written without
 * a date became valid from a day nobody chose. Two sessions writing the same account a second
 * apart, one on `Pacific/Kiritimati` and one on `Pacific/Pago_Pago`, gave it two first days a day
 * apart. Before `AccountsEffectiveFromOpenYear1789690000000` that day was also when the company
 * signed up, and the temporal guard refused its opening balances.
 *
 * `ChartOfAccountsService.create` has resolved the date since then: the first day of the oldest
 * open fiscal year, or 1 January of the company's current year on its own clock. Nothing in the
 * application relies on the default, but every import, tool or test that wrote an account without
 * a date did, without saying so. This makes the date part of the row:
 *
 *  - no default: an insert that does not state the first day fails with 23502, naming the column;
 *  - `CHK_accounts_validity`: an account's last day is not before its first. The update path set
 *    the two independently, and nothing stopped a validity window that ends before it begins.
 *
 * Rows already stored all have a first day (the column is NOT NULL). If one ends before it
 * begins, this stops and lists it: which of the two dates is wrong is the company's to say.
 *
 * Rollback: `down` restores the default and drops the check. No row is changed either way.
 */
export class AccountsStateTheirFirstDay1790203740000 implements MigrationInterface {
  name = 'AccountsStateTheirFirstDay1790203740000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const inverted = (await queryRunner.query(
      `SELECT "id", "code", to_char("effective_from", 'YYYY-MM-DD') AS "from", to_char("effective_to", 'YYYY-MM-DD') AS "to"
         FROM "accounts"
        WHERE "effective_to" IS NOT NULL AND "effective_to" < "effective_from"
        ORDER BY "organization_id", "code"`,
    )) as Array<{ id: string; code: string; from: string; to: string }>;
    if (inverted.length) {
      throw new Error(
        `AccountsStateTheirFirstDay: ${inverted.length} account(s) end before they begin; correct their dates, then run this again: ` +
          inverted
            .map((row) => `${row.id} (${row.code}: ${row.from} → ${row.to})`)
            .join(', '),
      );
    }

    await queryRunner.query(
      `ALTER TABLE "accounts" ALTER COLUMN "effective_from" DROP DEFAULT`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" ADD CONSTRAINT "CHK_accounts_validity" CHECK ("effective_to" IS NULL OR "effective_to" >= "effective_from")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "accounts" DROP CONSTRAINT "CHK_accounts_validity"`,
    );
    await queryRunner.query(
      `ALTER TABLE "accounts" ALTER COLUMN "effective_from" SET DEFAULT CURRENT_DATE`,
    );
  }
}
