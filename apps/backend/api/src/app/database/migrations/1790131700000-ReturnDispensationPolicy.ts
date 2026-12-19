import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Whether the company takes the dispensations its authority grants from a filing (audit
 * 2026-12-18, R-19).
 *
 * The Dominican 607 and 608 are not asked of a company whose comprobantes are all e-CF: the DGII's
 * official answers say so, citing Norma General 01-20 and Ley 32-23, but no norma general states it
 * in those words. The product applied the dispensation to every such company, with no way to opt
 * out: a company whose accountant files them anyway, or one the DGII asks for them, could not have
 * the calendar track them. `APPLY` (the default, what the product did) keeps the dispensation;
 * `IGNORE` treats every filing as owed, and the dispensation is not shown or recorded.
 */
export class ReturnDispensationPolicy1790131700000 implements MigrationInterface {
  name = 'ReturnDispensationPolicy1790131700000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "organization_settings"
        ADD COLUMN IF NOT EXISTS "return_dispensations" character varying(16) NOT NULL DEFAULT 'APPLY'
    `);
    await q.query(`
      DO $$ BEGIN
        ALTER TABLE "organization_settings"
          ADD CONSTRAINT "CK_organization_settings_return_dispensations"
          CHECK ("return_dispensations" IN ('APPLY', 'IGNORE'));
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "CK_organization_settings_return_dispensations"`);
    await q.query(`ALTER TABLE "organization_settings" DROP COLUMN IF EXISTS "return_dispensations"`);
  }
}
