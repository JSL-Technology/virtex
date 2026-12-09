import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * VIRTEX Accounting in the catalogue (ADR-0029): the product for accounting firms, recorded
 * `planned`.
 *
 * Planned is announced nowhere, and it is generally available only when every shared capability it
 * requires exists (`ProductCatalogService`). Among them is the delegated access that lets a firm
 * act in the company of a client by an explicit, scoped, revocable and audited grant.
 */
export class AccountingProductCatalog1789925000000 implements MigrationInterface {
  name = 'AccountingProductCatalog1789925000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`INSERT INTO "control_plane"."products" ("code", "lifecycle") VALUES ('accounting', 'planned')`);
  }

  /**
   * Refused once anything refers to the product. Deleting it then would either fail on a foreign
   * key halfway through or, worse, leave a plan or a subscription for a product the catalogue no
   * longer knows. Retiring it is a lifecycle change (`retired`), not a revert.
   */
  public async down(q: QueryRunner): Promise<void> {
    const [{ plans, subscriptions }] = await q.query(
      `SELECT (SELECT count(*) FROM "saas_plans" WHERE "product_code" = 'accounting')::int AS "plans",
              (SELECT count(*) FROM "control_plane"."subscriptions" WHERE "product_code" = 'accounting')::int AS "subscriptions"`,
    );
    if (plans > 0 || subscriptions > 0) {
      throw new Error(
        `AccountingProductCatalog1789925000000 cannot be reverted: ${plans} plan(s) and ${subscriptions} subscription(s) ` +
          `refer to VIRTEX Accounting. Retire the product (lifecycle 'retired') instead.`,
      );
    }
    await q.query(`DELETE FROM "control_plane"."products" WHERE "code" = 'accounting'`);
  }
}
