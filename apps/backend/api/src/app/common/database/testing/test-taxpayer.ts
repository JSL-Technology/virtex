import { DataSource } from 'typeorm';
import { createTestOrganization } from './integration-db';
import { uniqueTestTaxId } from './test-tax-identifier';

export { uniqueTestTaxId };

/**
 * A company with a fiscal identity of its own, for a suite that needs one.
 *
 * ## Why this exists
 *
 * A company's identifier is unique in its market (`UQ_organizations_tax_id_country`,
 * `CompanyCountryIsOneFact1790203700000`). The suites that issued documents gave their company the
 * RNC of a certificate on disk — `131190316` in three of them, `131234569` in four, `130456781` in
 * two — so two of them running at once in different workers, or one after a run that was cut off
 * before its clean-up, failed on that index:
 * `duplicate key value violates unique constraint "UQ_organizations_tax_id_country"`.
 *
 * Here every company gets an identifier nobody else holds: valid by its market's own check (the
 * catalogue's `validateTaxId`, the one registration applies), drawn at random, and drawn again if
 * the index says another company holds it. A certificate for it is made on the spot
 * (`testSigningCertificate`), so no suite depends on a file named after one identifier.
 *
 * This is the only place a suite writes a company's identifier: `verify:app-role-suites` refuses
 * any other write of `organizations.tax_id` in a database suite, but on a database of its own.
 */

/** The SQLSTATE and constraint of a second company with the same identifier in a market. */
const IDENTITY_TAKEN = {
  code: '23505',
  constraint: 'UQ_organizations_tax_id_country',
};
const ATTEMPTS = 8;

export interface TestTaxpayer {
  id: string;
  taxId: string;
}

/**
 * A fresh company (see `createTestOrganization`) that holds an identifier no other company holds in
 * its market. Delete it as any test company: `dropTestOrganization` or `deleteTestOrganizations`.
 *
 * `taxId` is for a suite that drew one with `uniqueTestTaxId` and made a certificate for it: it
 * creates a company per test, each deleted before the next, under the suite's identifier. Taken by
 * another company, that identifier is an error, not a reason to draw another: it means the suite's
 * own previous company was not deleted.
 */
export async function createTestTaxpayer(
  dataSource: DataSource,
  label: string,
  options: { country?: string; inTenantOf?: string; taxId?: string } = {},
): Promise<TestTaxpayer> {
  const country = (options.country ?? 'DO').toUpperCase();
  const create = (taxId: string) =>
    createTestOrganization(dataSource, label, {
      country,
      inTenantOf: options.inTenantOf,
      taxId,
    });
  if (options.taxId)
    return { id: await create(options.taxId), taxId: options.taxId };
  return drawn(country, async (taxId) => ({ id: await create(taxId), taxId }));
}

/**
 * Gives a company a suite created some other way an identifier no other company holds in `country`
 * (its market). Returns it.
 *
 * `written` is how the company's row spells it, for a suite about a reader that must ignore the
 * separators a person types (`1.31.19031-6` and `131190316` are one RNC).
 */
export async function assignTestTaxId(
  dataSource: DataSource,
  organizationId: string,
  options: { country?: string; written?: (taxId: string) => string } = {},
): Promise<string> {
  const { country = 'DO', written = (taxId: string) => taxId } = options;
  return drawn(country, async (taxId) => {
    // The identifier drawn is a company's (`uniqueTestTaxId` checks it under that scheme), and a
    // company with an identifier states its kind (`CK_organizations_taxpayer_kind`).
    await dataSource.query(
      `UPDATE organizations SET tax_id = $2, taxpayer_kind = 'company' WHERE id = $1`,
      [organizationId, written(taxId)],
    );
    return taxId;
  });
}

/** Writes a drawn identifier, and draws again while the index says another company holds it. */
async function drawn<T>(
  country: string,
  write: (taxId: string) => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await write(uniqueTestTaxId(country));
    } catch (error) {
      const failure = error as { code?: string; constraint?: string };
      const taken =
        failure.code === IDENTITY_TAKEN.code &&
        failure.constraint === IDENTITY_TAKEN.constraint;
      if (!taken || attempt === ATTEMPTS) throw error;
    }
  }
}
