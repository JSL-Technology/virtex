import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The registry is collected from where the authority publishes it, and not only sent by a person
 * (ADR-0034).
 *
 * `taxpayer_registry_sources` keeps, per file an authority publishes, whether it is collected and
 * how the last look at it ended: the document's own marks, so an unchanged one is not downloaded
 * again, and a refusal, which is not insisted on.
 *
 * A version nobody sent has no sender. The second-person rule needs no change: whoever releases a
 * collected version is somebody, and the file came from the authority.
 */
export class TaxpayerRegistrySources1790270000000 implements MigrationInterface {
  name = 'TaxpayerRegistrySources1790270000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "taxpayer_registry_versions" ALTER COLUMN "uploaded_by" DROP NOT NULL`);
    await q.query(`
      CREATE TABLE "taxpayer_registry_sources" (
        "country_code" varchar(2) NOT NULL,
        "source_code" varchar(40) NOT NULL,
        "enabled" boolean NOT NULL DEFAULT true,
        "outcome" varchar(10),
        "http_status" integer,
        "detail" varchar(300),
        "failures" integer NOT NULL DEFAULT 0,
        "etag" varchar(200),
        "last_modified" varchar(100),
        "checked_at" timestamptz,
        "received_version_id" integer,
        "updated_by" uuid,
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_taxpayer_registry_sources" PRIMARY KEY ("country_code", "source_code"),
        CONSTRAINT "FK_taxpayer_registry_sources_version" FOREIGN KEY ("received_version_id") REFERENCES "taxpayer_registry_versions"("id") ON DELETE SET NULL,
        CONSTRAINT "CHK_taxpayer_registry_sources_outcome" CHECK ("outcome" IN ('RECEIVED', 'UNCHANGED', 'REFUSED', 'FAILED')),
        CONSTRAINT "CHK_taxpayer_registry_sources_looked" CHECK (("outcome" IS NULL) = ("checked_at" IS NULL)),
        CONSTRAINT "CHK_taxpayer_registry_sources_failures" CHECK ("failures" >= 0)
      )`);
    await q.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          REVOKE ALL ON "taxpayer_registry_sources" FROM virtex_app;
          GRANT SELECT, INSERT, UPDATE ON "taxpayer_registry_sources" TO virtex_app;
        END IF;
      END $$`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE "taxpayer_registry_sources"`);
    // Nobody's: the nil UUID, which is no user's.
    await q.query(`UPDATE "taxpayer_registry_versions" SET "uploaded_by" = '00000000-0000-0000-0000-000000000000' WHERE "uploaded_by" IS NULL`);
    await q.query(`ALTER TABLE "taxpayer_registry_versions" ALTER COLUMN "uploaded_by" SET NOT NULL`);
  }
}
