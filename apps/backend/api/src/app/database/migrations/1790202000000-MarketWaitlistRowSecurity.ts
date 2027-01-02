import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `market_waitlist` gets row-level security of its own (AUDIT-008, 5e-8).
 *
 * ## What was wrong
 *
 * One row per visitor and country: the address of someone who asked to be told when VIRTEX opens
 * in their country, the language they asked in and the address they asked from. The application
 * only ever writes it, through one upsert (`LegalService.joinWaitlist`). It could do much more:
 * `virtex_app` held SELECT, UPDATE and DELETE on the table, which had no policy. Any request of any
 * company, or a connection acting for nobody, read every visitor's address, rewrote it or deleted
 * the list.
 *
 * ## What changes
 *
 *   - `market_waitlist_join(address, country, language, ip)`, a bounded function of
 *     `virtex_market_waitlist`, is the one way in: it records the visitor for the country, or
 *     refreshes their language and address when they ask again, and returns nothing. It refuses an
 *     address that is not one, a country that is not two letters, a language longer than five
 *     characters.
 *   - Its owner logs in as nobody, does not bypass row-level security, can insert the four columns
 *     a visitor gives and update the three a second request refreshes, and reads only the two the
 *     conflict is decided on. It cannot delete.
 *   - This version's connections can neither read nor write the table: nothing in the application
 *     reads the list, and whoever contacts the visitors reads it as the operator, outside it.
 *
 * ## Deployment and recovery
 *
 *   - `up`, in the migration's transaction: the role and its grants, the function, RLS enabled and
 *     FORCED, its policy, and `previous_version_sessions`.
 *   - The previous version over this schema: it joins the list with its own upsert, as
 *     `virtex_app`, which needs INSERT, UPDATE and SELECT (`RETURNING`) on the table. Its
 *     connections do not declare their person, so `previous_version_sessions` admits them, and
 *     `virtex_app` keeps those three grants until the next version drops them with the policy
 *     (tools/db/awaiting-removal.json). DELETE and TRUNCATE, which no version uses, go now.
 *   - `down` drops the policies and the function, revokes the role's grants, gives `virtex_app`
 *     back its DELETE, and disables RLS. No row is changed either way.
 */
export class MarketWaitlistRowSecurity1790202000000 implements MigrationInterface {
  name = 'MarketWaitlistRowSecurity1790202000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_market_waitlist') THEN
          CREATE ROLE virtex_market_waitlist NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_market_waitlist`);
    await queryRunner.query(
      `GRANT INSERT ("email", "country_code", "language", "ip_address") ON "market_waitlist" TO virtex_market_waitlist`,
    );
    await queryRunner.query(`GRANT UPDATE ("language", "ip_address", "updated_at") ON "market_waitlist" TO virtex_market_waitlist`);
    await queryRunner.query(`GRANT SELECT ("email", "country_code") ON "market_waitlist" TO virtex_market_waitlist`);

    await queryRunner.query(`
      CREATE FUNCTION public.market_waitlist_join(visitor_address text, visitor_country text, visitor_language text, visitor_ip text)
        RETURNS void
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF visitor_address IS NULL OR length(visitor_address) NOT BETWEEN 3 AND 254 OR position('@' IN visitor_address) < 2 THEN
          RAISE EXCEPTION 'market_waitlist_join needs the address of the visitor' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF visitor_country IS NULL OR visitor_country !~ '^[A-Z]{2}$' THEN
          RAISE EXCEPTION 'market_waitlist_join needs a country of two capital letters' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF visitor_language IS NOT NULL AND length(visitor_language) > 5 THEN
          RAISE EXCEPTION 'market_waitlist_join takes a language of five characters at most' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        -- The refresh takes the arguments, not EXCLUDED: reading EXCLUDED needs SELECT on those
        -- columns, and the owner reads only the two the conflict is decided on.
        INSERT INTO public.market_waitlist AS w ("email", "country_code", "language", "ip_address")
        VALUES (visitor_address, visitor_country, visitor_language, left(visitor_ip, 64))
        ON CONFLICT ("email", "country_code")
          DO UPDATE SET "language" = visitor_language, "ip_address" = left(visitor_ip, 64), "updated_at" = now();
      END
      $$
    `);
    const signature = 'public.market_waitlist_join(text, text, text, text)';
    await queryRunner.query(`ALTER FUNCTION ${signature} OWNER TO virtex_market_waitlist`);
    await queryRunner.query(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT EXECUTE ON FUNCTION ${signature} TO virtex_app;
          -- What the previous version's upsert needs, and nothing it does not.
          REVOKE DELETE, TRUNCATE ON "market_waitlist" FROM virtex_app;
        END IF;
      END
      $$
    `);

    await queryRunner.query(`ALTER TABLE "market_waitlist" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "market_waitlist" FORCE ROW LEVEL SECURITY`);
    // The function above, bounded by its own arguments: it writes one visitor and reads nothing back.
    await queryRunner.query(
      `CREATE POLICY market_waitlist_join ON "market_waitlist" TO virtex_market_waitlist USING (true) WITH CHECK (true)`,
    );
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "market_waitlist" TO virtex_app
            USING (NOT public.virtex_session_declares_person())
            WITH CHECK (NOT public.virtex_session_declares_person());
        END IF;
      END
      $$
    `);
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const policy of ['previous_version_sessions', 'market_waitlist_join', 'schema_owner']) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "market_waitlist"`);
    }
    await queryRunner.query(`ALTER TABLE "market_waitlist" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "market_waitlist" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.market_waitlist_join(text, text, text, text)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_market_waitlist') THEN
          REVOKE ALL ON "market_waitlist" FROM virtex_market_waitlist;
          REVOKE USAGE ON SCHEMA public FROM virtex_market_waitlist;
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT DELETE ON "market_waitlist" TO virtex_app;
        END IF;
      END
      $$
    `);
  }
}
