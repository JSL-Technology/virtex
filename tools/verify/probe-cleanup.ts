import { DataSource } from 'typeorm';
import { stampTenantOnTransaction } from '../../apps/backend/api/src/app/shared/tenancy/tenant-job';

/**
 * Release the fiscal identities a previous verification run is still holding.
 *
 * A verification script that only passes against a virgin database is not a verification script.
 * These probes register real, well-formed fiscal identities — `130862346` is a valid Dominican
 * RNC, `DEM010203AB5` a valid Mexican RFC — and `organizations` carries a unique index on
 * `(tax_id, fiscal_region_id)`. So the first run succeeded and every run after it failed on a
 * duplicate, which from the operator's chair is indistinguishable from the product being broken.
 * Both scripts were in that state: green once, red forever after, on a machine where nothing had
 * regressed.
 *
 * What it does NOT do is delete the tenants. Removing an organization means walking a foreign-key
 * graph that reaches ledgers, hierarchy versions and audit history, and a cleanup routine that has
 * to be kept in step with every new table is a cleanup routine that will be wrong within a month.
 * The unique index is partial — `WHERE tax_id IS NOT NULL` — so clearing the identity is enough to
 * free it, needs one statement, and cannot cascade into anything.
 *
 * The marker is the mailbox: every probe account is created under `@example.test`, a TLD reserved
 * by RFC 6761 for exactly this purpose, which can never belong to a customer. An organization is
 * a probe's when one of its people is a probe account: its founder is one of them from the
 * transaction that creates it, whether the company is their home or one more they registered. The
 * signup row is not consulted: nothing reads `pending_registrations` but its functions
 * (`PendingRegistrationRowSecurity1790202100000`), and a signup that never produced a company holds
 * no fiscal identity; the hourly sweep removes it once it expires.
 *
 * Cleanup runs BEFORE the probes rather than after, so a run that dies half way still leaves a
 * database the next run can use, and so the rows stay inspectable while the failure is being read.
 */
export async function purgeProbeAccounts(ds: DataSource): Promise<number> {
  // The companies with a probe account among their people, asked of each company as that company:
  // a company sees its own people, and nobody else's (`UserRowSecurity1790201900000`). One
  // statement across every company used to read everybody's people, and now reads none.
  const holding: Array<{ id: string }> = await ds.query(`SELECT "id" FROM "organizations" WHERE "tax_id" IS NOT NULL`);
  const probeCompanies: string[] = [];
  for (const { id } of holding) {
    const holdsProbes = await ds.transaction(async (tx) => {
      await stampTenantOnTransaction(tx, id);
      const [{ probe }]: Array<{ probe: boolean }> = await tx.query(
        `SELECT EXISTS (
           SELECT 1 FROM "users" u JOIN "user_organizations" m ON m."user_id" = u."id"
            WHERE m."organization_id" = $1 AND u."email" LIKE '%@example.test'
         ) AS probe`,
        [id],
      );
      return probe;
    });
    if (holdsProbes) probeCompanies.push(id);
  }

  const released: Array<{ id: string }> = await ds.query(
    `UPDATE "organizations" o
        SET "tax_id" = NULL
      WHERE o."tax_id" IS NOT NULL
        AND o."id" = ANY($1::uuid[])
      RETURNING o."id"`,
    [probeCompanies],
  );

  return released.length;
}
