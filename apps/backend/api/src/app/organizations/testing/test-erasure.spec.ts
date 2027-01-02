import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  deleteTestOrganizations,
  deleteTestPeople,
  describeWithDb,
  openTestDataSource,
} from '../../common/database/testing/integration-db';
import { eraseTestRecords, TEST_MAILBOX } from './test-erasure';

/**
 * Deleting a test company takes its test people with it, and nobody else (F-43b): a person's home
 * is ON DELETE SET NULL and a membership cascades, so the company alone used to leave every one of
 * them behind, a thousand accounts in virtex_test. On the real database, as the suites delete.
 */
// AUDIT-005: administrator by design — the erasure is what every suite and probe runs at its clean-up as the schema's owner (a company with fiscal records is deleted only inside the retention exception); the application never deletes a company or a person this way.
describeWithDb('eraseTestRecords', () => {
  jest.setTimeout(60_000);
  let admin: DataSource;
  const companies: string[] = [];
  const people: string[] = [];

  beforeAll(async () => {
    admin = await openTestDataSource();
  });

  afterAll(async () => {
    await deleteTestOrganizations(admin, ...companies);
    const left: Array<{ id: string; email: string }> = await admin.query(
      `SELECT id, email FROM users WHERE id = ANY($1::uuid[])`,
      [people],
    );
    const testPeople = left.filter((person) =>
      person.email.endsWith('@example.test'),
    );
    await deleteTestPeople(admin, ...testPeople.map((person) => person.id));
    // The one account that is not a test account: made here to be refused, erased here by hand.
    const others = left.filter(
      (person) => !person.email.endsWith('@example.test'),
    );
    if (others.length)
      await admin.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [
        others.map((person) => person.id),
      ]);
    await admin?.destroy();
  });

  const company = async (label: string): Promise<string> => {
    const id = await createTestOrganization(admin, label);
    companies.push(id);
    return id;
  };
  // A home is a membership as well: the database makes it (`users_join_home`). `memberOf` are the others.
  const person = async (
    mailbox: string,
    home: string | null,
    ...memberOf: string[]
  ): Promise<string> => {
    const id = randomUUID();
    people.push(id);
    await admin.query(
      `INSERT INTO users (id, email, "firstName", "lastName", organization_id) VALUES ($1, $2, 'Prueba', 'Borrado', $3)`,
      [id, `erase-${id}@${mailbox}`, home],
    );
    for (const organizationId of memberOf) {
      await admin.query(
        `INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`,
        [id, organizationId],
      );
    }
    return id;
  };
  const exists = async (
    table: 'users' | 'organizations',
    id: string,
  ): Promise<boolean> =>
    (
      (await admin.query(`SELECT 1 FROM ${table} WHERE id = $1`, [
        id,
      ])) as unknown[]
    ).length > 0;

  it('is the mailbox RFC 6761 reserves for tests', () => {
    expect(TEST_MAILBOX).toBe('%@example.test');
  });

  it('takes a company’s test people with it: its home people and its members', async () => {
    const org = await company('erase-home');
    const atHome = await person('example.test', org);
    const member = await person('example.test', null, org);
    const erased = await eraseTestRecords(admin, 'Automated test cleanup', {
      companies: [org],
    });
    expect(erased).toEqual({ companies: 1, people: 2, signups: 0 });
    expect(await exists('organizations', org)).toBe(false);
    expect(await exists('users', atHome)).toBe(false);
    expect(await exists('users', member)).toBe(false);
  });

  it('keeps a person who still belongs to a company it does not erase, and takes them with that one', async () => {
    const first = await company('erase-first');
    const second = await company('erase-second');
    const both = await person('example.test', first, second);
    await deleteTestOrganizations(admin, first);
    expect(await exists('users', both)).toBe(true);
    await deleteTestOrganizations(admin, second);
    expect(await exists('users', both)).toBe(false);
  });

  it('never takes an account that is not a test account, even as a member of the company', async () => {
    const org = await company('erase-customer');
    const customer = await person('example.com', null, org);
    await deleteTestOrganizations(admin, org);
    expect(await exists('organizations', org)).toBe(false);
    expect(await exists('users', customer)).toBe(true);
  });

  it('refuses to be given someone who is not a test account, and then erases nothing', async () => {
    const org = await company('erase-refused');
    const customer = await person('example.com', null);
    await expect(
      eraseTestRecords(admin, 'Automated test cleanup', {
        companies: [org],
        people: [customer],
      }),
    ).rejects.toThrow('only test accounts (%@example.test) are erased');
    expect(await exists('organizations', org)).toBe(true);
    expect(await exists('users', customer)).toBe(true);
  });

  it('erases a test person made outside any company (deleteTestPeople)', async () => {
    const invitee = await person('example.test', null);
    await deleteTestPeople(admin, invitee);
    expect(await exists('users', invitee)).toBe(false);
  });

  it('fails, and erases nothing, when someone it was given cannot go', async () => {
    const kept = await company('erase-kept');
    const held = await person('example.test', null, kept);
    await expect(
      eraseTestRecords(admin, 'Automated test cleanup', { people: [held] }),
    ).rejects.toThrow('named person(s)');
    expect(await exists('users', held)).toBe(true);
  });
});
