/**
 * Executable proof, against a real Postgres, that one person can belong to two tenants.
 *
 * Before this change the second tenant's invitation failed at the database:
 *
 *   duplicate key value violates unique constraint "UQ_97672ac88f789774dd47f7c8be3"
 *   DETAIL: Key (email)=(shared@example.com) already exists.
 *
 * The invite path's own pre-check could not catch it, because it looked up `{ email,
 * organizationId }` and the conflicting row belongs to a different organization — so the customer
 * saw a 500 with a database error in it. For a product sold to many tenants across one region, an
 * accountant working with two clients is the ordinary case.
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { User } from '../../apps/backend/api/src/app/users/entities/user.entity/user.entity';
import { Organization } from '../../apps/backend/api/src/app/organizations/entities/organization.entity';
import { Role } from '../../apps/backend/api/src/app/roles/entities/role.entity';
import { MembershipService } from '../../apps/backend/api/src/app/organizations/services/membership.service';
import { UserIdentityService } from '../../apps/backend/api/src/app/auth/services/user-identity.service';
import { CachedUser } from '../../apps/backend/api/src/app/auth/interfaces/cached-user.interface';
import { UserStatus } from '../../apps/backend/api/src/app/users/entities/user.entity/user.entity';
import { bootApplication } from './support/qa-company-session';

const failures: string[] = [];
const check = (label: string, ok: boolean, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(label);
};

async function main() {
  // The service as the application builds it, from its own container. Constructed here by hand it
  // fell behind its constructor the day `grant` began clearing the identity cache after commit
  // (PLAT-03): the two collaborators this passed still compiled, and `grant` failed on the third.
  const app = await bootApplication();
  const ds = app.get(DataSource);
  const membership = app.get(MembershipService);

  const stamp = Date.now();
  const email = `shared-${stamp}@example.com`;

  // Each in a market, on its clock and keeping its books in a language (L-9, L-9c, L-9d), as every company is.
  const company = { country: 'DO', timezone: 'America/Santo_Domingo', booksLanguage: 'es' as const };
  const orgA = await ds.getRepository(Organization).save({ ...company, legalName: `Cliente A ${stamp}` } as Organization);
  const orgB = await ds.getRepository(Organization).save({ ...company, legalName: `Cliente B ${stamp}` } as Organization);

  const adminRole = await ds.getRepository(Role).save({
    name: 'Administrator', permissions: ['users:delete', 'billing:manage'], organizationId: orgA.id,
  } as Role);
  const viewerRole = await ds.getRepository(Role).save({
    name: 'Viewer', permissions: ['invoices:read'], organizationId: orgB.id,
  } as Role);

  // One identity, created by the first tenant.
  const user = await ds.getRepository(User).save({
    firstName: 'Ana', lastName: 'Pérez', email, organizationId: orgA.id, roles: [adminRole],
  } as unknown as User);
  await membership.grant(user.id, orgA.id);

  // The second tenant adds the SAME person. This is the insert that used to fail.
  user.roles = [adminRole, viewerRole];
  await ds.getRepository(User).save(user);
  await membership.grant(user.id, orgB.id);

  const rows = await ds.getRepository(User).findBy({ email });
  check('one user row for the person, not one per tenant', rows.length === 1, `${rows.length} row(s)`);

  const memberships = await membership.listFor(user.id, orgA.id);
  check('belongs to both tenants', memberships.length === 2, memberships.map((m) => m.legalName).join(', '));
  check('the active tenant is marked', memberships.filter((m) => m.isActive).length === 1);

  check('membership check is per tenant', await membership.isMember(user.id, orgB.id));
  check(
    'a tenant they do not belong to is refused',
    !(await membership.isMember(user.id, '00000000-0000-4000-8000-000000000000')),
  );

  // The property that matters most: rights do not travel between tenants.
  const cached: CachedUser = {
    id: user.id, email, firstName: 'Ana', lastName: 'Pérez', status: UserStatus.ACTIVE,
    organizationId: orgA.id, tokenVersion: 0, isTwoFactorEnabled: false,
    roleAssignments: [
      { name: adminRole.name, organizationId: orgA.id, permissions: adminRole.permissions },
      { name: viewerRole.name, organizationId: orgB.id, permissions: viewerRole.permissions },
    ],
  };

  const inA = UserIdentityService.permissionsFor(cached, orgA.id);
  const inB = UserIdentityService.permissionsFor(cached, orgB.id);

  check('administrator rights apply in the tenant that granted them', inA.includes('users:delete'));
  check('and NOT in the other tenant', !inB.includes('users:delete'), `in B: [${inB.join(', ')}]`);
  check('the viewer right applies only in its own tenant', inB.includes('invoices:read') && !inA.includes('invoices:read'));

  // The foreign key is real now. Asked with a new row: a change of an existing person's home is
  // refused before the key is consulted (below), and would prove the wrong thing.
  const refusal = async (sql: string, parameters: unknown[]) =>
    ds.query(sql, parameters).then(
      () => null,
      (error: { code?: string; message?: string }) => error,
    );
  const fk = await refusal(
    `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('Sin', 'Empresa', $1, '00000000-0000-4000-8000-000000000000')`,
    [`no-tenant-${stamp}@example.com`],
  );
  check('users.organization_id cannot reference a non-existent tenant', fk?.code === '23503', fk?.code ?? 'accepted');

  // A home moves only when the person leaves it (`membership_leave`, UserRowSecurity1790201900000):
  // writing the column, even to a company they belong to, is refused in this version's sessions.
  const moved = await refusal(`UPDATE users SET organization_id = $2 WHERE id = $1`, [user.id, orgB.id]);
  check(
    'a home company is not moved by writing the row',
    moved?.code === '42501' && /moves only when they leave it/.test(moved.message ?? ''),
    moved ? `${moved.code}: ${moved.message}` : 'accepted',
  );
  check('and the membership of the home company is the database\'s', await membership.isMember(user.id, orgA.id));

  await ds.getRepository(User).delete({ id: user.id });
  await ds.getRepository(Role).delete({ id: adminRole.id });
  await ds.getRepository(Role).delete({ id: viewerRole.id });
  // The two tenants too, and with them the customers the database placed them in.
  await ds.getRepository(Organization).delete([orgA.id, orgB.id]);

  console.log(failures.length ? `\nFAILURES:\n${failures.join('\n')}` : '\nCROSS-TENANT MEMBERSHIP WORKS END TO END');
  await app.close();
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
