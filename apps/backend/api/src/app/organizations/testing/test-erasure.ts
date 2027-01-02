import type { DataSource } from 'typeorm';
import type {
  ErasedRecords,
  TestRecordEraser,
  TestRecords,
} from '../../common/database/testing/test-record-eraser';

/**
 * The mailbox of every account a test or a probe creates: `.test` is reserved by RFC 6761, so no
 * customer can have one, and an erasure that takes only these cannot take a customer's.
 */
export const TEST_MAILBOX = '%@example.test';

/**
 * Erases what a suite (`deleteTestOrganizations`) or a probe (`tools/verify/support/probe-run.ts`)
 * created, in one transaction, and proves it (F-31, F-43, F-43b).
 *
 * Here, in the module that owns companies, people and signups, so that their rows are erased by their
 * owner: the platform's harness reaches it through the seam it declares (`test-record-eraser.ts`),
 * installed for every test file by `jest.test-erasure.cts`, and the probes import it.
 *
 * - The companies go, with their rows, inside the declared exception of the retention guard
 *   (`TenantFiscalRetentionByDefault1790133500000`), with `reason` as its motive.
 * - Their test people go with them once no company is left to them: a person's home is ON DELETE
 *   SET NULL and a membership cascades, so the companies alone would leave every person behind. A
 *   person who still belongs to a company that is not erased here stays, and goes with that one.
 * - The people named in `records.people` go as well, and must be test accounts: naming anyone else
 *   rolls the whole erasure back.
 * - The signups go.
 *
 * Anything named that is still there afterwards rolls the erasure back and throws: a leftover
 * surfaces here, in the run that made it, not as a duplicate in a later one.
 */
export const eraseTestRecords: TestRecordEraser = async (
  dataSource: DataSource,
  reason: string,
  records: Partial<TestRecords>,
): Promise<ErasedRecords> => {
  const companies = [...(records.companies ?? [])];
  const named = [...(records.people ?? [])];
  const signups = [...(records.signups ?? [])];
  if (companies.length + named.length + signups.length === 0) {
    return { companies: 0, people: 0, signups: 0 };
  }
  return dataSource.transaction(async (tx) => {
    await tx.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
    await tx.query(
      `SELECT set_config('virtex.fiscal_retention_reason', $1, true)`,
      [reason],
    );

    const notTest: Array<{ email: string }> = await tx.query(
      `SELECT "email" FROM "users" WHERE "id" = ANY($1::uuid[]) AND "email" NOT LIKE $2`,
      [named, TEST_MAILBOX],
    );
    if (notTest.length > 0) {
      throw new Error(
        `${reason}: only test accounts (${TEST_MAILBOX}) are erased, and ${notTest.map((person) => person.email).join(', ')} is not one.`,
      );
    }
    // The test people of these companies, read before their memberships go with them.
    const members: Array<{ id: string }> = await tx.query(
      `SELECT u."id" FROM "users" u
        WHERE u."email" LIKE $2
          AND (u."organization_id" = ANY($1::uuid[])
               OR EXISTS (SELECT 1 FROM "user_organizations" m
                           WHERE m."user_id" = u."id" AND m."organization_id" = ANY($1::uuid[])))`,
      [companies, TEST_MAILBOX],
    );
    const people = [
      ...new Set([...named, ...members.map((member) => member.id)]),
    ];

    // Each DELETE counted by the database: a `WITH … RETURNING` read as a plain SELECT, since
    // TypeORM answers a bare DELETE on PostgreSQL with `[rows, affected]`, not with the rows.
    const erase = async (sql: string, ids: string[]): Promise<number> => {
      if (ids.length === 0) return 0;
      const [{ n }]: Array<{ n: number }> = await tx.query(
        `WITH gone AS (${sql} RETURNING 1) SELECT count(*)::int AS n FROM gone`,
        [ids],
      );
      return n;
    };
    const erasedCompanies = await erase(
      `DELETE FROM "organizations" WHERE "id" = ANY($1::uuid[])`,
      companies,
    );
    const erasedPeople = await erase(
      `DELETE FROM "users" u
        WHERE u."id" = ANY($1::uuid[]) AND u."organization_id" IS NULL
          AND NOT EXISTS (SELECT 1 FROM "user_organizations" m WHERE m."user_id" = u."id")`,
      people,
    );
    const erasedSignups = await erase(
      `DELETE FROM "pending_registrations" WHERE "id" = ANY($1::uuid[])`,
      signups,
    );

    const [left]: Array<{
      companies: number;
      people: number;
      signups: number;
    }> = await tx.query(
      `SELECT (SELECT count(*) FROM "organizations" WHERE "id" = ANY($1::uuid[]))::int AS companies,
              (SELECT count(*) FROM "users" WHERE "id" = ANY($2::uuid[]))::int AS people,
              (SELECT count(*) FROM "pending_registrations" WHERE "id" = ANY($3::uuid[]))::int AS signups`,
      [companies, named, signups],
    );
    if (left.companies + left.people + left.signups > 0) {
      throw new Error(
        `${reason}: after the erasure ${left.companies} compan${left.companies === 1 ? 'y' : 'ies'}, ` +
          `${left.people} named person(s) and ${left.signups} signup(s) are still there ` +
          '(a named person who belongs to a company not erased here stays).',
      );
    }
    return {
      companies: erasedCompanies,
      people: erasedPeople,
      signups: erasedSignups,
    };
  });
};
