import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What was owed while the authority could not be reached is sent in the order it was issued, a few
 * first, and the rest once the authority has decided on one of them (R-09; DGII, «Estándares de
 * Comportamiento Esperado en la Integración», §5.2).
 *
 *  - `fiscal_authority_reachability`: per company and market, the outage its own exchanges found —
 *    since when, the latest finding — and when the last one ended. Its own table: writing a row of
 *    `fiscal_regime_settings` only to record an outage would pin an environment nobody chose.
 *  - `IDX_fiscal_submissions_owed_from_outage`: the documents owed from an outage, in the order they
 *    were issued. Small and hot — rows enter it while the authority is down and leave it as it takes
 *    them — where `IDX_fiscal_submissions_contingency` keeps every document that was ever in one.
 *  - A company that owes documents from an outage today starts probing: nothing says the authority
 *    has decided on anything sent since.
 */
export class ContingencyRecoveryInOrder1790132400000 implements MigrationInterface {
  name = 'ContingencyRecoveryInOrder1790132400000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    await q.query(`
      CREATE TABLE IF NOT EXISTS "fiscal_authority_reachability" (
        "organization_id" uuid NOT NULL,
        "country_code" varchar(2) NOT NULL,
        "unreachable_since" timestamptz NULL,
        "unreachable_at" timestamptz NULL,
        "recovered_at" timestamptz NULL,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_fiscal_authority_reachability" PRIMARY KEY ("organization_id", "country_code"),
        CONSTRAINT "CHK_fiscal_authority_reachability_outage" CHECK (("unreachable_since" IS NULL) = ("unreachable_at" IS NULL)),
        CONSTRAINT "FK_fiscal_authority_reachability_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);
    await q.query(`
      COMMENT ON COLUMN "fiscal_authority_reachability"."unreachable_since" IS
        'When the current outage was first found; null while the authority is reachable.'
    `);
    await q.query(`
      COMMENT ON COLUMN "fiscal_authority_reachability"."unreachable_at" IS
        'The latest exchange that found the authority unreachable; a verdict on a document sent after it ends the outage.'
    `);
    await q.query(`
      COMMENT ON COLUMN "fiscal_authority_reachability"."recovered_at" IS
        'When the authority last decided on a document sent after an outage, ending it.'
    `);

    await q.query(`ALTER TABLE "fiscal_authority_reachability" ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE "fiscal_authority_reachability" FORCE ROW LEVEL SECURITY`);
    await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "fiscal_authority_reachability"`);
    await q.query(`
      CREATE POLICY tenant_isolation ON "fiscal_authority_reachability"
        USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})`);
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT SELECT, INSERT, UPDATE, DELETE ON "fiscal_authority_reachability" TO virtex_app;
        END IF;
      END
      $$;`);

    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_fiscal_submissions_owed_from_outage"
          ON "fiscal_submissions" ("organization_id", "country_code", "created_at", "id")
       WHERE "contingency_since" IS NOT NULL AND "review_required_at" IS NULL
         AND ("status" = 'CONTINGENCY' OR ("status" = 'ERROR' AND "last_error" IS NULL))
    `);

    // Whoever owes documents from an outage now has had no verdict recorded since: it probes first.
    await q.query(`
      INSERT INTO "fiscal_authority_reachability" ("organization_id", "country_code", "unreachable_since", "unreachable_at")
      SELECT "organization_id", "country_code", min("contingency_since"), GREATEST(max("updated_at"), min("contingency_since"))
        FROM "fiscal_submissions"
       WHERE "contingency_since" IS NOT NULL AND "review_required_at" IS NULL
         AND ("status" = 'CONTINGENCY' OR ("status" = 'ERROR' AND "last_error" IS NULL))
       GROUP BY "organization_id", "country_code"
      ON CONFLICT ("organization_id", "country_code") DO NOTHING
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_submissions_owed_from_outage"`);
    await q.query(`DROP TABLE IF EXISTS "fiscal_authority_reachability"`);
  }
}
