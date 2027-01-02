import { DataSource, EntityManager } from 'typeorm';
import { Role } from '../../roles/entities/role.entity';
import { User, UserStatus } from '../entities/user.entity/user.entity';
import { replaceRolesInOrganization, saveIdentity } from './identity-writes';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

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
  let orgA: { id: string };
  let orgB: { id: string };
  /** Every company the suite created: none was ever deleted (F-31). */
  const created: string[] = [];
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
    orgA = { id: await createTestOrganization(db.admin, 'IW A') };
    orgB = { id: await createTestOrganization(db.admin, 'IW B') };
    created.push(orgA.id, orgB.id);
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
    await deleteTestOrganizations(db?.admin, ...created);
    await db?.close();
  });

  /**
   * A person homed in A and a member of B, with a role in each company, each given by its company.
   * A writes their membership with them (`users_join_home`); B grants its own.
   */
  async function personInBothTenants(): Promise<User> {
    const email = `iw-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
    // Created by A, the company that is their home: only it creates its people (`users_company_arrivals`).
    const person = await db.asTenant(orgA.id, (m) =>
      m.getRepository(User).save({
        firstName: 'Ana',
        lastName: 'Pérez',
        email,
        organizationId: orgA.id,
        status: UserStatus.ACTIVE,
      } as unknown as User),
    );
    await db.asTenant(orgB.id, (m) => m.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [person.id, orgB.id]));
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
    // From A, their home: the only company that changes the person (`users_company_home_changes`).
    const scoped = await db.asTenant(orgA.id, async (m) => {
      const loaded = await loadScoped(m, person.id, orgA.id);
      loaded.firstName = 'Changed';
      loaded.regionalFormat = { dateOrder: 'DMY', numberFormat: null };
      return saveIdentity(m, loaded);
    });

    expect(await roleIdsOf(person.id)).toEqual([roleA.id, roleB.id].sort());
    const [reloaded] = await db.admin.query(`SELECT "firstName", regional_format, updated_at FROM users WHERE id = $1`, [person.id]);
    expect(reloaded).toMatchObject({ firstName: 'Changed', regional_format: { dateOrder: 'DMY', numberFormat: null } });
    // The caller's object holds what the database wrote, and its roles as it loaded them.
    expect(scoped.updatedAt.getTime()).toBe(reloaded.updated_at.getTime());
    expect(scoped.roles.map((r) => r.id)).toEqual([roleA.id]);
  });

  it('saveIdentity says so when the database does not let the company change the person, and changes nothing', async () => {
    const person = await personInBothTenants();
    // B sees its member, homed in A, and governs their membership, not them: a plain `save` of
    // theirs ends without error and changes nothing (the mechanism, above). The writer refuses.
    await expect(
      db.asTenant(orgB.id, async (m) => {
        const loaded = await loadScoped(m, person.id, orgB.id);
        loaded.firstName = 'Changed';
        return saveIdentity(m, loaded);
      }),
    ).rejects.toThrow(/was read but not changed \(firstName\)/);
    expect((await db.admin.query(`SELECT "firstName" FROM users WHERE id = $1`, [person.id]))[0].firstName).toBe('Ana');
    expect(await roleIdsOf(person.id)).toEqual([roleA.id, roleB.id].sort());
  });

  it('saveIdentity writes nothing when nothing changed, and nothing of a row the company does not see', async () => {
    const person = await personInBothTenants();
    const [{ xmin: before }] = await db.admin.query(`SELECT xmin::text FROM users WHERE id = $1`, [person.id]);
    await db.asTenant(orgA.id, async (m) => saveIdentity(m, await loadScoped(m, person.id, orgA.id)));
    const [{ xmin: after }] = await db.admin.query(`SELECT xmin::text FROM users WHERE id = $1`, [person.id]);
    expect(after).toBe(before);

    const stranger = await db.admin.manager.findOneByOrFail(User, { id: person.id });
    stranger.firstName = 'Changed';
    const other = { id: await createTestOrganization(db.admin, 'IW C') };
    created.push(other.id);
    await expect(db.asTenant(other.id, (m) => saveIdentity(m, stranger))).rejects.toThrow(/is not one this unit of work reads/);
    expect((await db.admin.query(`SELECT "firstName" FROM users WHERE id = $1`, [person.id]))[0].firstName).toBe('Ana');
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
