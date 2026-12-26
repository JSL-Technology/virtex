import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `intercompany_transactions` gets row-level security of its own (AUDIT-008).
 *
 * ## What was wrong
 *
 * A movement between two companies has no `organization_id`: it carries `from_organization_id` and
 * `to_organization_id`. The table was classified CROSS_TENANT with «toda consulta filtra por…», so
 * every company's request could read every movement of every customer, and the isolation of a loan
 * between two companies of one group depended on each query remembering its `WHERE`. A single
 * `findOne({ id })` was enough to read another customer's intragroup financing (IDOR).
 *
 * A row that belongs to two companies admits a policy as well as one that belongs to one: it is
 * visible to EITHER party.
 *
 * ## The policies
 *
 *   - `intercompany_parties_read` (SELECT): the sender or the receiver is the current company.
 *   - `intercompany_sender_records` (INSERT): only the SENDER records a movement — the receiving
 *     company's half is posted later by a job acting as the receiver, on the row the sender wrote.
 *   - `intercompany_parties_update` (UPDATE): either party, and the row stays theirs. The receiver
 *     sets its journal entry and the status; the sender retries a failed one.
 *   - No DELETE policy: nothing in the product deletes a movement, so the application role cannot.
 *     Deleting a company still removes its movements: foreign-key cascades are not subject to RLS.
 *
 * A trigger keeps the PARTIES immutable: with only policies, either party could rewrite the other
 * side of a movement to a third company, and the new row would still pass `WITH CHECK` because
 * one side is still the current company.
 *
 * ## What changes for the code
 *
 * Consolidation read every movement of the group in ONE query from the parent's context, which the
 * policy restricts to the parent's own movements: a loan between two subsidiaries would vanish from
 * the eliminations. It now reads each member's movements as that member (`GroupScope.read`), the
 * rule every other group read already follows.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: it creates the trigger, enables and FORCES RLS, and creates the three
 *     policies, in the migration's transaction. Its effect is immediate.
 *   - Order: deploy the application version that consolidates per member before (or with) this
 *     migration. An older version keeps working, except that while it runs against the migrated
 *     schema its consolidation does not see movements between two subsidiaries.
 *   - `down` drops the policies, the trigger and its function, and disables RLS: the table returns
 *     exactly to its previous state. No data is lost either way.
 */
export class IntercompanyTransactionsRowSecurity1790200000000 implements MigrationInterface {
  name = 'IntercompanyTransactionsRowSecurity1790200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE FUNCTION intercompany_transactions_parties_fixed() RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF NEW.from_organization_id IS DISTINCT FROM OLD.from_organization_id
           OR NEW.to_organization_id IS DISTINCT FROM OLD.to_organization_id THEN
          RAISE EXCEPTION 'the parties of an intercompany transaction cannot change'
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END
      $$`);
    await queryRunner.query(`
      CREATE TRIGGER intercompany_transactions_parties_fixed
        BEFORE UPDATE OF from_organization_id, to_organization_id ON intercompany_transactions
        FOR EACH ROW EXECUTE FUNCTION intercompany_transactions_parties_fixed()`);

    await queryRunner.query(`ALTER TABLE intercompany_transactions ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE intercompany_transactions FORCE ROW LEVEL SECURITY`);

    await queryRunner.query(`
      CREATE POLICY intercompany_parties_read ON intercompany_transactions FOR SELECT
        USING (
          from_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid
          OR to_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid
        )`);
    await queryRunner.query(`
      CREATE POLICY intercompany_sender_records ON intercompany_transactions FOR INSERT
        WITH CHECK (from_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid)`);
    await queryRunner.query(`
      CREATE POLICY intercompany_parties_update ON intercompany_transactions FOR UPDATE
        USING (
          from_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid
          OR to_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid
        )
        WITH CHECK (
          from_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid
          OR to_organization_id = NULLIF(current_setting('app.current_organization', true), '')::uuid
        )`);
    // The schema's owner maintains every company's rows here too, as on every table under row-level
    // security (SchemaOwnerMaintainsEveryRow1790134400000); verify:rls refuses a table without it.
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP POLICY IF EXISTS intercompany_parties_update ON intercompany_transactions`);
    await queryRunner.query(`DROP POLICY IF EXISTS intercompany_sender_records ON intercompany_transactions`);
    await queryRunner.query(`DROP POLICY IF EXISTS intercompany_parties_read ON intercompany_transactions`);
    await queryRunner.query(`ALTER TABLE intercompany_transactions NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE intercompany_transactions DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP POLICY IF EXISTS schema_owner ON intercompany_transactions`);
    await queryRunner.query(`DROP TRIGGER IF EXISTS intercompany_transactions_parties_fixed ON intercompany_transactions`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS intercompany_transactions_parties_fixed()`);
  }
}
