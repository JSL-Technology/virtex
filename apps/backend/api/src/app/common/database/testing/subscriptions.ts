import { DataSource, EntityManager } from 'typeorm';
import type { ProductCode } from '@virtex/shared/types';

/** The state a test gives a company's subscription. A field left out keeps what it had. */
export interface TestSubscriptionTerms {
  readonly product?: ProductCode;
  readonly planId?: string | null;
  readonly status?: string | null;
  readonly periodStart?: Date | null;
  readonly periodEnd?: Date | null;
  readonly gracePeriodEnd?: Date | null;
  readonly externalCustomerId?: string | null;
  readonly externalSubscriptionId?: string | null;
}

type TermField = Exclude<keyof TestSubscriptionTerms, 'product'>;

const COLUMN: Record<TermField, string> = {
  planId: 'plan_id',
  status: 'status',
  periodStart: 'period_start',
  periodEnd: 'period_end',
  gracePeriodEnd: 'grace_period_end',
  externalCustomerId: 'external_customer_id',
  externalSubscriptionId: 'external_subscription_id',
};

const FIELDS = Object.keys(COLUMN) as TermField[];

/**
 * Give a test company a subscription, where the product keeps it (M4): a subscription of the
 * company's organization in `control_plane.subscriptions`, with the company enabled under it. The
 * company's columns of `organizations` are derived from it, and refuse a direct write.
 *
 * A company that already works under one for the product has THAT subscription changed, so a suite
 * can move a company — and every company working under the same subscription — between states. A
 * new subscription starts `active` unless the terms say otherwise. Returns the subscription's id.
 */
export async function grantTestSubscription(
  db: DataSource | EntityManager,
  legalEntityId: string,
  terms: TestSubscriptionTerms = {},
): Promise<string> {
  const product = terms.product ?? 'erp';
  const [current]: Array<{ subscription_id: string }> = await db.query(
    `SELECT "subscription_id" FROM "control_plane"."product_enablements" WHERE "legal_entity_id" = $1 AND "product_code" = $2`,
    [legalEntityId, product],
  );
  if (current) {
    const given = FIELDS.filter((field) => terms[field] !== undefined);
    if (given.length) {
      const assignments = given.map((field, i) => `"${COLUMN[field]}" = $${i + 2}`).join(', ');
      await db.query(`UPDATE "control_plane"."subscriptions" SET ${assignments}, "updated_at" = now() WHERE "id" = $1`, [
        current.subscription_id,
        ...given.map((field) => terms[field]),
      ]);
    }
    return current.subscription_id;
  }

  const fields: TestSubscriptionTerms = { ...terms, status: terms.status === undefined ? 'active' : terms.status };
  const columns = FIELDS.filter((field) => fields[field] !== undefined);
  const names = columns.map((field) => `, "${COLUMN[field]}"`).join('');
  const values = columns.map((_, i) => `, $${i + 3}`).join('');
  const [created]: Array<{ id: string }> = await db.query(
    `INSERT INTO "control_plane"."subscriptions" ("subscriber_organization_id", "product_code"${names})
     SELECT t."subscriber_organization_id", $2${values}
       FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
      WHERE o."id" = $1
     RETURNING "id"`,
    [legalEntityId, product, ...columns.map((field) => fields[field])],
  );
  if (!created) throw new Error(`grantTestSubscription: company ${legalEntityId} does not exist`);
  await db.query(
    `INSERT INTO "control_plane"."product_enablements" ("legal_entity_id", "product_code", "subscription_id") VALUES ($1, $2, $3)`,
    [legalEntityId, product, created.id],
  );
  return created.id;
}

/**
 * Enable a test company under a subscription that already exists: a company billed through its
 * parent. Both must be companies of one organization, and the database checks it.
 */
export async function enableTestCompanyUnder(db: DataSource | EntityManager, legalEntityId: string, subscriptionId: string): Promise<void> {
  await db.query(
    `INSERT INTO "control_plane"."product_enablements" ("legal_entity_id", "product_code", "subscription_id")
     SELECT $1, "product_code", "id" FROM "control_plane"."subscriptions" WHERE "id" = $2`,
    [legalEntityId, subscriptionId],
  );
}

/** Take a test company's subscription of a product away; the subscription goes when nobody works under it. */
export async function revokeTestSubscription(db: DataSource | EntityManager, legalEntityId: string, product: ProductCode = 'erp'): Promise<void> {
  const [rows]: [Array<{ subscription_id: string }>, number] = await db.query(
    `DELETE FROM "control_plane"."product_enablements" WHERE "legal_entity_id" = $1 AND "product_code" = $2 RETURNING "subscription_id"`,
    [legalEntityId, product],
  );
  const subscriptionId = rows?.[0]?.subscription_id;
  if (!subscriptionId) return;
  await db.query(
    `DELETE FROM "control_plane"."subscriptions" s
      WHERE s."id" = $1 AND NOT EXISTS (SELECT 1 FROM "control_plane"."product_enablements" e WHERE e."subscription_id" = s."id")`,
    [subscriptionId],
  );
}
