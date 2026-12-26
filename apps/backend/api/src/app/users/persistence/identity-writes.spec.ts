import { DataSource, EntityManager } from 'typeorm';
import { Organization } from '../../organizations/entities/organization.entity';
import { Role } from '../../roles/entities/role.entity';
import { User, UserStatus } from '../entities/user.entity/user.entity';
import { replaceRolesInOrganization, saveIdentity } from './identity-writes';
import { AppRoleHarness, describeWithDb, openAppRoleHarness } from '../../common/database/testing/integration-db';

/**
 * Against a real Postgres, because the defect lived in how TypeORM synchronises a `ManyToMany`,
 * which a mocked repository cannot reproduce.
 *
 * The first test documents the mechanism: a plain `save` of a user whose roles were loaded for
 * one tenant deletes the roles it holds in every other. The rest prove the two writers do not.
 */
describeWithDb('identity writes', () => {
  jest.setTimeout(120_000);

  // AUDIT-005: as the application role (RLS on). A company's roles and assignments are written as
  // that company (`RoleRowSecurity1790201100000`, `UserRoleRowSecurity1790201200000`), the way
  // signup and administration write them; organizations and identities are global.
  let db: AppRoleHarness;
  let ds: DataSource;
  let orgA: Organization;
  let orgB: Organization;
  let roleA: Role;
  let roleB: Role;
  let roleB2: Role;

  const loadScoped = (manager: EntityManager, userId: string, organizationId: string) =>
    manager
      .getRepository(User)
      .createQueryBuilder('user')
      .leftJoinAndSelect(
        'user.roles',
        'roles',
        'roles.organizationId = :organizationId OR roles.organizationId IS NULL',
        { organizationId },
      )
      .where('user.id = :userId', { userId })
      .getOneOrFail();

  // Read back by the administrator: every company's assignments, whichever company wrote them.
  const roleIdsOf = async (userId: string) =>
    (
      await db.admin.query(`SELECT role_id FROM user_roles WHERE user_id = $1 ORDER BY role_id`, [userId])
    ).map((row: { role_id: string }) => row.role_id).sort();

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ app: ds } = db);

    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    orgA = await ds.getRepository(Organization).save({ legalName: `IW A ${stamp}` } as Organization);
    orgB = await ds.getRepository(Organization).save({ legalName: `IW B ${stamp}` } as Organization);
    roleA = await db.asTenant(orgA.id, (m) =>
      m.getRepository(Role).save({ name: `Admin A ${stamp}`, permissions: ['*'], organizationId: orgA.id } as Role),
    );
    [roleB, roleB2] = await db.asTenant(orgB.id, (m) =>
      m.getRepository(Role).save([
        { name: `Viewer B ${stamp}`, permissions: ['invoices:read'], organizationId: orgB.id },
        { name: `Editor B ${stamp}`, permissions: ['invoices:edit'], organizationId: orgB.id },
      ] as Role[]),
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  /** A person with a role in each company, each given by its company. */
  async function personInBothTenants(): Promise<User> {
    const email = `iw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
    const person = await ds.getRepository(User).save({
      firstName: 'Ana',
      lastName: 'Pérez',
      email,
      organizationId: orgA.id,
      status: UserStatus.ACTIVE,
    } as unknown as User);
    await db.asTenant(orgA.id, (m) => replaceRolesInOrganization(m, person.id, orgA.id, [roleA.id]));
    await db.asTenant(orgB.id, (m) => replaceRolesInOrganization(m, person.id, orgB.id, [roleB.id]));
    return person;
  }

  it("the mechanism: a plain save of a tenant-scoped user deletes its roles elsewhere, where nothing confines it", async () => {
    // As the administrator, to whom no policy applies: what TypeORM does with a ManyToMany whose
    // array was loaded for one tenant, and why the two writers below exist.
    const person = await personInBothTenants();
    const scoped = await loadScoped(db.admin.manager, person.id, orgB.id);
    scoped.firstName = 'Changed';

    await db.admin.getRepository(User).save(scoped);

    expect(await roleIdsOf(person.id)).toEqual([roleB.id]);
  });

  it("under the policies, the same save from one company cannot reach another company's roles", async () => {
    const person = await personInBothTenants();

    await db.asTenant(orgB.id, async (m) => {
      const scoped = await loadScoped(m, person.id, orgB.id);
      scoped.firstName = 'Changed';
      await m.getRepository(User).save(scoped);
    });

    expect(await roleIdsOf(person.id)).toEqual([roleA.id, roleB.id].sort());
  });

  it('saveIdentity changes the attributes and leaves every role where it was', async () => {
    const person = await personInBothTenants();
    const scoped = await db.asTenant(orgB.id, async (m) => {
      const loaded = await loadScoped(m, person.id, orgB.id);
      loaded.firstName = 'Changed';
      return saveIdentity(m, loaded);
    });

    expect(await roleIdsOf(person.id)).toEqual([roleA.id, roleB.id].sort());
    const reloaded = await ds.getRepository(User).findOneByOrFail({ id: person.id });
    expect(reloaded.firstName).toBe('Changed');
    expect(scoped.roles.map((r) => r.id)).toEqual([roleB.id]);
  });

  it('replaceRolesInOrganization swaps the role in one tenant and never touches the other', async () => {
    const person = await personInBothTenants();

    await db.asTenant(orgB.id, (m) => replaceRolesInOrganization(m, person.id, orgB.id, [roleB2.id]));

    expect(await roleIdsOf(person.id)).toEqual([roleA.id, roleB2.id].sort());
  });

  it('an empty list removes this tenant\'s roles only', async () => {
    const person = await personInBothTenants();

    await db.asTenant(orgB.id, (m) => replaceRolesInOrganization(m, person.id, orgB.id, []));

    expect(await roleIdsOf(person.id)).toEqual([roleA.id]);
  });

  it('refuses to assign, from one tenant, a role that belongs to another', async () => {
    const person = await personInBothTenants();

    await expect(
      db.asTenant(orgB.id, (m) => replaceRolesInOrganization(m, person.id, orgB.id, [roleA.id])),
    ).rejects.toThrow(/belong to the organization/);
    expect(await roleIdsOf(person.id)).toEqual([roleA.id, roleB.id].sort());
  });

  it("refuses, from one company, to administer another company's roles by naming it", async () => {
    const person = await personInBothTenants();

    // The company's own unit of work, asked to act on the other one: its roles are not visible,
    // and its assignments cannot be written from here.
    await expect(
      db.asTenant(orgB.id, (m) => replaceRolesInOrganization(m, person.id, orgA.id, [roleA.id])),
    ).rejects.toThrow(/belong to the organization/);
    await db.asTenant(orgB.id, (m) => replaceRolesInOrganization(m, person.id, orgA.id, []));
    expect(await roleIdsOf(person.id)).toEqual([roleA.id, roleB.id].sort());
  });
});
