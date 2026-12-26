import { randomUUID } from 'node:crypto';
import { LEGAL_DOCUMENTS } from '@virtex/shared/types';
import { DataSource } from 'typeorm';
import {
  APPLICATION_ROLE,
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
  openTestDataSource,
} from '../../common/database/testing/integration-db';
import { stampTenantOnTransaction } from '../../shared/tenancy/tenant-job';
import { recordSignupConsent } from './signup-consent';

/**
 * `legal_acceptances` under its own policies (AUDIT-008), as the application's role.
 *
 * A row is the evidence that a person accepted an edition of the Terms or the Privacy policy while
 * signing up a company. The person reads theirs from anywhere; the company it was given for records
 * and reads it; nobody edits or deletes it. The signup writes as the company it has just created.
 */
describeWithDb('legal_acceptances row-level security', () => {
  jest.setTimeout(90_000);
  let db: AppRoleHarness;
  let previous: DataSource;
  let company: string;
  let outsider: string;
  const people: string[] = [];

  const consent = {
    termsVersion: LEGAL_DOCUMENTS.terms.version,
    privacyVersion: LEGAL_DOCUMENTS.privacy.version,
    termsAcceptedAt: new Date('2026-12-01T12:00:00Z'),
    termsAcceptedIp: '203.0.113.7',
    termsAcceptedUserAgent: 'suite',
  };
  const person = async () => {
    const [{ id }] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('QA', 'Consentimiento', $1, $2) RETURNING id`,
      [`qa-consent-${randomUUID()}@virtex.test`, company],
    );
    people.push(id);
    return id;
  };
  /** The signup's materialisation: one transaction, acting as the company it created. */
  const signUp = (userId: string, actingAs: string, givenFor: string) =>
    db.app.transaction(async (manager) => {
      await stampTenantOnTransaction(manager, actingAs);
      await recordSignupConsent(manager, consent, userId, givenFor);
    });
  const acceptancesOf = (userId: string) =>
    db.admin.query(`SELECT document, organization_id AS "organizationId", ip_address AS ip FROM legal_acceptances WHERE user_id = $1 ORDER BY document`, [userId]);
  const countFor = (userId: string) => (m: { query: (sql: string, p: unknown[]) => Promise<Array<{ count: number }>> }) =>
    m.query(`SELECT count(*)::int AS count FROM legal_acceptances WHERE user_id = $1`, [userId]).then(([row]) => row.count);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    previous = await openTestDataSource({ asRole: APPLICATION_ROLE, asPreviousVersion: true });
    company = await createTestOrganization(db.admin, 'Consentimiento');
    outsider = await createTestOrganization(db.admin, 'Consentimiento ajena');
  });

  afterAll(async () => {
    if (db) {
      if (people.length) await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [people]);
      await deleteTestOrganizations(db.admin, company, outsider);
    }
    if (previous?.isInitialized) await previous.destroy();
    await db?.close();
  });

  it("records a signup's consent as the company it created, as the materialisation writes it", async () => {
    const ana = await person();
    await signUp(ana, company, company);
    expect(await acceptancesOf(ana)).toEqual([
      { document: 'privacy', organizationId: company, ip: '203.0.113.7' },
      { document: 'terms', organizationId: company, ip: '203.0.113.7' },
    ]);
  });

  it('refuses a consent for a company other than the one the transaction acts as, or with none', async () => {
    const beto = await person();
    await expect(signUp(beto, outsider, company)).rejects.toMatchObject({ code: '42501' });
    await expect(
      db.app.transaction((manager) => recordSignupConsent(manager, consent, beto, company)),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await acceptancesOf(beto)).toEqual([]);
  });

  it('shows the person their acceptances from any company, the company those given for it, and no one else', async () => {
    const [carla, stranger] = [await person(), await person()];
    await signUp(carla, company, company);
    expect(await db.asRequest(outsider, carla, countFor(carla))).toBe(2);
    expect(await db.asPerson(carla, countFor(carla))).toBe(2);
    expect(await db.asTenant(company, countFor(carla))).toBe(2);
    expect(await db.asTenant(outsider, countFor(carla))).toBe(0);
    expect(await db.asRequest(outsider, stranger, countFor(carla))).toBe(0);
    expect(await db.app.query(`SELECT count(*)::int AS count FROM legal_acceptances WHERE user_id = $1`, [carla])).toEqual([{ count: 0 }]);
  });

  it('lets nobody in the application edit or delete the evidence', async () => {
    const dora = await person();
    await signUp(dora, company, company);
    for (const sql of [
      `UPDATE legal_acceptances SET ip_address = '198.51.100.1' WHERE user_id = $1`,
      `DELETE FROM legal_acceptances WHERE user_id = $1`,
    ]) {
      await expect(db.asRequest(company, dora, (m) => m.query(sql, [dora]))).rejects.toMatchObject({ code: '42501' });
    }
    await expect(db.asTenant(company, (m) => m.query(`TRUNCATE legal_acceptances`))).rejects.toMatchObject({ code: '42501' });
    expect(await acceptancesOf(dora)).toHaveLength(2);
  });

  it('goes with its person, and loses the company when the company is erased', async () => {
    const short = await createTestOrganization(db.admin, 'Consentimiento efímera');
    const [eva, fede] = [await person(), await person()];
    await signUp(eva, short, short);
    await signUp(fede, company, company);
    // A person deleted by the application: removed from the company that is their home and their
    // only one, `membership_leave` deletes them (UsersService.remove), and the cascade deletes their
    // acceptances, though the application itself may not delete one.
    await expect(
      db.asTenant(company, (m) => m.query(`SELECT public.membership_leave($1) AS outcome`, [fede]).then(([row]) => row.outcome)),
    ).resolves.toBe('gone');
    expect(await acceptancesOf(fede)).toEqual([]);
    // A company is erased by an operator, never by the application: the link is cleared and the
    // evidence stays with its person.
    await expect(db.app.query(`DELETE FROM organizations WHERE id = $1`, [short])).rejects.toMatchObject({ code: '42501' });
    await deleteTestOrganizations(db.admin, short);
    expect((await acceptancesOf(eva)).map((row: { organizationId: string | null }) => row.organizationId)).toEqual([null, null]);
  });

  it("records the previous version's signup the same way: its own statements, as it sends them", async () => {
    // de0f62de: organizations.service.ts:462 stamps the new company on the transaction, and
    // registration.service.ts:702-713 saves the two rows (TypeORM's INSERT … RETURNING).
    const gabi = await person();
    await previous.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.current_organization', $1, true)`, [company]);
      for (const document of ['terms', 'privacy']) {
        await manager.query(
          `INSERT INTO legal_acceptances (user_id, organization_id, document, version, accepted_at, ip_address, user_agent, source)
           VALUES ($1, $2, $3, '2026-01-01', now(), '203.0.113.7', 'previous', 'signup') RETURNING id, source, created_at`,
          [gabi, company, document],
        );
      }
    });
    expect(await acceptancesOf(gabi)).toHaveLength(2);
  });
});
