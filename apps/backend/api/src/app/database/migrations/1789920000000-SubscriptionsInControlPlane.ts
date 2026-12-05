import { MigrationInterface, QueryRunner } from 'typeorm';

/** The seven columns of `organizations` that describe its subscription, derived from here on. */
const DERIVED = [
  'plan_id',
  'subscription_status',
  'subscription_period_start',
  'subscription_period_end',
  'grace_period_end',
  'external_customer_id',
  'external_subscription_id',
] as const;

const NEW_DERIVED = DERIVED.map((c) => `NEW."${c}"`).join(', ');

/**
 * Subscriptions and their enablement per company, in the control plane (M4 of
 * docs/arquitectura/02 §8; entrega 1.4b).
 *
 * ## What was wrong
 *
 * The subscription lived on the company: `organizations.plan_id` and six columns of status, period,
 * dunning window and the provider's ids. A group billed through its parent copied them onto every
 * subsidiary and kept the copies in step by updating every row that carried the provider's id — one
 * contract, N copies of it. Nothing said a provider's subscription or customer belonged to ONE
 * customer of ours: companies of unrelated customers carrying the same reference were all updated
 * by its webhook, and all opened its billing portal. The model the platform needs (ADR-0005) is
 * the other way round: the ORGANIZATION contracts a product with a plan, and ENABLES it for the
 * companies it wants.
 *
 * ## What this does
 *
 * - `saas_plans.product_code`: every plan is a plan of a product (the three that exist, of `erp`).
 * - `control_plane.subscriptions`: organization × product × plan, with status, period, dunning
 *   window and the provider's ids. The plan must be one of the subscription's product (a composite
 *   key says so); a provider's subscription bills one subscription (unique), and a provider's
 *   customer pays for one organization (checked at commit).
 * - `control_plane.product_enablements`: which subscription each company works under, one per
 *   product. A company is enabled only under a subscription of its own organization, checked at
 *   commit so that the move procedure can carry both across in one transaction.
 * - The existing companies, with exactly the rights they have (`verify:tenancy-migration`):
 *   - the companies of one customer that carry the same provider subscription are one contract
 *     with one subscription, as they always were at the provider. Their copies agree on plan,
 *     status, period and customer, because every path that wrote one wrote them all; one that does
 *     not is a copy edited by hand, and the migration stops and names it rather than guess which
 *     copy is the contract. Of the dunning window it keeps the earliest end — the copies differ by
 *     the milliseconds between their writes, and the earliest never extends anybody's grace — and
 *     of the period start, the earliest, which nothing reads;
 *   - a company without a provider subscription has one of its own, so a later change to one never
 *     reaches another;
 *   - a provider reference carried by companies of MORE THAN ONE customer belongs to none of them.
 *     It is not kept (a warning in the server log names it): their rights stay exactly as they are,
 *     and the provider's next word on it changes nobody's until an operator says whose it is.
 * - The seven columns of `organizations` become DERIVED: the database recomputes them from the
 *   company's `erp` enablement whenever it or its subscription changes, and refuses any other write
 *   to them. Every reader keeps working unchanged until it reads the control plane directly (M5);
 *   then they go (M6).
 */
export class SubscriptionsInControlPlane1789920000000 implements MigrationInterface {
  name = 'SubscriptionsInControlPlane1789920000000';

  public async up(q: QueryRunner): Promise<void> {
    // ── Every plan is a plan of a product ────────────────────────────────────────────────────
    await q.query(`ALTER TABLE "saas_plans" ADD COLUMN "product_code" character varying(40) NOT NULL DEFAULT 'erp'`);
    await q.query(`
      ALTER TABLE "saas_plans" ADD CONSTRAINT "FK_saas_plans_product"
        FOREIGN KEY ("product_code") REFERENCES "control_plane"."products"("code") ON DELETE RESTRICT`);
    await q.query(`ALTER TABLE "saas_plans" ADD CONSTRAINT "UQ_saas_plans_id_product" UNIQUE ("id", "product_code")`);

    // ── What an organization contracts ───────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "control_plane"."subscriptions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "subscriber_organization_id" uuid NOT NULL,
        "product_code" character varying(40) NOT NULL,
        "plan_id" uuid,
        "status" character varying(32),
        "period_start" TIMESTAMP WITH TIME ZONE,
        "period_end" TIMESTAMP WITH TIME ZONE,
        "grace_period_end" TIMESTAMP WITH TIME ZONE,
        "external_customer_id" character varying,
        "external_subscription_id" character varying,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_control_plane_subscriptions" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_control_plane_subscriptions_id_product" UNIQUE ("id", "product_code"),
        CONSTRAINT "FK_control_plane_subscriptions_organization" FOREIGN KEY ("subscriber_organization_id")
          REFERENCES "control_plane"."subscriber_organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_control_plane_subscriptions_product" FOREIGN KEY ("product_code")
          REFERENCES "control_plane"."products"("code") ON DELETE RESTRICT,
        CONSTRAINT "FK_control_plane_subscriptions_plan" FOREIGN KEY ("plan_id", "product_code")
          REFERENCES "saas_plans"("id", "product_code") ON DELETE RESTRICT
      )`);
    await q.query(`CREATE INDEX "IDX_control_plane_subscriptions_organization" ON "control_plane"."subscriptions" ("subscriber_organization_id")`);
    // A provider's subscription is one contract: its webhook updates exactly one subscription.
    await q.query(`
      CREATE UNIQUE INDEX "UQ_control_plane_subscriptions_external" ON "control_plane"."subscriptions" ("external_subscription_id")
        WHERE "external_subscription_id" IS NOT NULL`);
    await q.query(`
      CREATE INDEX "IDX_control_plane_subscriptions_customer" ON "control_plane"."subscriptions" ("external_customer_id")
        WHERE "external_customer_id" IS NOT NULL`);

    // ── Which subscription each company works under ──────────────────────────────────────────
    await q.query(`
      CREATE TABLE "control_plane"."product_enablements" (
        "legal_entity_id" uuid NOT NULL,
        "product_code" character varying(40) NOT NULL,
        "subscription_id" uuid NOT NULL,
        "enabled_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_control_plane_product_enablements" PRIMARY KEY ("legal_entity_id", "product_code"),
        CONSTRAINT "FK_control_plane_product_enablements_legal_entity" FOREIGN KEY ("legal_entity_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_control_plane_product_enablements_subscription" FOREIGN KEY ("subscription_id", "product_code")
          REFERENCES "control_plane"."subscriptions"("id", "product_code") ON DELETE CASCADE
      )`);
    await q.query(`CREATE INDEX "IDX_control_plane_product_enablements_subscription" ON "control_plane"."product_enablements" ("subscription_id")`);

    // ── The existing companies, with exactly the rights they have ────────────────────────────
    await q.query(`
      CREATE TEMP TABLE "cp_billing" AS
      SELECT o."id" AS "legal_entity_id", t."subscriber_organization_id",
             o."plan_id", o."subscription_status", o."subscription_period_start", o."subscription_period_end",
             o."grace_period_end", o."external_customer_id", o."external_subscription_id"
        FROM "organizations" o
        JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
       WHERE o."plan_id" IS NOT NULL OR o."subscription_status" IS NOT NULL OR o."subscription_period_start" IS NOT NULL
          OR o."subscription_period_end" IS NOT NULL OR o."grace_period_end" IS NOT NULL
          OR o."external_customer_id" IS NOT NULL OR o."external_subscription_id" IS NOT NULL`);

    // A provider reference carried by companies of more than one customer belongs to none of them.
    await q.query(`
      CREATE TEMP TABLE "cp_detached" AS
      SELECT 'subscription'::text AS "kind", "external_subscription_id" AS "reference"
        FROM "cp_billing" WHERE "external_subscription_id" IS NOT NULL
       GROUP BY "external_subscription_id" HAVING count(DISTINCT "subscriber_organization_id") > 1
      UNION ALL
      SELECT 'customer'::text, "external_customer_id"
        FROM "cp_billing" WHERE "external_customer_id" IS NOT NULL
       GROUP BY "external_customer_id" HAVING count(DISTINCT "subscriber_organization_id") > 1`);
    await q.query(`
      UPDATE "cp_billing" SET "external_subscription_id" = NULL
       WHERE "external_subscription_id" IN (SELECT "reference" FROM "cp_detached" WHERE "kind" = 'subscription')`);
    await q.query(`
      UPDATE "cp_billing" SET "external_customer_id" = NULL
       WHERE "external_customer_id" IN (SELECT "reference" FROM "cp_detached" WHERE "kind" = 'customer')`);
    await q.query(`
      DO $$
      DECLARE
        detached integer;
        named text;
      BEGIN
        SELECT count(*), string_agg("kind" || ' ' || "reference", ', ' ORDER BY "kind", "reference")
          INTO detached, named FROM "cp_detached";
        IF detached > 0 THEN
          RAISE WARNING 'SubscriptionsInControlPlane: % provider reference(s) carried by companies of more than one customer were not kept, and those companies keep their rights: %', detached, named;
        END IF;
      END
      $$`);

    // One contract per provider subscription of a customer; a company without one, a contract of its own.
    await q.query(`
      CREATE TEMP TABLE "cp_contracts" AS
      SELECT CASE WHEN "external_subscription_id" IS NULL THEN "legal_entity_id"::text
                  ELSE ROW("subscriber_organization_id", "external_subscription_id")::text END AS "contract_key",
             *
        FROM "cp_billing"`);
    // ROW(…)::text keeps every position, NULLs included: two different tuples never compare equal.
    await q.query(`
      DO $$
      DECLARE
        diverging text;
      BEGIN
        SELECT string_agg(DISTINCT d."external_subscription_id", ', ') INTO diverging
          FROM (SELECT c."external_subscription_id"
                  FROM "cp_contracts" c
                 WHERE c."external_subscription_id" IS NOT NULL
                 GROUP BY c."contract_key", c."external_subscription_id"
                HAVING count(DISTINCT ROW(c."plan_id", c."subscription_status", c."subscription_period_end",
                                          c."external_customer_id", c."grace_period_end" IS NULL)::text) > 1) d;
        IF diverging IS NOT NULL THEN
          RAISE EXCEPTION 'SubscriptionsInControlPlane: the companies billed by provider subscription(s) % disagree on its plan, status, period, customer or dunning window. They are copies of one contract: make them agree with the payment provider, then run the migration again.', diverging
            USING ERRCODE = 'check_violation';
        END IF;
      END
      $$`);
    await q.query(`
      CREATE TEMP TABLE "cp_contract_terms" AS
      SELECT "contract_key", gen_random_uuid() AS "subscription_id",
             (array_agg("subscriber_organization_id"))[1] AS "subscriber_organization_id",
             (array_agg("plan_id"))[1] AS "plan_id",
             (array_agg("subscription_status"))[1] AS "status",
             min("subscription_period_start") AS "period_start",
             (array_agg("subscription_period_end"))[1] AS "period_end",
             min("grace_period_end") AS "grace_period_end",
             (array_agg("external_customer_id"))[1] AS "external_customer_id",
             (array_agg("external_subscription_id"))[1] AS "external_subscription_id"
        FROM "cp_contracts"
       GROUP BY "contract_key"`);
    await q.query(`
      INSERT INTO "control_plane"."subscriptions"
        ("id", "subscriber_organization_id", "product_code", "plan_id", "status", "period_start", "period_end",
         "grace_period_end", "external_customer_id", "external_subscription_id")
      SELECT "subscription_id", "subscriber_organization_id", 'erp', "plan_id", "status", "period_start", "period_end",
             "grace_period_end", "external_customer_id", "external_subscription_id"
        FROM "cp_contract_terms"`);
    await q.query(`
      INSERT INTO "control_plane"."product_enablements" ("legal_entity_id", "product_code", "subscription_id")
      SELECT c."legal_entity_id", 'erp', t."subscription_id"
        FROM "cp_contracts" c JOIN "cp_contract_terms" t ON t."contract_key" = c."contract_key"`);
    for (const table of ['cp_contract_terms', 'cp_contracts', 'cp_detached', 'cp_billing']) {
      await q.query(`DROP TABLE "${table}"`);
    }

    // ── A company works only under a subscription of its own organization ────────────────────
    // Checked at commit: the move procedure carries a company and its subscription across in one
    // transaction, and in between one of them is already on the other side. Only the row's KEY is
    // taken from the event: by commit the row may have changed again, and what is checked is the
    // directory as it is then.
    await q.query(`
      CREATE FUNCTION "control_plane"."check_enablement_owner"() RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        wrong record;
      BEGIN
        -- One query per table: a field of NEW that the table does not have cannot be named at all.
        IF TG_TABLE_NAME = 'product_enablements' THEN
          SELECT e."legal_entity_id", e."product_code" INTO wrong
            FROM "control_plane"."product_enablements" e
            JOIN "control_plane"."subscriptions" s ON s."id" = e."subscription_id"
            JOIN "public"."organizations" o ON o."id" = e."legal_entity_id"
            JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
           WHERE e."legal_entity_id" = NEW."legal_entity_id" AND t."subscriber_organization_id" <> s."subscriber_organization_id"
           LIMIT 1;
        ELSIF TG_TABLE_NAME = 'subscriptions' THEN
          SELECT e."legal_entity_id", e."product_code" INTO wrong
            FROM "control_plane"."product_enablements" e
            JOIN "control_plane"."subscriptions" s ON s."id" = e."subscription_id"
            JOIN "public"."organizations" o ON o."id" = e."legal_entity_id"
            JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
           WHERE e."subscription_id" = NEW."id" AND t."subscriber_organization_id" <> s."subscriber_organization_id"
           LIMIT 1;
        ELSE
          SELECT e."legal_entity_id", e."product_code" INTO wrong
            FROM "control_plane"."product_enablements" e
            JOIN "control_plane"."subscriptions" s ON s."id" = e."subscription_id"
            JOIN "public"."organizations" o ON o."id" = e."legal_entity_id"
            JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
           WHERE e."legal_entity_id" = NEW."id" AND t."subscriber_organization_id" <> s."subscriber_organization_id"
           LIMIT 1;
        END IF;
        IF FOUND THEN
          RAISE EXCEPTION 'Legal entity % works under a % subscription of another organization.', wrong."legal_entity_id", wrong."product_code"
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NULL;
      END
      $$`);
    await q.query(`
      CREATE CONSTRAINT TRIGGER "trg_product_enablements_owner" AFTER INSERT OR UPDATE ON "control_plane"."product_enablements"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "control_plane"."check_enablement_owner"()`);
    await q.query(`
      CREATE CONSTRAINT TRIGGER "trg_subscriptions_owner" AFTER UPDATE OF "subscriber_organization_id" ON "control_plane"."subscriptions"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "control_plane"."check_enablement_owner"()`);
    await q.query(`
      CREATE CONSTRAINT TRIGGER "trg_organizations_enablement_owner" AFTER UPDATE OF "tenant_id" ON "organizations"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "control_plane"."check_enablement_owner"()`);

    // ── A provider's customer pays for one organization ──────────────────────────────────────
    // Its card, its invoices and its portal are that organization's: carried by a subscription of
    // another one, opening "my billing" there showed them to a customer who is not theirs.
    await q.query(`
      CREATE FUNCTION "control_plane"."check_provider_customer_owner"() RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        current record;
      BEGIN
        SELECT s."external_customer_id", s."subscriber_organization_id" INTO current
          FROM "control_plane"."subscriptions" s WHERE s."id" = NEW."id";
        IF NOT FOUND OR current."external_customer_id" IS NULL THEN
          RETURN NULL;
        END IF;
        IF EXISTS (SELECT 1 FROM "control_plane"."subscriptions" s
                    WHERE s."external_customer_id" = current."external_customer_id"
                      AND s."subscriber_organization_id" <> current."subscriber_organization_id") THEN
          RAISE EXCEPTION 'The payment provider''s customer % already pays for another organization.', current."external_customer_id"
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NULL;
      END
      $$`);
    await q.query(`
      CREATE CONSTRAINT TRIGGER "trg_subscriptions_provider_customer" AFTER INSERT OR UPDATE OF "external_customer_id", "subscriber_organization_id"
        ON "control_plane"."subscriptions"
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "control_plane"."check_provider_customer_owner"()`);

    // ── The seven columns of `organizations`, derived ────────────────────────────────────────
    await q.query(`
      CREATE FUNCTION "control_plane"."derive_legal_entity_subscription"(entity uuid) RETURNS void
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        s record;
      BEGIN
        SELECT sub."plan_id", sub."status", sub."period_start", sub."period_end", sub."grace_period_end",
               sub."external_customer_id", sub."external_subscription_id"
          INTO s
          FROM "control_plane"."product_enablements" e
          JOIN "control_plane"."subscriptions" sub ON sub."id" = e."subscription_id"
         WHERE e."legal_entity_id" = entity AND e."product_code" = 'erp';
        PERFORM set_config('app.subscription_sync', 'on', true);
        UPDATE "public"."organizations" o
           SET "plan_id" = s."plan_id", "subscription_status" = s."status",
               "subscription_period_start" = s."period_start", "subscription_period_end" = s."period_end",
               "grace_period_end" = s."grace_period_end", "external_customer_id" = s."external_customer_id",
               "external_subscription_id" = s."external_subscription_id"
         WHERE o."id" = entity
           AND ROW(o."plan_id", o."subscription_status", o."subscription_period_start", o."subscription_period_end",
                   o."grace_period_end", o."external_customer_id", o."external_subscription_id")
               IS DISTINCT FROM ROW(s."plan_id", s."status", s."period_start", s."period_end",
                   s."grace_period_end", s."external_customer_id", s."external_subscription_id");
        PERFORM set_config('app.subscription_sync', 'off', true);
      END
      $$`);
    await q.query(`
      CREATE FUNCTION "control_plane"."derive_on_enablement"() RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF TG_OP IN ('UPDATE', 'DELETE') AND OLD."product_code" = 'erp' THEN
          PERFORM "control_plane"."derive_legal_entity_subscription"(OLD."legal_entity_id");
        END IF;
        IF TG_OP IN ('INSERT', 'UPDATE') AND NEW."product_code" = 'erp' THEN
          PERFORM "control_plane"."derive_legal_entity_subscription"(NEW."legal_entity_id");
        END IF;
        RETURN NULL;
      END
      $$`);
    await q.query(`
      CREATE TRIGGER "trg_product_enablements_derive" AFTER INSERT OR UPDATE OR DELETE ON "control_plane"."product_enablements"
        FOR EACH ROW EXECUTE FUNCTION "control_plane"."derive_on_enablement"()`);
    await q.query(`
      CREATE FUNCTION "control_plane"."derive_on_subscription"() RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        entity uuid;
      BEGIN
        FOR entity IN
          SELECT e."legal_entity_id" FROM "control_plane"."product_enablements" e
           WHERE e."subscription_id" = NEW."id" AND e."product_code" = 'erp'
        LOOP
          PERFORM "control_plane"."derive_legal_entity_subscription"(entity);
        END LOOP;
        RETURN NULL;
      END
      $$`);
    await q.query(`
      CREATE TRIGGER "trg_subscriptions_derive" AFTER UPDATE ON "control_plane"."subscriptions"
        FOR EACH ROW EXECUTE FUNCTION "control_plane"."derive_on_subscription"()`);

    // And nothing else writes them.
    await q.query(`
      CREATE FUNCTION "control_plane"."keep_subscription_derived"() RETURNS trigger
      LANGUAGE plpgsql
      SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF current_setting('app.subscription_sync', true) IS NOT DISTINCT FROM 'on' THEN
          RETURN NEW;
        END IF;
        IF TG_OP = 'INSERT' THEN
          IF ROW(${NEW_DERIVED}) IS DISTINCT FROM ROW(${DERIVED.map(() => 'NULL').join(', ')}) THEN
            RAISE EXCEPTION 'The subscription of a legal entity is recorded in the control plane, not on the company (organization %).', NEW."id"
              USING ERRCODE = 'check_violation';
          END IF;
        ELSIF ROW(${NEW_DERIVED}) IS DISTINCT FROM ROW(${DERIVED.map((c) => `OLD."${c}"`).join(', ')}) THEN
          RAISE EXCEPTION 'The subscription of a legal entity is recorded in the control plane, not on the company (organization %).', NEW."id"
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END
      $$`);
    await q.query(`
      CREATE TRIGGER "trg_organizations_keep_subscription_derived" BEFORE INSERT OR UPDATE OF ${DERIVED.map((c) => `"${c}"`).join(', ')}
        ON "organizations" FOR EACH ROW EXECUTE FUNCTION "control_plane"."keep_subscription_derived"()`);

    // ── The companies' columns, derived from what was just recorded ──────────────────────────
    // The backfill wrote the control plane before the derivation existed. Deriving every enabled
    // company now leaves the columns exactly as they were, except for a provider reference that
    // was not kept: no company keeps a reference the control plane does not have.
    await q.query(`SELECT set_config('app.subscription_sync', 'on', true)`);
    await q.query(`
      UPDATE "organizations" o
         SET "plan_id" = s."plan_id", "subscription_status" = s."status",
             "subscription_period_start" = s."period_start", "subscription_period_end" = s."period_end",
             "grace_period_end" = s."grace_period_end", "external_customer_id" = s."external_customer_id",
             "external_subscription_id" = s."external_subscription_id"
        FROM "control_plane"."product_enablements" e
        JOIN "control_plane"."subscriptions" s ON s."id" = e."subscription_id"
       WHERE e."legal_entity_id" = o."id" AND e."product_code" = 'erp'
         AND ROW(o."plan_id", o."subscription_status", o."subscription_period_start", o."subscription_period_end",
                 o."grace_period_end", o."external_customer_id", o."external_subscription_id")
             IS DISTINCT FROM ROW(s."plan_id", s."status", s."period_start", s."period_end",
                 s."grace_period_end", s."external_customer_id", s."external_subscription_id")`);
    await q.query(`SELECT set_config('app.subscription_sync', 'off', true)`);

    // ── The application's role ───────────────────────────────────────────────────────────────
    // A subscription is never deleted by the application: it ends (its status says how), and goes
    // only with its organization.
    await q.query(`GRANT SELECT, INSERT, UPDATE ON "control_plane"."subscriptions" TO virtex_app`);
    await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON "control_plane"."product_enablements" TO virtex_app`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // The columns of `organizations` keep the values they were derived to: reverting changes no
    // company's rights. A provider reference that `up` did not keep — carried by companies of more
    // than one customer — is not restored either: putting it back would make one provider's word
    // change two customers' rights again.
    await q.query(`DROP TRIGGER IF EXISTS "trg_organizations_keep_subscription_derived" ON "organizations"`);
    await q.query(`DROP TRIGGER IF EXISTS "trg_organizations_enablement_owner" ON "organizations"`);
    await q.query(`DROP FUNCTION IF EXISTS "control_plane"."keep_subscription_derived"()`);
    await q.query(`DROP TABLE IF EXISTS "control_plane"."product_enablements"`);
    await q.query(`DROP TABLE IF EXISTS "control_plane"."subscriptions"`);
    await q.query(`DROP FUNCTION IF EXISTS "control_plane"."derive_on_subscription"()`);
    await q.query(`DROP FUNCTION IF EXISTS "control_plane"."derive_on_enablement"()`);
    await q.query(`DROP FUNCTION IF EXISTS "control_plane"."derive_legal_entity_subscription"(uuid)`);
    await q.query(`DROP FUNCTION IF EXISTS "control_plane"."check_provider_customer_owner"()`);
    await q.query(`DROP FUNCTION IF EXISTS "control_plane"."check_enablement_owner"()`);
    await q.query(`ALTER TABLE "saas_plans" DROP CONSTRAINT IF EXISTS "UQ_saas_plans_id_product"`);
    await q.query(`ALTER TABLE "saas_plans" DROP CONSTRAINT IF EXISTS "FK_saas_plans_product"`);
    await q.query(`ALTER TABLE "saas_plans" DROP COLUMN IF EXISTS "product_code"`);
  }
}
