import { MigrationInterface, QueryRunner } from 'typeorm';
import { giveFunctionTo } from './support/give-function-to';

const TABLES = ['webhook_endpoints', 'integration_events', 'webhook_deliveries'] as const;

/**
 * Webhooks (audit 2026-12-18, R-16; ADR-0009, ADR-0017): the company's endpoints, the events they
 * asked for and each event's way to each of them.
 *
 *  - `virtex_publish_integration_event(company, type, data)` is the one way an event is written: in
 *    the caller's transaction, under the caller's row-level policies, and only when an endpoint
 *    listens. An endpoint that is stopped goes on collecting, so nothing is lost while its server is
 *    mended, until it has been disabled for as long as events are kept.
 *  - A document's standing with the authority is written in a dozen places, some of them for many
 *    documents at once, and all of them end in `fiscal_submission_transitions`. The event is
 *    published there, by the database, so that no path can change a standing without announcing it.
 *  - `virtex_due_webhook_deliveries` is the one read that spans companies: which deliveries are due,
 *    as identifiers and nothing else. It is owned by `virtex_webhook_dispatch`, a role nobody logs
 *    in as, the only one with a policy to read these tables across companies. Everything else about
 *    a delivery is read as its own company.
 */
export class Webhooks1790134200000 implements MigrationInterface {
  name = 'Webhooks1790134200000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    await q.query(`
      CREATE TABLE "webhook_endpoints" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "name" varchar(80) NOT NULL,
        "url" varchar(512) NOT NULL,
        "events" text[] NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'ACTIVE',
        "secret" text NOT NULL,
        "secret_hint" varchar(8) NOT NULL,
        "previous_secret" text NULL,
        "previous_secret_expires_at" timestamptz NULL,
        "failing_since" timestamptz NULL,
        "failure_notified_at" timestamptz NULL,
        "last_success_at" timestamptz NULL,
        "disabled_at" timestamptz NULL,
        "disabled_reason" varchar(16) NULL,
        "created_by_user_id" uuid NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_webhook_endpoints" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_webhook_endpoints_events" CHECK (cardinality("events") > 0),
        CONSTRAINT "CHK_webhook_endpoints_status" CHECK ("status" IN ('ACTIVE', 'PAUSED', 'DISABLED')),
        CONSTRAINT "CHK_webhook_endpoints_disabled" CHECK (("status" = 'DISABLED') = ("disabled_at" IS NOT NULL) AND ("disabled_at" IS NULL) = ("disabled_reason" IS NULL)),
        CONSTRAINT "CHK_webhook_endpoints_previous_secret" CHECK (("previous_secret" IS NULL) = ("previous_secret_expires_at" IS NULL)),
        CONSTRAINT "FK_webhook_endpoints_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "IDX_webhook_endpoints_organization" ON "webhook_endpoints" ("organization_id", "created_at")`);

    await q.query(`
      CREATE TABLE "integration_events" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "type" varchar(64) NOT NULL,
        "data" jsonb NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT "PK_integration_events" PRIMARY KEY ("id"),
        CONSTRAINT "FK_integration_events_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "IDX_integration_events_organization" ON "integration_events" ("organization_id", "created_at")`);

    await q.query(`
      CREATE TABLE "webhook_deliveries" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "organization_id" uuid NOT NULL,
        "endpoint_id" uuid NOT NULL,
        "event_id" uuid NOT NULL,
        "status" varchar(16) NOT NULL DEFAULT 'PENDING',
        "attempts" int NOT NULL DEFAULT 0,
        "next_attempt_at" timestamptz NULL DEFAULT now(),
        "log" jsonb NOT NULL DEFAULT '[]',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_webhook_deliveries" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_webhook_deliveries_status" CHECK ("status" IN ('PENDING', 'DELIVERED', 'FAILED')),
        CONSTRAINT "CHK_webhook_deliveries_due" CHECK (("status" = 'PENDING') = ("next_attempt_at" IS NOT NULL)),
        CONSTRAINT "FK_webhook_deliveries_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_webhook_deliveries_endpoint" FOREIGN KEY ("endpoint_id")
          REFERENCES "webhook_endpoints"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_webhook_deliveries_event" FOREIGN KEY ("event_id")
          REFERENCES "integration_events"("id") ON DELETE CASCADE
      )`);
    await q.query(`CREATE UNIQUE INDEX "UQ_webhook_deliveries_endpoint_event" ON "webhook_deliveries" ("endpoint_id", "event_id")`);
    await q.query(`CREATE INDEX "IDX_webhook_deliveries_due" ON "webhook_deliveries" ("endpoint_id", "next_attempt_at") WHERE "status" = 'PENDING'`);
    await q.query(`CREATE INDEX "IDX_webhook_deliveries_log" ON "webhook_deliveries" ("endpoint_id", "created_at", "id")`);
    await q.query(`CREATE INDEX "IDX_webhook_deliveries_event" ON "webhook_deliveries" ("event_id")`);

    for (const table of TABLES) {
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})`);
    }

    await q.query(`
      CREATE FUNCTION "virtex_publish_integration_event"(company uuid, event_type text, event_data jsonb) RETURNS void
      LANGUAGE sql SECURITY INVOKER SET search_path = public AS $$
        WITH listeners AS (
          SELECT "id" FROM "webhook_endpoints"
           WHERE "organization_id" = company AND event_type = ANY("events")
             AND ("disabled_at" IS NULL OR "disabled_at" > now() - interval '30 days')
        ), happened AS (
          INSERT INTO "integration_events" ("organization_id", "type", "data")
          SELECT company, event_type, event_data WHERE EXISTS (SELECT 1 FROM listeners)
          RETURNING "id"
        )
        INSERT INTO "webhook_deliveries" ("organization_id", "endpoint_id", "event_id")
        SELECT company, listeners."id", happened."id" FROM listeners, happened
      $$`);

    // The published words for each status, as `publicFiscalStatus` has them (a test compares both).
    await q.query(`
      CREATE FUNCTION "virtex_public_fiscal_status"(internal text) RETURNS text
      LANGUAGE sql IMMUTABLE AS $$
        SELECT CASE WHEN internal IN ('ERROR', 'UNKNOWN', 'NOT_CONFIGURED') THEN 'NEEDS_ATTENTION' ELSE internal END
      $$`);
    await q.query(`
      CREATE FUNCTION "virtex_announce_fiscal_status"() RETURNS trigger
      LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
      DECLARE
        before_status text := virtex_public_fiscal_status(NEW."from_status");
        now_status text := virtex_public_fiscal_status(NEW."to_status");
        document record;
      BEGIN
        IF NEW."from_status" IS NULL OR before_status = now_status THEN RETURN NULL; END IF;
        IF NOT EXISTS (SELECT 1 FROM "webhook_endpoints"
                        WHERE "organization_id" = NEW."organization_id" AND 'invoice.fiscal_status_changed' = ANY("events")) THEN
          RETURN NULL;
        END IF;
        SELECT i."id", i."invoiceNumber" AS number, i."external_reference", s."fiscal_number", s."tracking_id", s."messages"
          INTO document
          FROM "fiscal_submissions" s JOIN "invoices" i ON i."id" = s."invoice_id"
         WHERE s."id" = NEW."submission_id" AND s."replaces_fiscal_number" IS NULL;
        IF FOUND THEN
          PERFORM virtex_publish_integration_event(NEW."organization_id", 'invoice.fiscal_status_changed', jsonb_build_object(
            'invoiceId', document."id",
            'number', document.number,
            'fiscalNumber', document."fiscal_number",
            'externalReference', document."external_reference",
            'status', now_status,
            'previousStatus', before_status,
            'trackingId', document."tracking_id",
            'authorityMessages', COALESCE(document."messages", '[]'::jsonb)));
        END IF;
        RETURN NULL;
      END
      $$`);
    await q.query(`
      CREATE TRIGGER "trg_fiscal_submission_transitions_announce" AFTER INSERT ON "fiscal_submission_transitions"
        FOR EACH ROW EXECUTE FUNCTION "virtex_announce_fiscal_status"()`);

    await q.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_webhook_dispatch') THEN
          CREATE ROLE virtex_webhook_dispatch NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$;`);
    await q.query(`GRANT USAGE ON SCHEMA public TO virtex_webhook_dispatch`);
    await q.query(`GRANT SELECT ("id", "status", "failing_since") ON "webhook_endpoints" TO virtex_webhook_dispatch`);
    await q.query(`GRANT SELECT ("id", "organization_id", "endpoint_id", "status", "next_attempt_at") ON "webhook_deliveries" TO virtex_webhook_dispatch`);
    for (const table of ['webhook_endpoints', 'webhook_deliveries']) {
      await q.query(`CREATE POLICY webhook_dispatch ON "${table}" FOR SELECT TO virtex_webhook_dispatch USING (true)`);
    }
    // A few of each endpoint, the longest due first, so that one with a long queue does not hold
    // back the rest; and one at a time of an endpoint that is not answering, until it does.
    await q.query(`
      CREATE FUNCTION "virtex_due_webhook_deliveries"(at_most int, per_endpoint int, except_companies uuid[])
      RETURNS TABLE (organization_id uuid, delivery_id uuid)
      LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
        SELECT due."organization_id", due."id"
          FROM "webhook_endpoints" e
         CROSS JOIN LATERAL (
           SELECT d."organization_id", d."id", d."next_attempt_at"
             FROM "webhook_deliveries" d
            WHERE d."endpoint_id" = e."id" AND d."status" = 'PENDING' AND d."next_attempt_at" <= now()
              AND d."organization_id" <> ALL (except_companies)
            ORDER BY d."next_attempt_at"
            LIMIT CASE WHEN e."failing_since" IS NULL THEN per_endpoint ELSE 1 END
         ) due
         WHERE e."status" = 'ACTIVE'
         ORDER BY due."next_attempt_at"
         LIMIT at_most
      $$`);
    await q.query(`REVOKE ALL ON FUNCTION "virtex_due_webhook_deliveries"(int, int, uuid[]) FROM PUBLIC`);

    // An event is never changed, so nobody may.
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          REVOKE ALL ON "webhook_endpoints", "integration_events", "webhook_deliveries" FROM virtex_app;
          GRANT SELECT, INSERT, UPDATE, DELETE ON "webhook_endpoints", "webhook_deliveries" TO virtex_app;
          GRANT SELECT, INSERT, DELETE ON "integration_events" TO virtex_app;
          GRANT EXECUTE ON FUNCTION "virtex_due_webhook_deliveries"(int, int, uuid[]) TO virtex_app;
        END IF;
      END
      $$;`);
    await giveFunctionTo(q, '"virtex_due_webhook_deliveries"(int, int, uuid[])', 'virtex_webhook_dispatch');
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER "trg_fiscal_submission_transitions_announce" ON "fiscal_submission_transitions"`);
    await q.query(`DROP FUNCTION "virtex_announce_fiscal_status"()`);
    await q.query(`DROP FUNCTION "virtex_public_fiscal_status"(text)`);
    await q.query(`DROP FUNCTION "virtex_publish_integration_event"(uuid, text, jsonb)`);
    await q.query(`DROP FUNCTION "virtex_due_webhook_deliveries"(int, int, uuid[])`);
    // The role stays: dropping one that may hold grants elsewhere fails, and without the function it can do nothing.
    for (const table of [...TABLES].reverse()) await q.query(`DROP TABLE "${table}"`);
  }
}
