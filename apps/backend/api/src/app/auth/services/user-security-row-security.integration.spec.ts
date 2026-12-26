import { createHash, randomUUID } from 'node:crypto';
import { User } from '../../users/entities/user.entity/user.entity';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { UsersService } from '../../users/users.service';
import { CredentialStore } from '../../users/persistence/credential-store';
import { PeopleDirectory } from '../../users/persistence/people-directory';
import { actAsCreatedPersonWithin } from '../../shared/tenancy/tenant-job';
import { AccountUnlockService } from './account-unlock.service';
import { MfaOrchestratorService } from './mfa-orchestrator.service';
import { PasswordRecoveryService } from './password-recovery.service';
import { SecurityAnalysisService } from './security-analysis.service';
import { TwoFactorAuthService } from './two-factor-auth.service';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * `user_security` under its own policies (AUDIT-008, 5e), as the application's role.
 * `UserSecurityRowSecurity1790201800000`.
 *
 * Before, the table had no policy: a request of any company could read every person's password
 * hash and TOTP secret, or write them. Three defects of the paths around it are fixed here too, and
 * fixed by what is tested below: a second factor wrote back a backup code another request had spent
 * (F-08), one reset link reset a password twice (F-09), and the reset link's expiry was a
 * wall-clock time without a zone (F-10).
 */
describeWithDb('user_security row-level security', () => {
  jest.setTimeout(180_000);
  let db: AppRoleHarness;
  let home: string;
  let elsewhere: string;
  let alice: string;
  let bob: string;
  let credentials: CredentialStore;
  const people: string[] = [];
  const stamp = randomUUID().slice(0, 8);
  const sha256 = (secret: string) => createHash('sha256').update(secret).digest('hex');
  /**
   * The refusal asked for, and no other: a missing grant is also 42501, and must not pass for the
   * policy's or the function's own refusal.
   */
  const refusedWith = (code: string, saying?: RegExp) => (error: { code?: string; message?: string }) =>
    error.code === code && (!saying || saying.test(error.message ?? '')) ? 'refused' : String(error);

  /** A person, written as the administrator; their credentials row is the database's to create. */
  const person = async (name: string, organization: string) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ($1, 'QA', $2, $3) RETURNING id`,
      [name, `qa-credentials-${name}-${stamp}-${randomUUID().slice(0, 4)}@virtex.test`, organization],
    );
    people.push(id);
    return id as string;
  };
  const row = async (owner: string) =>
    (await db.admin.query(`SELECT * FROM user_security WHERE user_id = $1`, [owner]))[0] as Record<string, unknown> | undefined;
  const setRow = (owner: string, assignments: string, parameters: unknown[] = []) =>
    db.admin.query(`UPDATE user_security SET ${assignments} WHERE user_id = $1`, [owner, ...parameters]);
  /** Password verification and hashing as argon2id and the breach lookup take: tens of milliseconds each. */
  const pause = () => new Promise((resolve) => setTimeout(resolve, 60));
  /** What a case does not reach: each position named by the type it stands for. */
  const unused = {} as never;
  const passwords = {
    verify: async (hash: string, plain: string) => (await pause(), hash === `h:${plain}`),
    hash: async (plain: string) => (await pause(), `h:${plain}`),
    assertNotBreached: async () => pause(),
    needsRehash: () => false,
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    home = await createTestOrganization(db.admin, 'Credenciales');
    elsewhere = await createTestOrganization(db.admin, 'Credenciales B');
    alice = await person('alicia', home);
    bob = await person('bernardo', elsewhere);
    credentials = new CredentialStore(db.uow);
  });

  afterAll(async () => {
    if (people.length) await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [people]);
    await deleteTestOrganizations(db.admin, home, elsewhere);
    await db?.close();
  });

  it("keeps a person's credentials to themselves, and lets nobody remove them", async () => {
    const reach = async (m: { query: (sql: string, p?: unknown[]) => Promise<unknown> }) => ({
      seen: ((await m.query(`SELECT count(*)::int AS n FROM user_security WHERE user_id = $1`, [alice])) as Array<{ n: number }>)[0].n,
      changed: ((await m.query(`UPDATE user_security SET failed_login_attempts = 0 WHERE user_id = $1`, [alice])) as [unknown, number])[1],
      // Last: refused by its grants, it ends the transaction it runs in.
      removed: await m
        .query(`DELETE FROM user_security WHERE user_id = $1`, [alice])
        .then(() => 'removed', refusedWith('42501', /permission denied for table user_security/)),
    });
    for (const notHers of [
      (work: typeof reach) => db.asRequest(elsewhere, bob, work),
      (work: typeof reach) => db.asTenant(home, work),
      (work: typeof reach) => work(db.app),
    ]) {
      expect(await notHers(reach)).toEqual({ seen: 0, changed: 0, removed: 'refused' });
    }
    // Hers: she reads and changes her row, and does not remove it either: the application is not
    // granted DELETE (RetirePreviousVersionSessions1790202200000).
    expect(await db.asPerson(alice, reach)).toEqual({ seen: 1, changed: 1, removed: 'refused' });
    expect(await row(alice)).toBeDefined();
    // Nobody opens a row for someone else.
    const nobodyYet = randomUUID();
    await expect(
      db.asRequest(home, alice, (m) =>
        m.query(`INSERT INTO user_security (user_id) VALUES ($1)`, [nobodyYet]).then(() => 'written', refusedWith('42501', /row-level security/)),
      ),
    ).resolves.toBe('refused');
  });

  it('gives every person a row, created with them, and keeps the one a transaction wrote itself', async () => {
    // A person written in a statement of their own: the row is there when it ends.
    const plain = await db.asTenant(home, async (m) => {
      const [{ id }] = await m.query(`INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('Sola', 'QA', $1, $2) RETURNING id`, [
        `qa-credentials-sola-${stamp}@virtex.test`,
        home,
      ]);
      return id as string;
    });
    people.push(plain);
    expect(await row(plain)).toMatchObject({ user_id: plain, password_hash: null, token_version: 0, failed_login_attempts: 0 });

    // Written with its own row, as the onboarding writes its founder's: the trigger leaves it.
    const founder = await db.asTenant(home, (m) =>
      m.transaction(async (tx) => {
        const [{ id }] = await tx.query(`INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('Fundadora', 'QA', $1, $2) RETURNING id`, [
          `qa-credentials-fundadora-${stamp}@virtex.test`,
          home,
        ]);
        await actAsCreatedPersonWithin(tx, id, () => tx.save(tx.create(UserSecurity, { userId: id, passwordHash: 'h:elegida' })));
        // And the transaction is nobody's again.
        const [{ acting }] = await tx.query(`SELECT NULLIF(current_setting('app.current_user_id', true), '') AS acting`);
        expect(acting).toBeNull();
        return id as string;
      }),
    );
    people.push(founder);
    expect(await row(founder)).toMatchObject({ password_hash: 'h:elegida' });

    // Created and removed in one transaction: it commits, and no row is left.
    const gone = await db.asTenant(home, (m) =>
      m.transaction(async (tx) => {
        const [{ id }] = await tx.query(`INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('Fugaz', 'QA', $1, $2) RETURNING id`, [
          `qa-credentials-fugaz-${stamp}@virtex.test`,
          home,
        ]);
        // Removed as the application removes a person who belongs nowhere else (UsersService.remove).
        const [{ outcome }] = await tx.query(`SELECT public.membership_leave($1) AS outcome`, [id]);
        expect(outcome).toBe('gone');
        return id as string;
      }),
    );
    expect(await row(gone)).toBeUndefined();

    // Nobody else's transaction becomes the person it created.
    await expect(
      db.asRequest(home, alice, (m) => m.transaction((tx) => actAsCreatedPersonWithin(tx, bob, async () => 'acted'))),
    ).rejects.toThrow(/acts for person/);
    await expect(actAsCreatedPersonWithin(db.app.manager, bob, async () => 'acted')).rejects.toThrow(/caller's transaction/);
  });

  it('reads what a password sign-in compares through its function, and nothing else of the row', async () => {
    await setRow(alice, `password_hash = 'h:de-alicia', lockout_until = now() + interval '3 minutes'`);
    const users = new UsersService(
      db.uow.getRepository(User),
      db.uow.getRepository(Organization),
      unused, unused, unused, unused, unused, unused, db.uow, unused, unused, unused, unused,
      credentials,
      new PeopleDirectory(db.uow),
    );
    const email = (await db.admin.query(`SELECT email FROM users WHERE id = $1`, [alice]))[0].email;
    const candidate = await users.findCredentialsForSignIn(email);
    expect(candidate).toMatchObject({ id: alice, credential: { passwordHash: 'h:de-alicia' } });
    expect(candidate?.credential?.lockoutUntil?.getTime()).toBeGreaterThan(Date.now());
    expect(candidate).not.toHaveProperty('security');
    expect(await users.findCredentialsForSignIn(`nadie-${stamp}@virtex.test`)).toBeNull();
    // Nobody signed in reads the hash through the function, and not from the table.
    expect(await db.app.query(`SELECT credential_hash FROM user_sign_in_credential($1)`, [alice])).toEqual([{ credential_hash: 'h:de-alicia' }]);
    expect(await db.app.query(`SELECT password_hash FROM user_security WHERE user_id = $1`, [alice])).toEqual([]);
    await setRow(alice, `password_hash = NULL, lockout_until = NULL`);
  });

  /**
   * F-11. The attempt that engages the lock is the one that e-mails the owner an unlock link, and
   * each link issued replaces the one before. At 035ef052, ten bursts of ten concurrent failures
   * had 3 to 6 attempts each claim to have engaged it — as many e-mails, all but the last with a
   * dead link — because the state "was it locked?" came from a subquery's snapshot taken before
   * the row lock was waited for.
   */
  it('counts a burst of failed attempts without losing one, and tells exactly one that it engaged the lock', async () => {
    const analysis = new SecurityAnalysisService(unused, unused, unused, unused, unused, unused, unused, db.uow, credentials);
    for (let burst = 0; burst < 5; burst++) {
      await setRow(alice, `failed_login_attempts = 0, lockout_until = NULL`);
      const outcomes = await Promise.all(Array.from({ length: 10 }, () => analysis.handleFailedLoginAttempt(alice)));
      expect(outcomes.filter((o) => o.lockedNow)).toHaveLength(1);
      const after = await row(alice);
      expect(after).toMatchObject({ failed_login_attempts: 10 });
      expect((after?.lockout_until as Date).getTime()).toBeGreaterThan(Date.now());
    }
    // A budget out of bounds is refused, not applied.
    await expect(
      db.app.query(`SELECT * FROM user_sign_in_failed($1, 0, 900)`, [alice]).then(() => 'counted', refusedWith('22023', /budget of 1 to 100/)),
    ).resolves.toBe('refused');

    // A successful authentication clears it, as the person; with nothing to clear it writes nothing.
    await analysis.resetLoginAttempts({ id: alice } as User);
    expect(await row(alice)).toMatchObject({ failed_login_attempts: 0, lockout_until: null });
    const [{ xmin: before }] = await db.admin.query(`SELECT xmin::text FROM user_security WHERE user_id = $1`, [alice]);
    await analysis.resetLoginAttempts({ id: alice } as User);
    const [{ xmin: untouched }] = await db.admin.query(`SELECT xmin::text FROM user_security WHERE user_id = $1`, [alice]);
    expect(untouched).toBe(before);
  });

  it('issues an unlock link only while the account is locked, and redeems it once', async () => {
    const sent = jest.fn();
    const unlocks = new AccountUnlockService(
      credentials,
      { sendAccountLockedEmail: sent } as never,
      { clearUserSession: async () => undefined } as never,
      { get: async () => undefined, set: async () => undefined } as never,
    );
    const hers = { id: alice, email: 'alicia@virtex.test', firstName: 'Alicia' };
    await setRow(alice, `lockout_until = NULL, unlock_token = NULL`);
    await unlocks.notifyLocked(hers, { force: true });
    expect(sent).not.toHaveBeenCalled();
    expect(await row(alice)).toMatchObject({ unlock_token: null });

    await setRow(alice, `failed_login_attempts = 5, lockout_until = now() + interval '10 minutes'`);
    await unlocks.notifyLocked(hers, { force: true });
    expect(sent).toHaveBeenCalledTimes(1);
    const [, rawToken, minutes] = sent.mock.calls[0];
    expect(minutes).toBe(10);
    expect(await row(alice)).toMatchObject({ unlock_token: sha256(rawToken) });

    await unlocks.unlock(rawToken);
    expect(await row(alice)).toMatchObject({ failed_login_attempts: 0, lockout_until: null, unlock_token: null, unlock_token_expires: null });
    await expect(unlocks.unlock(rawToken)).rejects.toMatchObject({ messageKey: 'auth.unlock_link_invalid_or_expired' });

    // A link that lapsed unlocks nothing.
    await setRow(alice, `lockout_until = now() + interval '10 minutes', unlock_token = $2, unlock_token_expires = now() - interval '1 second'`, [
      sha256('caducado'),
    ]);
    await expect(unlocks.unlock('caducado')).rejects.toMatchObject({ messageKey: 'auth.unlock_link_invalid_or_expired' });
    await setRow(alice, `lockout_until = NULL, failed_login_attempts = 0, unlock_token = NULL, unlock_token_expires = NULL`);
  });

  it("sends a reset link to anyone who asks for an address, and in a company's request only to a person whose home it is", async () => {
    expect(await credentials.issuePasswordReset(alice, sha256('olvido'), 900)).toBe(true);
    expect(await db.asRequest(home, bob, () => credentials.issuePasswordReset(alice, sha256('su-empresa'), 3600))).toBe(true);
    // Her own request, in a company that is not her home.
    expect(await db.asRequest(elsewhere, alice, () => credentials.issuePasswordReset(alice, sha256('ella-misma'), 900))).toBe(true);
    await expect(
      db
        .asRequest(elsewhere, bob, () => credentials.issuePasswordReset(alice, sha256('otra-empresa'), 3600))
        .then(() => 'issued', refusedWith('42501', /only to a person whose home it is/)),
    ).resolves.toBe('refused');
    expect(await row(alice)).toMatchObject({ password_reset_token: sha256('ella-misma') });
    await expect(
      credentials.issuePasswordReset(alice, 'not-a-hash', 900).then(() => 'issued', refusedWith('22023', /SHA-256/)),
    ).resolves.toBe('refused');
    await setRow(alice, `password_reset_token = NULL, password_reset_expires = NULL`);
  });

  it('F-09: one reset link resets the password once, however many requests present it', async () => {
    await setRow(alice, `password_hash = 'h:vieja', password_reset_token = $2, password_reset_expires = now() + interval '15 minutes'`, [
      sha256('un-enlace'),
    ]);
    const [{ token_version: versionBefore }] = await db.admin.query(`SELECT token_version FROM user_security WHERE user_id = $1`, [alice]);
    const recovery = new PasswordRecoveryService(
      db.uow.getRepository(User),
      unused,
      { clearUserSession: async () => undefined } as never,
      passwords as never,
      unused,
      { terminateAllSessions: async () => undefined } as never,
      db.uow,
      credentials,
      new PeopleDirectory(db.uow),
    );
    const outcomes = await Promise.all(
      ['primera-nueva', 'segunda-nueva', 'tercera-nueva'].map((password) =>
        recovery.resetPassword({ token: 'un-enlace', password } as never).then(
          () => `reset:${password}`,
          (error: { messageKey?: string }) => `refused:${error.messageKey}`,
        ),
      ),
    );
    const reset = outcomes.filter((o) => o.startsWith('reset:'));
    expect(reset).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'refused:auth.verification_token_invalid_or_expired')).toHaveLength(2);
    const after = await row(alice);
    expect(after).toMatchObject({
      password_hash: `h:${reset[0].slice('reset:'.length)}`,
      password_reset_token: null,
      password_reset_expires: null,
      token_version: versionBefore + 1,
    });
    // A link nobody holds, or one that lapsed, resets nothing.
    await expect(recovery.resetPassword({ token: 'ninguno', password: 'x' } as never)).rejects.toMatchObject({
      messageKey: 'auth.verification_token_invalid_or_expired',
    });
  });

  it('F-08: completing a second factor never writes back a backup code another request spent', async () => {
    await setRow(alice, `is_two_factor_enabled = true, backup_codes = $2::jsonb, failed_login_attempts = 2`, [
      JSON.stringify(['h:XXXX-XXXX', 'h:YYYY-YYYY']),
    ]);
    const principal = (await db.asPerson(alice, (m) => m.getRepository(User).findOne({ where: { id: alice }, relations: ['security'] })))!;
    // Another request spends Y meanwhile.
    await setRow(alice, `backup_codes = '["h:XXXX-XXXX"]'::jsonb`);
    const twoFactor = new TwoFactorAuthService(
      db.uow.getRepository(User),
      db.uow.getRepository(UserSecurity),
      unused,
      { clearUserSession: async () => undefined } as never,
      unused,
      passwords as never,
    );
    const issued = jest.fn(async () => ({ issued: true }));
    const mfa = new MfaOrchestratorService(
      unused, unused, unused, unused,
      { validateTwoFactorCode: async () => false, handleFailedLoginAttempt: async () => ({ lockedNow: false }) } as never,
      { record: async () => undefined } as never,
      { generateAuthResponse: issued } as never,
      unused,
      twoFactor,
      unused, unused, unused, unused,
      db.uow,
    );
    await mfa.complete2faLogin(principal, 'XXXX-XXXX');
    expect(issued).toHaveBeenCalledTimes(1);
    expect(await row(alice)).toMatchObject({ backup_codes: [] });
    await setRow(alice, `is_two_factor_enabled = false, backup_codes = NULL, failed_login_attempts = 0`);
  });

  it('F-10: the reset link expires at an instant, whatever the time zone of whoever reads it', async () => {
    expect(await credentials.issuePasswordReset(alice, sha256('zona'), 900)).toBe(true);
    const [{ data_type: type }] = await db.admin.query(
      `SELECT data_type FROM information_schema.columns WHERE table_name = 'user_security' AND column_name = 'password_reset_expires'`,
    );
    expect(type).toBe('timestamp with time zone');
    const left = [];
    for (const zone of ['UTC', 'America/Santo_Domingo', 'Pacific/Kiritimati']) {
      left.push(
        await db.admin.transaction(async (tx) => {
          await tx.query(`SELECT set_config('TimeZone', $1, true)`, [zone]);
          const [{ seconds }] = await tx.query(
            `SELECT round(extract(epoch FROM password_reset_expires - now()))::int AS seconds FROM user_security WHERE user_id = $1`,
            [alice],
          );
          return seconds as number;
        }),
      );
    }
    expect(Math.max(...left) - Math.min(...left)).toBeLessThanOrEqual(1);
    expect(left[0]).toBeGreaterThan(890);
    expect(await credentials.passwordResetHolder(sha256('zona'))).toBe(alice);
    await setRow(alice, `password_reset_token = NULL, password_reset_expires = NULL`);
  });

  it('upgrades a hash only over the one that verified, as the person', async () => {
    await setRow(alice, `password_hash = 'h:cambiada-mientras-tanto'`);
    expect(await credentials.upgradePasswordHash(alice, 'h:la-que-verifico', 'h:mejorada')).toBe(false);
    expect(await row(alice)).toMatchObject({ password_hash: 'h:cambiada-mientras-tanto' });
    await setRow(alice, `password_hash = 'h:la-que-verifico'`);
    expect(await credentials.upgradePasswordHash(alice, 'h:la-que-verifico', 'h:mejorada')).toBe(true);
    expect(await row(alice)).toMatchObject({ password_hash: 'h:mejorada' });
    await setRow(alice, `password_hash = NULL`);
  });

  it("lets the credentials' function owner nothing but what the functions need", async () => {
    const [owner] = await db.admin.query(`SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'virtex_user_credentials'`);
    expect(owner).toEqual({ rolcanlogin: false, rolbypassrls: false, rolsuper: false });
    expect(
      await db.admin.query(
        `SELECT table_name, privilege_type, string_agg(column_name, ',' ORDER BY column_name) AS columns
           FROM information_schema.column_privileges WHERE grantee = 'virtex_user_credentials'
          GROUP BY table_name, privilege_type ORDER BY table_name, privilege_type`,
      ),
    ).toEqual([
      {
        table_name: 'user_security',
        privilege_type: 'INSERT',
        columns: 'user_id',
      },
      {
        table_name: 'user_security',
        privilege_type: 'SELECT',
        columns:
          'failed_login_attempts,id,lockout_until,password_hash,password_reset_expires,password_reset_token,unlock_token,unlock_token_expires,user_id',
      },
      {
        table_name: 'user_security',
        privilege_type: 'UPDATE',
        columns: 'failed_login_attempts,lockout_until,password_reset_expires,password_reset_token,unlock_token,unlock_token_expires',
      },
      { table_name: 'users', privilege_type: 'SELECT', columns: 'id,organization_id' },
    ]);
    expect(await db.admin.query(`SELECT table_name FROM information_schema.table_privileges WHERE grantee = 'virtex_user_credentials'`)).toEqual([]);
  });
});
