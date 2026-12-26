import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An intercompany movement states its currency once, as a code the currency master knows (L-3).
 *
 * ## What was wrong
 *
 * `intercompany_transactions` had two columns for it: `currency`, an unbounded varchar the entity
 * called «legacy, kept in step with `currencyCode` so old rows still read», and `currency_code`,
 * varchar(3) and nullable. Only the service kept them in step, and only when it wrote. The table
 * admitted a row with `currency` alone — three suites inserted exactly that — and the code reads
 * `currency_code` (the entity, and through it the relationship map's `currencyProp`): for it such a
 * movement had no currency. Neither column was checked: a code the master does not know, or `dop`,
 * went in as well.
 *
 * ## What changes
 *
 *   - `currency_code` is filled, upper-cased, from `currency` where it was missing.
 *   - It is NOT NULL, `CHK_intercompany_transactions_currency_code` holds it to three capitals, and
 *     `FK_intercompany_transactions_currency` to `currency(code)`, as invoices and fixed assets are.
 *   - `currency` is dropped.
 *
 * ## Deploy and recovery
 *
 *   - Before changing anything, up looks for rows it cannot settle: one whose two columns name two
 *     different currencies (which one was booked cannot be told from the row), and one whose code the
 *     master does not know. It stops and says how many, and which codes. The remedy is to correct
 *     those rows by hand, against the journal entries of the movement, and run it again. Nothing is
 *     guessed.
 *   - The table holds movements between companies of a group, not documents by the thousand: the
 *     NOT NULL and the drop take the table's lock for one scan of it. The CHECK and the foreign key
 *     are added `NOT VALID` and then validated, which lets writes go on during the scan.
 *   - Down adds `currency` back, filled from `currency_code`, and drops the constraints and the NOT
 *     NULL. The code that wrote both columns is the previous image's. PostgreSQL adds a column at the
 *     end of the table and cannot move it without rewriting the table, so `currency` comes back last:
 *     the schema is the same in everything but that position, which no query here depends on.
 */
export class IntercompanyCurrencyCode1790203300000 implements MigrationInterface {
  name = 'IntercompanyCurrencyCode1790203300000';

  public async up(q: QueryRunner): Promise<void> {
    const [unsettled] = await q.query(`
      SELECT count(*) FILTER (WHERE currency_code IS NOT NULL AND upper(btrim(currency_code)) <> upper(btrim(currency)))::int AS "conflicting",
             count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM currency c WHERE c.code = upper(btrim(coalesce(t.currency_code, t.currency)))))::int AS "unknown",
             coalesce(string_agg(DISTINCT coalesce(t.currency_code, t.currency), ', ')
                        FILTER (WHERE NOT EXISTS (SELECT 1 FROM currency c WHERE c.code = upper(btrim(coalesce(t.currency_code, t.currency))))), '') AS "codes"
        FROM intercompany_transactions t
    `);
    if (unsettled.conflicting > 0 || unsettled.unknown > 0) {
      throw new Error(
        `IntercompanyCurrencyCode: ${unsettled.conflicting} intercompany movement(s) name two different currencies, ` +
          `and ${unsettled.unknown} name a currency the master does not know (${unsettled.codes || 'none'}). ` +
          'Correct them against their journal entries, then run the migration again.',
      );
    }

    await q.query(`
      UPDATE intercompany_transactions
         SET currency_code = upper(btrim(coalesce(currency_code, currency)))
       WHERE currency_code IS NULL OR currency_code <> upper(btrim(currency_code))
    `);
    await q.query(`ALTER TABLE intercompany_transactions ALTER COLUMN currency_code SET NOT NULL`);
    await q.query(`
      ALTER TABLE intercompany_transactions
        ADD CONSTRAINT "CHK_intercompany_transactions_currency_code" CHECK (currency_code ~ '^[A-Z]{3}$') NOT VALID
    `);
    await q.query(`ALTER TABLE intercompany_transactions VALIDATE CONSTRAINT "CHK_intercompany_transactions_currency_code"`);
    await q.query(`
      ALTER TABLE intercompany_transactions
        ADD CONSTRAINT "FK_intercompany_transactions_currency" FOREIGN KEY (currency_code) REFERENCES currency(code) NOT VALID
    `);
    await q.query(`ALTER TABLE intercompany_transactions VALIDATE CONSTRAINT "FK_intercompany_transactions_currency"`);
    await q.query(`ALTER TABLE intercompany_transactions DROP COLUMN currency`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE intercompany_transactions ADD COLUMN currency character varying`);
    await q.query(`UPDATE intercompany_transactions SET currency = currency_code`);
    await q.query(`ALTER TABLE intercompany_transactions ALTER COLUMN currency SET NOT NULL`);
    await q.query(`ALTER TABLE intercompany_transactions DROP CONSTRAINT "FK_intercompany_transactions_currency"`);
    await q.query(`ALTER TABLE intercompany_transactions DROP CONSTRAINT "CHK_intercompany_transactions_currency_code"`);
    await q.query(`ALTER TABLE intercompany_transactions ALTER COLUMN currency_code DROP NOT NULL`);
  }
}
