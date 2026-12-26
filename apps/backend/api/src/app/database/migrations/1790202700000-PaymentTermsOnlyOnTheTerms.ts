import { MigrationInterface, QueryRunner } from 'typeorm';
import {
  createTermRules,
  dropPreviousVersionTerms,
  dropTermRules,
  previousVersionKeepsTerms,
} from './support/previous-version-terms-1790140400000';

/**
 * A due date comes from the payment term, and only from it (the contraction of PaymentTerms1790140400000).
 *
 * That migration made payment terms a master record (ARQ-11) and kept, for the previous version,
 * what it computed every due date from: the days on the customer and on the supplier, the
 * customer's free-text sentence and the company's default days — with triggers that kept them equal
 * to the terms whichever version wrote, and functions holding the rules those triggers applied.
 * That version was never published (no `v*` tag; release.yml publishes only from one), so the
 * columns, the supplier's check on its days, the triggers and the rules go. No due date changes:
 * this version reads only `payment_term_id` and `payment_terms.is_default`.
 *
 * `virtex_payment_term_is_whole`, which holds that a term's installments total 100 %, is the terms'
 * own rule and stays. So does the review report of the sentences the normalisation could not map.
 *
 * Down puts the columns back, writes into them what the triggers kept there —each party's days are
 * those of its term's last installment, a customer's sentence its term's name, the company's days
 * those of its default term— and then the same functions as that migration install the rules and
 * the triggers again. The columns come back at the end of their tables.
 */
export class PaymentTermsOnlyOnTheTerms1790202700000 implements MigrationInterface {
  name = 'PaymentTermsOnlyOnTheTerms1790202700000';

  public async up(q: QueryRunner): Promise<void> {
    await dropPreviousVersionTerms(q);
    // Only the triggers above applied them.
    await dropTermRules(q);
    await q.query(`ALTER TABLE "customers" DROP COLUMN "payment_term_days", DROP COLUMN "paymentTerms"`);
    // Its check goes with it.
    await q.query(`ALTER TABLE "suppliers" DROP COLUMN "payment_term_days"`);
    await q.query(`ALTER TABLE "organization_settings" DROP COLUMN "default_payment_term_days"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "customers" ADD "paymentTerms" character varying, ADD "payment_term_days" integer`);
    await q.query(`ALTER TABLE "suppliers" ADD "payment_term_days" integer`);
    await q.query(`
      ALTER TABLE "suppliers" ADD CONSTRAINT "CHK_suppliers_payment_term_days"
        CHECK ("payment_term_days" IS NULL OR ("payment_term_days" >= 0 AND "payment_term_days" <= 3650))`);
    await q.query(`ALTER TABLE "organization_settings" ADD "default_payment_term_days" integer NOT NULL DEFAULT 0`);

    await createTermRules(q);
    // The sentence the triggers wrote whenever this version chose a customer's term: its name.
    await q.query(`
      UPDATE "customers" c SET "paymentTerms" = p."name"
        FROM "payment_terms" p WHERE p."id" = c."payment_term_id"`);
    // Due on receipt when the company has no default, as this version computes it.
    await q.query(`
      UPDATE "organization_settings" s SET "default_payment_term_days" = coalesce(virtex_payment_term_last_days(p."id"), 0)
        FROM "payment_terms" p WHERE p."organization_id" = s."organization_id" AND p."is_default"`);
    // The parties' days, from their terms, and the triggers.
    await previousVersionKeepsTerms(q);
  }
}
