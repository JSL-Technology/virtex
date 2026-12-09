import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Organization → Tenant → Legal Entity → Branch: the control plane's half (ADR-0005, steps M1–M3 of
 * docs/arquitectura/02-tenencia-y-datos.md §8).
 *
 * Until now a company was at once the customer who contracts VIRTEX, the boundary its data is
 * isolated by and the legal entity that trades: `organizations` held the legal name and the tax
 * profile, the subscription, and the id every row-level policy compares against. A group of several
 * companies had no account above them, and nothing could place part of a customer in dedicated
 * infrastructure or another region.
 *
 * ## What this adds, and what it leaves exactly as it was
 *
 * In a schema of its own — `control_plane`, which becomes the global control plane's database when
 * VIRTEX runs in cells (ADR-0011) — the customer (`subscriber_organizations`), where its data lives
 * (`tenants`, each in a `cell`), and who administers it (`organization_members`). Every legal entity
 * is placed in one tenant (`organizations.tenant_id`).
 *
 * **No row-level policy, role, membership or grant on `public` changes.** Rows keep being isolated by
 * `organization_id`, the legal entity: finer than a tenant, so two tenants are isolated from each
 * other by construction. `verify:tenancy-migration` proves it on a database with companies, groups
 * and people: the authorization of every person in every company is the same before this, after it
 * and after reverting it.
 *
 * M1 to M3 ship as one migration because they ship together: split, there would be a committed
 * moment in which companies exist without a tenant, and nothing would be gained — nothing is
 * removed here, so there is nothing to contract later.
 *
 * ## The existing companies
 *
 * One organization and one pool tenant per group — the companies `organization_subsidiaries` joins
 * while control lasts, as one connected component — and per company on its own. The organization
 * is named after the group's top company. Its owners are the people who administer EVERY company of
 * the group, and only those: being an owner of the organization must not let anyone administer a
 * company they could not before. Membership of the organization grants no access to any company's
 * data; that stays `user_organizations` and the roles.
 *
 * ## From now on, kept by the database for every path
 *
 * - A company inserted without a tenant becomes a customer of its own, in a pool tenant of an active
 *   cell with room (`place_new_legal_entity`). Signup, a fixture, an import: every path keeps the
 *   invariant without having to know about it, as `organizations_ensure_slug` does for the slug. A
 *   subsidiary is created in its parent's tenant by saying so, and only an open tenant takes one.
 * - A company changes tenant only through the move procedure, which says so in its transaction
 *   (`app.tenant_move`), and only within its cell: an UPDATE moves no data, so between cells it
 *   would leave the rows behind (`keep_tenant_of_legal_entity`). An ordinary update is refused.
 * - A tenant left without companies — the last one deleted, or moved away — is removed, and so is a
 *   customer left without tenants (`release_emptied_tenant`). Deleting a company is how an erasure
 *   request is honoured, and the customer's name, copied from it, must not outlive it.
 *
 * The functions that write the directory run as its owner (`SECURITY DEFINER`, with a fixed
 * `search_path`), so `virtex_app` reads the directory and keeps its members but cannot create,
 * close or delete a tenant or a customer by itself.
 */
export class ControlPlaneTenancy1789900000000 implements MigrationInterface {
  name = 'ControlPlaneTenancy1789900000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE SCHEMA IF NOT EXISTS "control_plane"`);

    // ── Where tenants live ───────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "control_plane"."cells" (
        "code" character varying(40) NOT NULL,
        "region" character varying(40) NOT NULL,
        "isolation_tier" character varying(10) NOT NULL,
        "status" character varying(12) NOT NULL DEFAULT 'ACTIVE',
        "max_tenants" integer,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_control_plane_cells" PRIMARY KEY ("code"),
        CONSTRAINT "CHK_control_plane_cells_code" CHECK ("code" ~ '^[a-z0-9][a-z0-9-]*$'),
        CONSTRAINT "CHK_control_plane_cells_tier" CHECK ("isolation_tier" IN ('POOL', 'BRIDGE', 'SILO')),
        CONSTRAINT "CHK_control_plane_cells_status" CHECK ("status" IN ('ACTIVE', 'DRAINING', 'CLOSED')),
        CONSTRAINT "CHK_control_plane_cells_capacity" CHECK ("max_tenants" IS NULL OR "max_tenants" > 0)
      )`);
    // The one deployment there is today: a pool, in the region this database serves.
    await q.query(`INSERT INTO "control_plane"."cells" ("code", "region", "isolation_tier") VALUES ('primary', 'primary', 'POOL')`);

    // ── The customer ─────────────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "control_plane"."subscriber_organizations" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "name" character varying(255) NOT NULL,
        "status" character varying(12) NOT NULL DEFAULT 'ACTIVE',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_control_plane_subscriber_organizations" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_control_plane_subscriber_organizations_status" CHECK ("status" IN ('ACTIVE', 'SUSPENDED', 'CLOSED'))
      )`);

    // ── Where its data lives ─────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "control_plane"."tenants" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "subscriber_organization_id" uuid NOT NULL,
        "cell_code" character varying(40) NOT NULL,
        "residency_country" character(2),
        "status" character varying(12) NOT NULL DEFAULT 'ACTIVE',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_control_plane_tenants" PRIMARY KEY ("id"),
        CONSTRAINT "FK_control_plane_tenants_organization" FOREIGN KEY ("subscriber_organization_id")
          REFERENCES "control_plane"."subscriber_organizations"("id") ON DELETE RESTRICT,
        CONSTRAINT "FK_control_plane_tenants_cell" FOREIGN KEY ("cell_code")
          REFERENCES "control_plane"."cells"("code") ON DELETE RESTRICT,
        CONSTRAINT "CHK_control_plane_tenants_status" CHECK ("status" IN ('ACTIVE', 'SUSPENDED', 'MOVING', 'CLOSED')),
        CONSTRAINT "CHK_control_plane_tenants_residency" CHECK ("residency_country" IS NULL OR "residency_country" ~ '^[A-Z]{2}$')
      )`);
    await q.query(`CREATE INDEX "IDX_control_plane_tenants_organization" ON "control_plane"."tenants" ("subscriber_organization_id")`);

    // ── Who administers it ───────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "control_plane"."organization_members" (
        "subscriber_organization_id" uuid NOT NULL,
        "user_id" uuid NOT NULL,
        "role" character varying(12) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_control_plane_organization_members" PRIMARY KEY ("subscriber_organization_id", "user_id"),
        CONSTRAINT "FK_control_plane_organization_members_organization" FOREIGN KEY ("subscriber_organization_id")
          REFERENCES "control_plane"."subscriber_organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_control_plane_organization_members_user" FOREIGN KEY ("user_id")
          REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_control_plane_organization_members_role" CHECK ("role" IN ('OWNER', 'ADMIN', 'BILLING', 'MEMBER'))
      )`);
    await q.query(`CREATE INDEX "IDX_control_plane_organization_members_user" ON "control_plane"."organization_members" ("user_id")`);

    // ── Every legal entity in one tenant ─────────────────────────────────────────────────────
    await q.query(`ALTER TABLE "organizations" ADD COLUMN "tenant_id" uuid`);

    // The groups: companies joined by `organization_subsidiaries` while control lasts, as one
    // connected component, whatever its shape. Each component's id is the smallest company id in it.
    // A temporary table dropped at the end rather than ON COMMIT DROP, so the backfill does not
    // depend on how the runner wraps the migration in a transaction.
    await q.query(`
      CREATE TEMP TABLE "cp_components" AS
      WITH RECURSIVE "edges" ("a", "b") AS (
        SELECT "parent_organization_id", "subsidiary_organization_id" FROM "organization_subsidiaries"
         WHERE "control_ended_on" IS NULL OR "control_ended_on" > CURRENT_DATE
        UNION
        SELECT "subsidiary_organization_id", "parent_organization_id" FROM "organization_subsidiaries"
         WHERE "control_ended_on" IS NULL OR "control_ended_on" > CURRENT_DATE
      ), "reach" ("origin", "member") AS (
        SELECT "id", "id" FROM "organizations"
        UNION
        SELECT r."origin", e."b" FROM "reach" r JOIN "edges" e ON e."a" = r."member"
      )
      SELECT "member" AS "organization_id", min("origin"::text)::uuid AS "component"
        FROM "reach"
       GROUP BY "member"`);

    // One customer and one tenant per component, named after its top company: the one nothing
    // controls, else the oldest.
    await q.query(`
      CREATE TEMP TABLE "cp_groups" AS
      SELECT g."component", gen_random_uuid() AS "subscriber_id", gen_random_uuid() AS "tenant_id",
             (SELECT o."legal_name"
                FROM "organizations" o
                JOIN "cp_components" m ON m."organization_id" = o."id" AND m."component" = g."component"
               ORDER BY EXISTS (
                          SELECT 1 FROM "organization_subsidiaries" s
                           WHERE s."subsidiary_organization_id" = o."id"
                             AND (s."control_ended_on" IS NULL OR s."control_ended_on" > CURRENT_DATE)
                        ),
                        o."created_at", o."id"
               LIMIT 1) AS "name"
        FROM (SELECT DISTINCT "component" FROM "cp_components") g`);
    await q.query(`
      INSERT INTO "control_plane"."subscriber_organizations" ("id", "name")
      SELECT "subscriber_id", "name" FROM "cp_groups"`);
    await q.query(`
      INSERT INTO "control_plane"."tenants" ("id", "subscriber_organization_id", "cell_code")
      SELECT "tenant_id", "subscriber_id", 'primary' FROM "cp_groups"`);
    await q.query(`
      UPDATE "organizations" o
         SET "tenant_id" = g."tenant_id"
        FROM "cp_components" c
        JOIN "cp_groups" g ON g."component" = c."component"
       WHERE c."organization_id" = o."id"`);

    // Owners: whoever administers EVERY company of the group, with a membership that stands.
    await q.query(`
      INSERT INTO "control_plane"."organization_members" ("subscriber_organization_id", "user_id", "role")
      SELECT g."subscriber_id", a."user_id", 'OWNER'
        FROM (
          SELECT c."component", ur."user_id", count(DISTINCT c."organization_id") AS "companies"
            FROM "cp_components" c
            JOIN "user_organizations" uo ON uo."organization_id" = c."organization_id" AND uo."suspended_at" IS NULL
            JOIN "user_roles" ur ON ur."user_id" = uo."user_id"
            JOIN "roles" r ON r."id" = ur."role_id" AND r."organization_id" = c."organization_id" AND r."name" = 'ADMINISTRATOR'
           GROUP BY c."component", ur."user_id"
        ) a
        JOIN "cp_groups" g ON g."component" = a."component"
       WHERE a."companies" = (SELECT count(*) FROM "cp_components" t WHERE t."component" = a."component")`);

    await q.query(`DROP TABLE "cp_groups"`);
    await q.query(`DROP TABLE "cp_components"`);

    await q.query(`ALTER TABLE "organizations" ALTER COLUMN "tenant_id" SET NOT NULL`);
    await q.query(`
      ALTER TABLE "organizations" ADD CONSTRAINT "FK_organizations_tenant"
        FOREIGN KEY ("tenant_id") REFERENCES "control_plane"."tenants"("id") ON DELETE RESTRICT`);
    await q.query(`CREATE INDEX "IDX_organizations_tenant" ON "organizations" ("tenant_id")`);

    // ── From now on: a company without a tenant is a customer of its own ─────────────────────
    await q.query(`
      CREATE FUNCTION "control_plane"."place_new_legal_entity"() RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        candidate record;
        cell character varying(40);
        subscriber uuid;
        existing uuid;
      BEGIN
        IF NEW."tenant_id" IS NOT NULL THEN
          PERFORM 1 FROM "control_plane"."tenants" t WHERE t."id" = NEW."tenant_id" AND t."status" = 'ACTIVE';
          IF NOT FOUND THEN
            RAISE EXCEPTION 'Tenant % does not take new legal entities.', NEW."tenant_id"
              USING ERRCODE = 'check_violation';
          END IF;
          RETURN NEW;
        END IF;

        -- An insert naming a company that exists creates nothing (ON CONFLICT … DO NOTHING): it takes
        -- that company's tenant, which PostgreSQL needs before it even looks for the conflict, and a
        -- customer placed for it would be left with no company at all.
        IF NEW."id" IS NOT NULL THEN
          SELECT o."tenant_id" INTO existing FROM "public"."organizations" o WHERE o."id" = NEW."id";
          IF FOUND THEN
            NEW."tenant_id" := existing;
            RETURN NEW;
          END IF;
        END IF;

        -- The first active pool cell with room. A cell with a capacity is locked while it is
        -- counted, so two signups cannot both take its last place.
        FOR candidate IN
          SELECT c."code", c."max_tenants"
            FROM "control_plane"."cells" c
           WHERE c."status" = 'ACTIVE' AND c."isolation_tier" = 'POOL'
           ORDER BY c."created_at", c."code"
        LOOP
          IF candidate."max_tenants" IS NULL THEN
            cell := candidate."code";
            EXIT;
          END IF;
          PERFORM 1 FROM "control_plane"."cells" c WHERE c."code" = candidate."code" FOR UPDATE;
          IF (SELECT count(*) FROM "control_plane"."tenants" t
               WHERE t."cell_code" = candidate."code" AND t."status" <> 'CLOSED') < candidate."max_tenants" THEN
            cell := candidate."code";
            EXIT;
          END IF;
        END LOOP;
        IF cell IS NULL THEN
          RAISE EXCEPTION 'No active pool cell has room for a new tenant.' USING ERRCODE = 'check_violation';
        END IF;

        INSERT INTO "control_plane"."subscriber_organizations" ("name") VALUES (NEW."legal_name")
          RETURNING "id" INTO subscriber;
        INSERT INTO "control_plane"."tenants" ("subscriber_organization_id", "cell_code") VALUES (subscriber, cell)
          RETURNING "id" INTO NEW."tenant_id";
        RETURN NEW;
      END
      $$`);
    await q.query(`
      CREATE TRIGGER "trg_organizations_place_tenant" BEFORE INSERT ON "organizations"
        FOR EACH ROW EXECUTE FUNCTION "control_plane"."place_new_legal_entity"()`);

    // ── And keeps it, unless moved on purpose, within its cell ───────────────────────────────
    await q.query(`
      CREATE FUNCTION "control_plane"."keep_tenant_of_legal_entity"() RETURNS trigger
      LANGUAGE plpgsql
      SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        from_cell character varying(40);
        to_cell character varying(40);
        to_status character varying(12);
      BEGIN
        IF NEW."tenant_id" IS NOT DISTINCT FROM OLD."tenant_id" THEN
          RETURN NEW;
        END IF;
        IF current_setting('app.tenant_move', true) IS DISTINCT FROM 'on' THEN
          RAISE EXCEPTION 'A legal entity changes tenant only through the move procedure (organization %).', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
        SELECT t."cell_code" INTO from_cell FROM "control_plane"."tenants" t WHERE t."id" = OLD."tenant_id";
        SELECT t."cell_code", t."status" INTO to_cell, to_status FROM "control_plane"."tenants" t WHERE t."id" = NEW."tenant_id";
        IF to_status IS DISTINCT FROM 'ACTIVE' THEN
          RAISE EXCEPTION 'Tenant % does not take legal entities.', NEW."tenant_id" USING ERRCODE = 'check_violation';
        END IF;
        -- An UPDATE moves no rows. Between cells the data would stay behind in the old one.
        IF from_cell IS DISTINCT FROM to_cell THEN
          RAISE EXCEPTION 'A legal entity leaves its cell by copying its data, not by an update (organization %).', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END
      $$`);
    await q.query(`
      CREATE TRIGGER "trg_organizations_keep_tenant" BEFORE UPDATE OF "tenant_id" ON "organizations"
        FOR EACH ROW EXECUTE FUNCTION "control_plane"."keep_tenant_of_legal_entity"()`);

    // ── A tenant without companies, and a customer without tenants, do not linger ────────────
    await q.query(`
      CREATE FUNCTION "control_plane"."release_emptied_tenant"() RETURNS trigger
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        vacated uuid := OLD."tenant_id";
        subscriber uuid;
      BEGIN
        IF TG_OP = 'UPDATE' AND NEW."tenant_id" IS NOT DISTINCT FROM OLD."tenant_id" THEN
          RETURN NULL;
        END IF;
        -- Locked first, then looked at: a company entering or leaving the same tenant at the same
        -- moment waits, and whichever commits last sees the other.
        SELECT t."subscriber_organization_id" INTO subscriber
          FROM "control_plane"."tenants" t WHERE t."id" = vacated FOR UPDATE;
        IF NOT FOUND OR EXISTS (SELECT 1 FROM "public"."organizations" o WHERE o."tenant_id" = vacated) THEN
          RETURN NULL;
        END IF;
        DELETE FROM "control_plane"."tenants" WHERE "id" = vacated;

        PERFORM 1 FROM "control_plane"."subscriber_organizations" s WHERE s."id" = subscriber FOR UPDATE;
        IF NOT EXISTS (SELECT 1 FROM "control_plane"."tenants" t WHERE t."subscriber_organization_id" = subscriber) THEN
          DELETE FROM "control_plane"."subscriber_organizations" WHERE "id" = subscriber;
        END IF;
        RETURN NULL;
      END
      $$`);
    await q.query(`
      CREATE TRIGGER "trg_organizations_release_tenant" AFTER DELETE OR UPDATE OF "tenant_id" ON "organizations"
        FOR EACH ROW EXECUTE FUNCTION "control_plane"."release_emptied_tenant"()`);

    // ── The application's role ───────────────────────────────────────────────────────────────
    // It reads the directory and keeps the organizations' members. Tenants and customers are
    // written only by the functions above, which run as the directory's owner.
    await q.query(`GRANT USAGE ON SCHEMA "control_plane" TO virtex_app`);
    await q.query(`
      GRANT SELECT ON "control_plane"."cells", "control_plane"."subscriber_organizations", "control_plane"."tenants"
        TO virtex_app`);
    await q.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON "control_plane"."organization_members" TO virtex_app`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER IF EXISTS "trg_organizations_release_tenant" ON "organizations"`);
    await q.query(`DROP TRIGGER IF EXISTS "trg_organizations_keep_tenant" ON "organizations"`);
    await q.query(`DROP TRIGGER IF EXISTS "trg_organizations_place_tenant" ON "organizations"`);
    await q.query(`DROP FUNCTION IF EXISTS "control_plane"."release_emptied_tenant"()`);
    await q.query(`DROP FUNCTION IF EXISTS "control_plane"."keep_tenant_of_legal_entity"()`);
    await q.query(`DROP FUNCTION IF EXISTS "control_plane"."place_new_legal_entity"()`);
    await q.query(`DROP INDEX IF EXISTS "IDX_organizations_tenant"`);
    await q.query(`ALTER TABLE "organizations" DROP CONSTRAINT IF EXISTS "FK_organizations_tenant"`);
    await q.query(`ALTER TABLE "organizations" DROP COLUMN IF EXISTS "tenant_id"`);
    await q.query(`DROP TABLE IF EXISTS "control_plane"."organization_members"`);
    await q.query(`DROP TABLE IF EXISTS "control_plane"."tenants"`);
    await q.query(`DROP TABLE IF EXISTS "control_plane"."subscriber_organizations"`);
    await q.query(`DROP TABLE IF EXISTS "control_plane"."cells"`);
    // Without CASCADE on purpose: anything else left in the schema stops the revert and says what.
    await q.query(`DROP SCHEMA IF EXISTS "control_plane"`);
  }
}
