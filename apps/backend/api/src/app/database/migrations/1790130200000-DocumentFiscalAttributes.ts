import { MigrationInterface, QueryRunner } from 'typeorm';

const TABLES = ['invoices', 'pos_sales', 'pos_sale_returns'] as const;

/**
 * Each issued document keeps the fiscal answers it declared to the authority (audit 2026-12-13,
 * F-06).
 *
 * The Dominican `TipoIngresos` is asked of every e-CF and of every line of the 607, and it was read
 * from the company's profile each time something needed it: the e-CF builder when it signed, the
 * 607 and the IT-1 when they were generated. A company that leases a property and sells goods could
 * declare only one of the two, and a change to its profile rewrote what the returns said about
 * documents the DGII had already received. Each document now holds what it declared, in
 * `fiscal_attributes`.
 *
 * Every Dominican document issued so far declared what the builder made of the company's profile:
 * the company's code where it was one of the DGII's six, «01» otherwise. That is what is recorded
 * for them. It is exact unless the company changed its profile after issuing; no record of an
 * earlier profile was kept, so nothing more exact exists to recover.
 */
export class DocumentFiscalAttributes1790130200000 implements MigrationInterface {
  name = 'DocumentFiscalAttributes1790130200000';

  public async up(q: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      await q.query(`ALTER TABLE "${table}" ADD COLUMN "fiscal_attributes" jsonb NOT NULL DEFAULT '{}'::jsonb`);
      await q.query(`
        ALTER TABLE "${table}"
          ADD CONSTRAINT "CHK_${table}_fiscal_attributes" CHECK (jsonb_typeof("fiscal_attributes") = 'object')`);
      await q.query(`
        UPDATE "${table}" d
           SET "fiscal_attributes" = jsonb_build_object(
                 'tipoIngreso',
                 CASE WHEN o."fiscal_profile" ->> 'tipoIngreso' IN ('01', '02', '03', '04', '05', '06')
                      THEN o."fiscal_profile" ->> 'tipoIngreso' ELSE '01' END)
          FROM "organizations" o
         WHERE o.id = d.organization_id
           AND upper(o.country) = 'DO'
           AND d.fiscal_number IS NOT NULL`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "CHK_${table}_fiscal_attributes"`);
      await q.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "fiscal_attributes"`);
    }
  }
}
