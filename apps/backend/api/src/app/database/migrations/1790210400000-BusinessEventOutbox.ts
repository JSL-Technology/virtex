import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The outbox for the business events that must not be lost, and the record of what has been done about
 * each (ADR-0009; audit 2026-12-21, C-41).
 *
 * «Entry posted» was emitted on the in-process bus, only for approved entries, after the commit: a
 * process that stopped in between lost it. It is now a row written in the entry's own transaction,
 * delivered by `BusinessEventRelayService` until every consumer has reacted — once each, because the
 * reaction and its record commit together.
 */
export class BusinessEventOutbox1790210400000 implements MigrationInterface {
  name = 'BusinessEventOutbox1790210400000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "business_event_messages" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "sequence" bigint GENERATED ALWAYS AS IDENTITY,
        "name" varchar(100) NOT NULL,
        "aggregate_type" varchar(40) NOT NULL,
        "aggregate_id" uuid NOT NULL,
        "payload" jsonb NOT NULL,
        "occurred_at" timestamptz NOT NULL DEFAULT now(),
        "attempts" integer NOT NULL DEFAULT 0,
        "next_attempt_at" timestamptz NOT NULL DEFAULT now(),
        "last_error" text NULL,
        "delivered_at" timestamptz NULL,
        "abandoned_at" timestamptz NULL,
        CONSTRAINT "PK_business_event_messages" PRIMARY KEY ("id"),
        CONSTRAINT "FK_business_event_messages_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_business_event_messages_pending"
        ON "business_event_messages" ("organization_id", "next_attempt_at")
        WHERE "delivered_at" IS NULL AND "abandoned_at" IS NULL
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_business_event_messages_aggregate"
        ON "business_event_messages" ("organization_id", "aggregate_type", "aggregate_id")
    `);
    await q.query(`
      CREATE TABLE IF NOT EXISTS "business_event_reactions" (
        "message_id" uuid NOT NULL,
        "reaction" varchar(200) NOT NULL,
        "organization_id" uuid NOT NULL,
        "reacted_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_business_event_reactions" PRIMARY KEY ("message_id", "reaction"),
        CONSTRAINT "FK_business_event_reactions_message" FOREIGN KEY ("message_id")
          REFERENCES "business_event_messages"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_business_event_reactions_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )
    `);
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;
    for (const table of ['business_event_messages', 'business_event_reactions']) {
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "${table}"`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})
      `);
      await q.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
            GRANT SELECT, INSERT, UPDATE, DELETE ON "${table}" TO virtex_app;
          END IF;
        END
        $$;
      `);
    }
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
    await q.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "business_event_reactions"`);
    await q.query(`DROP TABLE IF EXISTS "business_event_messages"`);
  }
}
