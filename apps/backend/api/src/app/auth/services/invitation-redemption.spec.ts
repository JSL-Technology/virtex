import { DataSource } from 'typeorm';
import { User, UserStatus } from '../../users/entities/user.entity/user.entity';
import { PasswordRecoveryService } from './password-recovery.service';
import { CredentialStore } from '../../users/persistence/credential-store';
import { PeopleDirectory } from '../../users/persistence/people-directory';
import { createHash } from 'node:crypto';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * Redeeming an invitation, against a real Postgres: what was wrong lived in what TypeORM writes.
 *
 *  - The token was "cleared" by assigning `undefined`, which TypeORM leaves out of the UPDATE, so
 *    the hash stayed in the row after it had served its purpose.
 *  - Two concurrent redemptions of the same link could both find the pending row and both set a
 *    password. The token is now consumed by one conditional UPDATE, which exactly one wins.
 *  - The password they chose is theirs: written as them, in the transaction that consumes the
 *    link, into the credentials row the database opened with them (`UserSecurityRowSecurity1790201800000`).
 *  - Nobody is signed in to find whose link it is, and the person's row is theirs: the holder is
 *    found and the invitation spent through bounded functions (`UserRowSecurity1790201900000`).
 */
describeWithDb('invitation redemption', () => {
  jest.setTimeout(120_000);

  // AUDIT-005: everything, fixtures included, as the application role (RLS on): the company is
  // created as signup creates it, and the invited person as the company that invites them.
  let db: AppRoleHarness;
  let ds: DataSource;
  let org: { id: string };
  let service: PasswordRecoveryService;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ app: ds } = db);
    org = { id: await createTestOrganization(db.admin, 'INV') };

    const passwordService = {
      assertNotBreached: jest.fn().mockResolvedValue(undefined),
      hash: jest.fn().mockResolvedValue('argon2id$test'),
    };
    // The repository production injects: it follows the unit of work's connection, so the link is
    // consumed in the transaction that writes the password.
    service = new PasswordRecoveryService(
      db.uow.getRepository(User),
      {} as never,
      { invalidate: jest.fn().mockResolvedValue(undefined) } as never,
      passwordService as never,
      {} as never,
      {} as never,
      db.uow,
      new CredentialStore(db.uow),
      new PeopleDirectory(db.uow),
    );
  });

  afterAll(async () => {
    // Every company the suite created, then the data source once: none was ever deleted (F-31).
    await deleteTestOrganizations(db?.admin, org?.id);
    await db?.close();
  });

  async function invited(rawToken: string): Promise<User> {
    return db.asTenant(org.id, (manager) => manager.getRepository(User).save({
      firstName: 'Invitada',
      lastName: 'Prueba',
      email: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`,
      organizationId: org.id,
      status: UserStatus.PENDING,
      invitationToken: createHash('sha256').update(rawToken).digest('hex'),
      invitationTokenExpires: new Date(Date.now() + 60 * 60 * 1000),
    } as unknown as User));
  }

  it('clears the token in the database once redeemed', async () => {
    const raw = `tok-${Math.random().toString(36).slice(2)}`;
    const user = await invited(raw);

    expect(await service.setPasswordFromInvitation({ token: raw, password: 'Una-clave-larga-1' } as never)).toBe(user.id);

    const [row] = await db.admin.query(
      `SELECT "invitationToken", "invitationTokenExpires", status, is_email_verified FROM users WHERE id = $1`,
      [user.id],
    );
    expect(row.invitationToken).toBeNull();
    expect(row.invitationTokenExpires).toBeNull();
    expect(row.status).toBe(UserStatus.ACTIVE);
    expect(row.is_email_verified).toBe(true);
    const [credentials] = await db.admin.query(`SELECT password_hash FROM user_security WHERE user_id = $1`, [user.id]);
    expect(credentials).toEqual({ password_hash: 'argon2id$test' });
  });

  it('gives the link back when the password cannot be written', async () => {
    const raw = `tok-${Math.random().toString(36).slice(2)}`;
    const user = await invited(raw);
    // A person whose credentials row is missing: the invariant broken on purpose, by the owner.
    await db.admin.query(`DELETE FROM user_security WHERE user_id = $1`, [user.id]);

    await expect(service.setPasswordFromInvitation({ token: raw, password: 'Una-clave-larga-1' } as never)).rejects.toThrow(
      /every person has a row/,
    );

    const [row] = await db.admin.query(`SELECT "invitationToken" IS NOT NULL AS pending, status FROM users WHERE id = $1`, [user.id]);
    expect(row).toEqual({ pending: true, status: UserStatus.PENDING });
  });

  it('lets exactly one of two concurrent redemptions through', async () => {
    const raw = `tok-${Math.random().toString(36).slice(2)}`;
    await invited(raw);

    const results = await Promise.allSettled([
      service.setPasswordFromInvitation({ token: raw, password: 'Una-clave-larga-1' } as never),
      service.setPasswordFromInvitation({ token: raw, password: 'Otra-clave-larga-2' } as never),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });
});
