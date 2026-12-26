import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `organization_subsidiaries` gets row-level security of its own (AUDIT-008).
 *
 * ## What was wrong
 *
 * The group structure — who owns whom, with what percentage, at what cost, through which
 * investment account — had no policy: classified CROSS_TENANT because «la consolidación la
 * necesita desde el padre». Every company of every customer could read every customer's structure,
 * held back only by the `WHERE` of each query.
 *
 * ## Whose a link is
 *
 * A link is not one company's, and it is not only its two parties' either: whether two siblings
 * may trade (`inSameCorporateGroup`) and whether a new link would close a cycle
 * (`linkSubsidiary`'s walk up the ancestors) are questions about the WHOLE structure. What bounds
 * it is the customer: a group's companies share one customer and one tenant (ADR-0005), and
 * `GroupScope.confine` already refuses any group operation that reaches outside it. So a link is
 * visible to the companies of the tenant both its parties live in, and to nobody else.
 *
 *   - `subsidiaries_within_tenant_read` (SELECT): both parties are in the current company's tenant.
 *   - `subsidiaries_parent_links` (INSERT): only the PARENT links a subsidiary, and the subsidiary
 *     is already in the parent's tenant — `linkSubsidiary` moves it there first.
 *   - `subsidiaries_parent_updates` (UPDATE): only the parent edits the link (ownership,
 *     acquisition, control ended), and it stays inside the tenant.
 *   - No DELETE policy: nothing deletes a link (control ENDS, with a date). Deleting a company
 *     removes its links by foreign-key cascade, which RLS does not govern.
 *
 * `organization_in_current_tenant(id)` answers the tenant question as the function's owner, so
 * the policy does not depend on how `organizations` itself is protected; it answers ONLY whether a
 * company is in the current company's tenant, and nothing for a connection with no company.
 *
 * ## One active parent, held by the database
 *
 * `linkSubsidiary` refuses a company that another parent controls by reading that company's links.
 * Read from the parent's context, a link inside ANOTHER customer's tenant is invisible under the
 * policy, so the check now runs as the company being linked; and the rule is a unique index as
 * well, so no check that misses a row can give a company two controlling parents.
 *
 * ## Deployment and recovery
 *
 *   - `up` first looks for companies with more than one active parent: the index cannot be built
 *     over them, and which control ended is a decision for a person, so the migration stops and
 *     names them. Otherwise it creates the function, the index, enables and FORCES RLS, and
 *     creates the policies, in the migration's transaction. No data changes.
 *   - Order: deploy the application version that reads the link as the payer in billing webhooks
 *     and checks the target's parent as the target, before or with this migration.
 *   - `down` drops the policies, the index and the function and disables RLS: the table returns to
 *     its previous state.
 */
export class OrganizationSubsidiariesRowSecurity1790200100000 implements MigrationInterface {
  name = 'OrganizationSubsidiariesRowSecurity1790200100000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const twoParents: Array<{ subsidiary: string; parents: string }> = await queryRunner.query(`
      SELECT subsidiary_organization_id AS subsidiary, string_agg(parent_organization_id::text, ', ') AS parents
        FROM organization_subsidiaries
       WHERE control_ended_on IS NULL
       GROUP BY subsidiary_organization_id
      HAVING count(*) > 1`);
    if (twoParents.length) {
      throw new Error(
        `Companies controlled by more than one parent at once: ${twoParents
          .map((row) => `${row.subsidiary} (${row.parents})`)
          .join('; ')}. Set control_ended_on on the links that ended, then run the migration again.`,
      );
    }

    await queryRunner.query(`
      CREATE FUNCTION organization_in_current_tenant(candidate uuid) RETURNS boolean
        LANGUAGE sql STABLE SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
        SELECT EXISTS (
          SELECT 1
            FROM public.organizations me
            JOIN public.organizations other ON other.tenant_id = me.tenant_id
           WHERE me.id = NULLIF(current_setting('app.current_organization', true), '')::uuid
             AND other.id = candidate)
      $$`);
    await queryRunner.query(`REVOKE ALL ON FUNCTION organization_in_current_tenant(uuid) FROM PUBLIC`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT EXECUTE ON FUNCTION organization_in_current_tenant(uuid) TO virtex_app;
        END IF;
      END
      $$`);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_organization_subsidiaries_one_active_parent"
        ON organization_subsidiaries (subsidiary_organization_id)
        WHERE control_ended_on IS NULL`);

    await queryRunner.query(`ALTER TABLE organization_subsidiaries ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE organization_subsidiaries FORCE ROW LEVEL SECURITY`);

    await queryRunner.query(`
      CREATE POLICY subsidiaries_within_tenant_read ON organization_subsidiaries FOR SELECT
        USING (
          organization_in_current_tenant(parent_organization_id)
          AND organization_in_current_tenant(subsidiary_organization_id)
        )`);
    await queryRunner.query(`
      CREATE POLICY subsidiaries_parent_links ON organization_subsidiaries FOR INSERT
        WITH CHECK (
          parent_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid
          AND organization_in_current_tenant(subsidiary_organization_id)
        )`);
    await queryRunner.query(`
      CREATE POLICY subsidiaries_parent_updates ON organization_subsidiaries FOR UPDATE
        USING (parent_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid)
        WITH CHECK (
          parent_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid
          AND organization_in_current_tenant(subsidiary_organization_id)
        )`);
    // The schema's owner maintains every company's rows here too, as on every table under row-level
    // security (SchemaOwnerMaintainsEveryRow1790134400000); verify:rls refuses a table without it.
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP POLICY IF EXISTS subsidiaries_parent_updates ON organization_subsidiaries`);
    await queryRunner.query(`DROP POLICY IF EXISTS subsidiaries_parent_links ON organization_subsidiaries`);
    await queryRunner.query(`DROP POLICY IF EXISTS subsidiaries_within_tenant_read ON organization_subsidiaries`);
    await queryRunner.query(`ALTER TABLE organization_subsidiaries NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE organization_subsidiaries DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP POLICY IF EXISTS schema_owner ON organization_subsidiaries`);
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_organization_subsidiaries_one_active_parent"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS organization_in_current_tenant(uuid)`);
  }
}
