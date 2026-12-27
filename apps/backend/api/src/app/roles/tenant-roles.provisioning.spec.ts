import { DataSource } from 'typeorm';
import { Organization } from '../organizations/entities/organization.entity';
import { User, UserStatus } from '../users/entities/user.entity/user.entity';
import { Role } from './entities/role.entity';
import { RoleEnum } from './enums/role.enum';
import { DEFAULT_ROLES } from './roles.config';
import { provisionTenantRoles } from './tenant-roles.provisioning';
import { AppRoleHarness, describeWithDb, openAppRoleHarness } from '../common/database/testing/integration-db';

/**
 * A subsidiary used to be created with no roles, so its creator could switch into it and do
 * nothing there. Every new tenant is provisioned through the same function now.
 */

describeWithDb('provisionTenantRoles', () => {
  jest.setTimeout(60_000);
  // Fixtures through the administrator (`ds`); the provisioning runs as the application, in the
  // unit of work of the company the subsidiary is created from — as `createSubsidiary` runs it.
  let db: AppRoleHarness;
  let ds: DataSource;
  const orgs: string[] = [];

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ds = db.admin;
  });

  afterAll(async () => {
    if (orgs.length) await ds.getRepository(Organization).delete(orgs);
    await db?.close();
  });

  const roleNamesOf = async (userId: string, organizationId: string): Promise<string[]> => {
    const rows = await ds
      .createQueryBuilder()
      .select('role.name', 'name')
      .from('user_roles', 'ur')
      .innerJoin(Role, 'role', 'role.id = ur.role_id')
      .where('ur.user_id = :userId', { userId })
      .andWhere('role.organizationId = :organizationId', { organizationId })
      .getRawMany<{ name: string }>();
    return rows.map((row) => row.name);
  };

  it('creates the default roles in the new tenant and makes its creator administrator there only', async () => {
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const home = await ds.getRepository(Organization).save({ country: 'DO', legalName: `Matriz ${stamp}` } as Organization);
    const created = await ds.getRepository(Organization).save({ country: 'DO', legalName: `Filial ${stamp}` } as Organization);
    orgs.push(home.id, created.id);
    const homeRole = await ds
      .getRepository(Role)
      .save({ name: `Contador ${stamp}`, permissions: ['invoices:view'], organizationId: home.id } as Role);
    const owner = await ds.getRepository(User).save({
      firstName: 'Ana',
      lastName: 'Pérez',
      email: `tr-${stamp}@example.test`,
      organizationId: home.id,
      status: UserStatus.ACTIVE,
      roles: [homeRole],
    } as unknown as User);

    const { roles, administrator } = await db.asTenant(home.id, (manager) =>
      manager.transaction((tx) => provisionTenantRoles(tx, created.id, owner.id)),
    );

    expect(roles.map((role) => role.name).sort()).toEqual(DEFAULT_ROLES.map((role) => role.name).sort());
    expect(roles.every((role) => role.organizationId === created.id)).toBe(true);
    expect(administrator.name).toBe(RoleEnum.ADMINISTRATOR);
    expect(await roleNamesOf(owner.id, created.id)).toEqual([RoleEnum.ADMINISTRATOR]);
    //  Their role in the company they came from is untouched.
    expect(await roleNamesOf(owner.id, home.id)).toEqual([homeRole.name]);
  });
});
