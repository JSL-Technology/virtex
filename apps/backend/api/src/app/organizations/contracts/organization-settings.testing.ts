import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Test fixture: the settings row signup writes, with the currency the company keeps its books in.
 *
 * A company without it is one provisioning never reached, which the services refuse to state
 * anything for (`organizationBaseCurrency`); a suite that only creates the organization adds this.
 * Leaves an existing row as it is.
 *
 * It lives with the organizations module, which owns `organization_settings`: a suite of another
 * module states the currency through it instead of writing the table itself. It writes as
 * provisioning does, in the company's own unit of work as the application's role, so the row
 * level security of the table applies to the fixture too. The currency is always named — a suite
 * whose amounts read «USD 600.00» says so, rather than inheriting a default that another suite, in
 * pesos, would silently share.
 */
export async function stateTestBooksCurrency(db: TenantUnitOfWork, organizationId: string, currency: string): Promise<void> {
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`Not an ISO 4217 currency code: ${currency}`);
  await db.within(organizationId, () =>
    db.query(
      `INSERT INTO "organization_settings" ("organization_id", "base_currency") VALUES ($1, $2) ON CONFLICT ("organization_id") DO NOTHING`,
      [organizationId, currency],
    ),
  );
}
