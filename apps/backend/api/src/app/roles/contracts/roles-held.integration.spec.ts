import { randomUUID } from 'node:crypto';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { actAsTenantWithin, stampTenantOnTransaction } from '../../shared/tenancy/tenant-job';
import { replaceRolesInOrganization } from '../../users/persistence/identity-writes';
import { Role } from '../entities/role.entity';
import { rolesHeldIn } from './roles-held';

/**
 * The roles a person holds in one company, read as the application role (AUDIT-008): what the
 * signup hands back for the company it created, and its replay when the payment confirmation
 * arrives twice (`TenantOnboardingService`).
 */
describeWithDb('rolesHeldIn', () => {
  jest.setTimeout(90_000);
  let db: AppRoleHarness;
  let home: string;
  let other: string;
  let platformRole: string;
  let person: string;
  let homeRole: Role;
  let otherRole: Role;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    home = await createTestOrganization(db.admin, 'Roles propios');
    other = await createTestOrganization(db.admin, 'Roles ajenos');
    const stamp = randomUUID().slice(0, 8);
    homeRole = await db.asTenant(home, (m) =>
      m.getRepository(Role).save({ name: `Contador ${stamp}`, permissions: ['invoices:view'], organizationId: home } as Role),
    );
    otherRole = await db.asTenant(other, (m) =>
      m.getRepository(Role).save({ name: `Vendedor ${stamp}`, permissions: ['invoices:edit'], organizationId: other } as Role),
    );
    [{ id: person }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('QA', 'Roles', $1, $2) RETURNING id`,
      [`qa-roles-held-${stamp}@virtex.test`, home],
    );
    // Members of the company they act in, as a signup leaves them.
    await db.asTenant(home, (m) => m.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [person, home]));
    await db.asTenant(home, (m) => replaceRolesInOrganization(m, person, home, [homeRole.id]));
    await db.asTenant(other, (m) => replaceRolesInOrganization(m, person, other, [otherRole.id]));
    // A platform role is granted by an operator, never by the application.
    [{ id: platformRole }] = await db.admin.query(`SELECT id FROM roles WHERE organization_id IS NULL AND name = 'Platform Operations'`);
    await db.admin.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [person, platformRole]);
  });

  afterAll(async () => {
    if (db) {
      if (person) await db.admin.query(`DELETE FROM users WHERE id = $1`, [person]);
      await deleteTestOrganizations(db.admin, home, other);
    }
    await db?.close();
  });

  const ids = (roles: Role[]) => roles.map((role) => role.id).sort();

  it("reads, as the company, the person's roles there and their platform roles, and nothing of another company", async () => {
    const held = await db.app.transaction(async (tx) => {
      await stampTenantOnTransaction(tx, home);
      return rolesHeldIn(tx, person, home);
    });
    expect(ids(held)).toEqual([homeRole.id, platformRole].sort());
  });

  it('reads nothing of a company the connection does not act as, even when asked by name', async () => {
    const held = await db.app.transaction(async (tx) => {
      await stampTenantOnTransaction(tx, other);
      return rolesHeldIn(tx, person, home);
    });
    // `other` is not the company asked about, and the person is not its member: only what they
    // hold in `other` could show, and the filter asks for `home`.
    expect(held).toEqual([]);
  });

  it('reads nothing in a transaction that acts as no company — the replay acts as the one it created', async () => {
    await db.app.transaction(async (tx) => {
      expect(await rolesHeldIn(tx, person, home)).toEqual([]);
      const replayed = await actAsTenantWithin(tx, home, () => rolesHeldIn(tx, person, home));
      expect(ids(replayed)).toEqual([homeRole.id, platformRole].sort());
    });
  });
});
