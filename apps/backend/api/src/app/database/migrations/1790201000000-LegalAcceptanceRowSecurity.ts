import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `legal_acceptances` gets row-level security of its own, and becomes append-only (AUDIT-008).
 *
 * ## What was wrong
 *
 * A row is a person's acceptance of one edition of the Terms or the Privacy policy, given while
 * signing up a company: evidence of consent, with the address and the browser it came from. The
 * table had no policy, and the application role could write every privilege the schema's defaults
 * give: any request of any company could read every person's acceptances, with their IP and user
 * agent, and rewrite or delete the evidence of anyone's consent.
 *
 * ## The policies
 *
 *   - `legal_acceptances_own_reads` (SELECT): the person (`app.current_user_id`), from wherever they
 *     act. Their consent is theirs, whichever company it was given for.
 *   - `legal_acceptances_company_reads` (SELECT) and `legal_acceptances_company_records` (INSERT):
 *     the company the acceptance was given for. The signup's materialisation writes as the company
 *     it has just created (`OrganizationsService.create` stamps it on the transaction), and reads
 *     the row back (`save` returns its generated columns). The previous version writes it the same
 *     way (its `organizations.service.ts:462`), so it needs nothing of its own here.
 *   - No UPDATE or DELETE policy, and neither privilege: evidence is not edited. The application
 *     role keeps SELECT and INSERT only, so a stray UPDATE fails loudly (42501) instead of matching
 *     no row. The foreign keys still act: deleting a person deletes their acceptances, and deleting
 *     a company clears the link (referential actions run as the table's owner, without RLS).
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: grants, policies and RLS enabled and FORCED, in the migration's
 *     transaction.
 *   - Order: independent of the application's version. Both write as the signup's company and
 *     neither updates nor deletes a row.
 *   - `down` drops the policies, disables RLS and gives the application role back UPDATE and
 *     DELETE: the table is exactly as before, no row lost. A bad release is undone by starting the
 *     previous image over this schema, not by reverting this migration
 *     (docs/operacion/releases-y-reversion.md).
 */
export class LegalAcceptanceRowSecurity1790201000000 implements MigrationInterface {
  name = 'LegalAcceptanceRowSecurity1790201000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          REVOKE UPDATE, DELETE, TRUNCATE ON "legal_acceptances" FROM virtex_app;
          GRANT SELECT, INSERT ON "legal_acceptances" TO virtex_app;
        END IF;
      END
      $$
    `);

    await queryRunner.query(`ALTER TABLE "legal_acceptances" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "legal_acceptances" FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(
      `CREATE POLICY legal_acceptances_own_reads ON "legal_acceptances" FOR SELECT USING ("user_id" = ${PERSON})`,
    );
    await queryRunner.query(
      `CREATE POLICY legal_acceptances_company_reads ON "legal_acceptances" FOR SELECT USING ("organization_id" = ${COMPANY})`,
    );
    await queryRunner.query(
      `CREATE POLICY legal_acceptances_company_records ON "legal_acceptances" FOR INSERT WITH CHECK ("organization_id" = ${COMPANY})`,
    );
    // The schema's owner maintains every company's rows here too, as on every table under row-level
    // security (SchemaOwnerMaintainsEveryRow1790134400000); verify:rls refuses a table without it.
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const policy of ['legal_acceptances_company_records', 'legal_acceptances_company_reads', 'legal_acceptances_own_reads', 'schema_owner']) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "legal_acceptances"`);
    }
    await queryRunner.query(`ALTER TABLE "legal_acceptances" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "legal_acceptances" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "legal_acceptances" TO virtex_app;
        END IF;
      END
      $$
    `);
  }
}
