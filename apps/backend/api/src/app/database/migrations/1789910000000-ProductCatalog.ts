import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The product catalogue in the control plane (ADR-0014; docs/arquitectura/08 §3, entrega 1.4).
 *
 * What a product IS — its code, its name, the platform modules it runs on — is code, shared by the
 * client and the server (`PRODUCT_CODES` in `@virtex/shared/types`, `PRODUCT_DEFINITIONS`). What
 * the control plane decides about it is here: where it is in its life. `planned` is announced
 * nowhere, `preview` only to the organizations invited to it, `ga` to everyone, and `retired`
 * takes no new subscriptions. A subscription (M4) names its product through this table, so a
 * product the catalogue does not know cannot be contracted.
 *
 * Where each product is deployed is not here: a cell declares what it serves in its own
 * configuration (`CELL_CODE`, `FRONTEND_URL`, `PRODUCT_URLS`), checked at boot against this
 * catalogue. The application reads the catalogue and never writes it.
 */
export class ProductCatalog1789910000000 implements MigrationInterface {
  name = 'ProductCatalog1789910000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE "control_plane"."products" (
        "code" character varying(40) NOT NULL,
        "lifecycle" character varying(12) NOT NULL,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_control_plane_products" PRIMARY KEY ("code"),
        CONSTRAINT "CHK_control_plane_products_code" CHECK ("code" ~ '^[a-z][a-z0-9-]*$'),
        CONSTRAINT "CHK_control_plane_products_lifecycle" CHECK ("lifecycle" IN ('planned', 'preview', 'ga', 'retired'))
      )`);
    // The suite customers use today is generally available; Retail is in preview until its own
    // application exists (ADR-0019); the other verticals are planned.
    await q.query(`
      INSERT INTO "control_plane"."products" ("code", "lifecycle") VALUES
        ('erp', 'ga'), ('retail', 'preview'), ('trade', 'planned'),
        ('food', 'planned'), ('factory', 'planned'), ('health', 'planned')`);
    await q.query(`GRANT SELECT ON "control_plane"."products" TO virtex_app`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "control_plane"."products"`);
  }
}
