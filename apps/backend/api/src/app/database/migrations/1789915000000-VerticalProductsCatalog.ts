import { MigrationInterface, QueryRunner } from 'typeorm';

/** The verticals the catalogue did not record yet, in catalogue order. */
const ADDED = ['build', 'estate', 'stay', 'logistics', 'auto', 'agro', 'pharma'] as const;

/**
 * The twelve vertical products in the catalogue (docs/arquitectura/15, ADR-0025).
 *
 * The catalogue recorded five of the twelve verticals the proposal names; Build, Estate, Stay,
 * Logistics, Auto, Agro and Pharma had no code a plan or a contract could refer to. They are
 * recorded `planned`: announced nowhere, and generally available only when every shared
 * capability they require exists (`ProductCatalogService`).
 */
export class VerticalProductsCatalog1789915000000 implements MigrationInterface {
  name = 'VerticalProductsCatalog1789915000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `INSERT INTO "control_plane"."products" ("code", "lifecycle") SELECT unnest($1::text[]), 'planned'`,
      [[...ADDED]],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM "control_plane"."products" WHERE "code" = ANY($1::text[])`, [[...ADDED]]);
  }
}
