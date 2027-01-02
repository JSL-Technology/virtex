import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { createDefaultTenantRoles } from '../../roles/tenant-roles.provisioning';
import { Organization } from '../../organizations/entities/organization.entity';
import { User, UserStatus } from '../../users/entities/user.entity/user.entity';
import type { HumanVerifier } from '../captcha/human-verification';
import type { MfaOrchestratorService } from './mfa-orchestrator.service';
import type { PasswordService } from './password.service';
import { FounderIdentity, SignupIdentityService } from './signup-identity.service';
import { stampTenantOnTransaction } from '../../shared/tenancy/tenant-job';

/**
 * What onboarding asks of Identity to found a company (ARQ-07), over the real tables: a new person
 * becomes a verified account; somebody who already uses the product gains the new company's
 * administrator role and nothing else.
 */
describeWithDb('SignupIdentityService', () => {
  jest.setTimeout(120_000);

  // AUDIT-005: `ds` is the application role (RLS on), `admin` writes the fixtures.

  let db: AppRoleHarness;

  let ds: DataSource;

  let admin: DataSource;
  const orgs: string[] = [];
  const email = `qa-founder-${randomUUID()}@virtex.test`;
  const identity = new SignupIdentityService(
    { get: () => true } as unknown as ConfigService,
    {} as HumanVerifier,
    {} as MfaOrchestratorService,
    {} as JwtService,
    {} as PasswordService,
  );

  /**
   * A signup as `TenantOnboardingService.materializeAccount` runs it: one transaction, the founder
   * prepared before the company exists, then the company stamped on the transaction
   * (`OrganizationsService.create` does it), its default roles, and the founder enrolled in it.
   */
  const signUp = async (label: string, data: FounderIdentity) => {
    const id = await createTestOrganization(admin, label);
    orgs.push(id);
    const organization = await ds.getRepository(Organization).findOneByOrFail({ id });
    return ds.transaction(async (tx) => {
      const founder = await identity.prepareFounder(tx, data);
      await stampTenantOnTransaction(tx, id);
      const { administrator } = await createDefaultTenantRoles(tx, id);
      const user = { id: await founder.enrol(organization, administrator) };
      return { founder, user, organization, administrator };
    });
  };
  /** Their credentials, read as them: they are theirs (`UserSecurityRowSecurity1790201800000`). */
  const passwordOf = async (userId: string) =>
    (
      await db.asPerson(userId, (m) => m.query(`SELECT password_hash FROM user_security WHERE user_id = $1`, [userId]))
    )[0]?.password_hash as string | undefined;
  // Read by the administrator: every company's assignments of the person.
  const rolesOf = async (userId: string) =>
    (
      await admin.query<Array<{ organization_id: string; name: string }>>(
        `SELECT r.organization_id, r.name FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 ORDER BY r.organization_id`,
        [userId],
      )
    ).map((row) => `${row.organization_id}:${row.name}`);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ app: ds, admin } = db);
  });
  afterAll(async () => {
    await admin.query(`DELETE FROM users WHERE email = $1`, [email]);
    for (const id of orgs.slice(1)) await admin.query(`DELETE FROM organizations WHERE id = $1`, [id]);
    await dropTestOrganization(admin, orgs[0]);
  });

  afterAll(() => db?.close());

  it('a new person: a verified, active account in the company they founded, with the hash they chose', async () => {
    const { founder, user, ...first } = await signUp('QA-arq07-founder-first', {
      email,
      firstName: 'QA',
      lastName: 'Fundador',
      phone: null,
      phoneVerified: false,
      passwordHash: 'argon-hash-of-the-first-signup',
    });
    expect(founder.isNewIdentity).toBe(true);

    // Read by the administrator: the transaction above no longer acts for anyone.
    const stored = await admin.getRepository(User).findOneOrFail({ where: { id: user.id } });
    expect(stored).toMatchObject({ email, organizationId: first.organization.id, isEmailVerified: true, status: UserStatus.ACTIVE });
    // Written as the person the signup created, in its transaction: one row, with their hash.
    expect(await passwordOf(user.id)).toBe('argon-hash-of-the-first-signup');
    expect(await admin.query(`SELECT count(*)::int AS rows FROM user_security WHERE user_id = $1`, [user.id])).toEqual([{ rows: 1 }]);
    expect(await rolesOf(user.id)).toEqual([`${first.organization.id}:${first.administrator.name}`]);
  });

  it('somebody who already uses the product: the same identity, the new company’s administrator role, nothing else touched', async () => {
    const [before] = await admin.getRepository(User).find({ where: { email } });
    const passwordBefore = await passwordOf(before.id);
    const rolesBefore = await rolesOf(before.id);

    const { founder, user, ...second } = await signUp('QA-arq07-founder-second', {
      email,
      firstName: 'Otro',
      lastName: 'Nombre',
      phone: '+18095550000',
      phoneVerified: true,
      passwordHash: 'a-hash-that-must-never-replace-theirs',
    });
    expect(founder.isNewIdentity).toBe(false);
    expect(user.id).toBe(before.id);

    const after = await admin.getRepository(User).findOneOrFail({ where: { id: before.id } });
    // Their password, name, phone and home company are theirs; founding a company changes none of it.
    expect(passwordBefore).toBe('argon-hash-of-the-first-signup');
    expect(await passwordOf(before.id)).toBe(passwordBefore);
    expect([after.firstName, after.phone, after.organizationId]).toEqual([before.firstName, before.phone, before.organizationId]);
    // The roles they had are kept, and the new one is scoped to the new company.
    expect(await rolesOf(before.id)).toEqual(
      [...rolesBefore, `${second.organization.id}:${second.administrator.name}`].sort(),
    );
  });
});
