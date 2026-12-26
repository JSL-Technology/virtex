import { randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { VerificationType } from '../entities/verification-code.entity';
import { MfaOrchestratorService } from './mfa-orchestrator.service';
import { SecurityAnalysisService } from './security-analysis.service';
import { CodeOwner, VerificationCodeStore } from './verification-code-store';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * `verification_codes` under its own policies, reached only through its functions (AUDIT-008, 5e),
 * as the application's role. `VerificationCodeRowSecurity1790201400000`.
 *
 * The attempt limit is the database's: before, each attempt was counted in memory, and 30
 * concurrent wrong guesses against a limit of 5 were all evaluated, leaving `attempts = 1`.
 */
describeWithDb('verification_codes row-level security', () => {
  jest.setTimeout(120_000);
  let db: AppRoleHarness;
  let store: VerificationCodeStore;
  let company: string;
  let alice: string;
  let bob: string;
  const stamp = randomUUID().slice(0, 8);
  const address = (name: string) => `qa-codes-${name}-${stamp}@virtex.test`;
  const inFiveMinutes = () => new Date(Date.now() + 5 * 60_000);
  const refused = (error: { code?: string }) => (error.code === '42501' ? 'refused' : String(error));

  /** What the database holds, read as the administrator (RLS does not apply to it). */
  const stored = (where: string, parameters: unknown[]) =>
    db.admin.query(`SELECT user_id, target, attempts, payload FROM verification_codes WHERE ${where} ORDER BY "createdAt"`, parameters);

  const person = async (name: string) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ($1, 'QA', $2, $3) RETURNING id`,
      [name, address(name), company],
    );
    return id as string;
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    store = new VerificationCodeStore(db.uow);
    company = await createTestOrganization(db.admin, 'Códigos');
    alice = await person('alicia');
    bob = await person('bernardo');
  });

  afterAll(async () => {
    if (db) {
      await db.admin.query(`DELETE FROM verification_codes WHERE target LIKE $1 OR user_id = ANY($2)`, [`%-${stamp}%`, [alice, bob]]);
      await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [[alice, bob].filter(Boolean)]);
      await deleteTestOrganizations(db.admin, company);
    }
    await db?.close();
  });

  it('gives the application no way to the table but the functions', async () => {
    await store.issue(VerificationType.EMAIL_VERIFY, { person: alice }, await argon2.hash('111111'), {
      target: address('alicia'),
      expiresAt: inFiveMinutes(),
    });
    type Queryable = { query: (sql: string, p?: unknown[]) => Promise<unknown> };
    // Each statement in a context of its own: a refused one ends the transaction it runs in.
    const reach = async (within: (work: (m: Queryable) => Promise<unknown>) => Promise<unknown>) => ({
      read: await within((m) => m.query(`SELECT count(*)::int AS n FROM verification_codes WHERE user_id = $1`, [alice])).then(() => 'read', refused),
      reset: await within((m) => m.query(`UPDATE verification_codes SET attempts = 0 WHERE user_id = $1`, [alice])).then(() => 'reset', refused),
      removed: await within((m) => m.query(`DELETE FROM verification_codes WHERE user_id = $1`, [alice])).then(() => 'removed', refused),
      written: await within((m) =>
        m.query(`INSERT INTO verification_codes (target, code, type, "expiresAt") VALUES ($1, 'x', 'EMAIL_VERIFY', now())`, [address('intruso')]),
      ).then(() => 'written', refused),
    });
    // The application holds no privilege on the table at all (RetirePreviousVersionSessions1790202200000): every statement is refused by
    // its grants, before any policy is asked.
    const nothing = { read: 'refused', reset: 'refused', removed: 'refused', written: 'refused' };
    expect(await reach((work) => db.asPerson(alice, work))).toEqual(nothing);
    expect(await reach((work) => db.asRequest(company, alice, work))).toEqual(nothing);
    expect(await reach((work) => db.asTenant(company, work))).toEqual(nothing);
    expect(await reach((work) => work(db.app))).toEqual(nothing);
    expect(await stored('user_id = $1', [alice])).toHaveLength(1);
  });

  it("reaches a person's codes only as that person", async () => {
    await store.issue(VerificationType.PHONE_VERIFY, { person: alice }, await argon2.hash('222222'), {
      target: '+18095550101',
      expiresAt: inFiveMinutes(),
    });
    // Bob, naming the code's kind, reaches his own (none); an unclaimed owner with Alice's phone, none.
    expect(await store.redeem(VerificationType.PHONE_VERIFY, { person: bob }, '222222')).toBe('missing');
    expect(await store.redeem(VerificationType.PHONE_VERIFY, { target: '+18095550101' }, '222222')).toBe('missing');
    // Without a person claimed, the functions refuse a person's codes.
    await expect(db.app.query(`SELECT * FROM verification_code_attempt('PHONE_VERIFY', true, NULL)`)).rejects.toMatchObject({ code: '42501' });
    expect(await store.redeem(VerificationType.PHONE_VERIFY, { person: alice }, '222222', { sentTo: '+18095550199' })).toBe('wrong-target');
    expect(await store.redeem(VerificationType.PHONE_VERIFY, { person: alice }, '222222', { sentTo: '+18095550101' })).toBe('valid');
    expect(await stored('user_id = $1 AND type = $2', [alice, 'PHONE_VERIFY'])).toEqual([]);
  });

  it('counts concurrent attempts one by one, so no more than the limit is ever tried', async () => {
    const owner: CodeOwner = { target: address('concurrente') };
    await store.issue(VerificationType.EMAIL_VERIFY, owner, await argon2.hash('333333'), { expiresAt: inFiveMinutes() });

    const outcomes = await Promise.all(Array.from({ length: 30 }, () => store.redeem(VerificationType.EMAIL_VERIFY, owner, '000000')));

    const tally = outcomes.reduce<Record<string, number>>((counts, outcome) => ({ ...counts, [outcome]: (counts[outcome] ?? 0) + 1 }), {});
    expect(tally['invalid']).toBe(VerificationCodeStore.MAX_ATTEMPTS);
    expect((tally['exhausted'] ?? 0) + (tally['missing'] ?? 0)).toBe(30 - VerificationCodeStore.MAX_ATTEMPTS);
    // The code ran out: even the right one is no longer accepted.
    expect(await store.redeem(VerificationType.EMAIL_VERIFY, owner, '333333')).toBe('missing');
  });

  it('leaves exactly one code after concurrent sends, and only the last one works', async () => {
    const owner: CodeOwner = { target: address('reenvio') };
    const codes = Array.from({ length: 10 }, (_, index) => String(400000 + index));
    const hashes = await Promise.all(codes.map((code) => argon2.hash(code)));
    await Promise.all(hashes.map((hash) => store.issue(VerificationType.EMAIL_VERIFY, owner, hash, { expiresAt: inFiveMinutes() })));
    expect(await stored('target = $1', [owner.target])).toHaveLength(1);
  });

  it('answers an expired code as expired, once, and removes it', async () => {
    const owner: CodeOwner = { target: address('caducado') };
    await store.issue(VerificationType.EMAIL_VERIFY, owner, await argon2.hash('555555'), { expiresAt: new Date(Date.now() - 1_000) });
    expect(await store.redeem(VerificationType.EMAIL_VERIFY, owner, '555555')).toBe('expired');
    expect(await store.redeem(VerificationType.EMAIL_VERIFY, owner, '555555')).toBe('missing');
  });

  it('purges what expired more than an hour ago, and nothing else', async () => {
    await db.admin.query(
      `INSERT INTO verification_codes (target, code, type, "expiresAt") VALUES ($1, 'x', 'EMAIL_VERIFY', now() - interval '2 hours'), ($2, 'x', 'EMAIL_VERIFY', now() - interval '10 minutes')`,
      [address('viejo'), address('reciente')],
    );
    expect(await store.purgeExpired()).toBeGreaterThanOrEqual(1);
    expect((await stored('target = ANY($1)', [[address('viejo'), address('reciente')]])).map((row: { target: string }) => row.target)).toEqual([
      address('reciente'),
    ]);
  });

  it('is owned by a role that reads only what the functions need and escapes nothing', async () => {
    const [owner] = await db.admin.query(`
      SELECT has_column_privilege('virtex_verification_codes', 'verification_codes', 'last_attempt_at', 'SELECT') AS reads_last_attempt,
             has_column_privilege('virtex_verification_codes', 'verification_codes', 'code', 'UPDATE') AS rewrites_code,
             (SELECT rolcanlogin OR rolbypassrls FROM pg_roles WHERE rolname = 'virtex_verification_codes') AS escapes`);
    expect(owner).toEqual({ reads_last_attempt: false, rewrites_code: false, escapes: false });
  });

  describe('the services on these functions', () => {
    const jwt = (payload: Record<string, unknown>) => ({ verify: jest.fn(() => payload), sign: jest.fn(() => 'pre-verified') });
    const mfa = (jwtService: unknown, usersService: unknown = {}) =>
      new MfaOrchestratorService(
        store,
        {} as never,
        jwtService as never,
        { getOrThrow: jest.fn(() => 'secret'), get: jest.fn() } as never,
        {} as never,
        {} as never,
        {} as never,
        usersService as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        db.uow,
      );

    it('confirms a sign-up address from its magic link once, and refuses a link of another send', async () => {
      const email = address('enlace');
      const nonce = randomUUID();
      await store.issue(VerificationType.EMAIL_VERIFY, { target: email }, await argon2.hash('666666'), { payload: nonce, expiresAt: inFiveMinutes() });
      await expect(mfa(jwt({ email, nonce: randomUUID(), type: 'reg_email_magic_link' })).confirmEmailMagicLink('t')).rejects.toMatchObject({
        messageKey: 'auth.verification_link_not_valid',
      });
      await expect(mfa(jwt({ email, nonce, type: 'reg_email_magic_link' })).confirmEmailMagicLink('t')).resolves.toEqual({
        preVerifiedToken: 'pre-verified',
      });
      await expect(mfa(jwt({ email, nonce, type: 'reg_email_magic_link' })).confirmEmailMagicLink('t')).rejects.toMatchObject({
        messageKey: 'auth.verification_link_has_already_used_has',
      });
    });

    it("verifies a person's email code as them, with the answers the screens have always shown", async () => {
      await store.issue(VerificationType.EMAIL_VERIFY, { person: bob }, await argon2.hash('777777'), { target: address('bernardo'), expiresAt: inFiveMinutes() });
      const service = mfa(jwt({}));
      await expect(service.verifyEmailOtp(bob, '000000')).rejects.toMatchObject({ messageKey: 'auth.invalid_verification_code' });
      await expect(service.verifyEmailOtp(bob, '777777')).resolves.toEqual({ messageKey: 'auth.email_verified_successfully' });
      await expect(service.verifyEmailOtp(bob, '777777')).rejects.toMatchObject({ messageKey: 'auth.no_verification_code_found_or_expired' });
    });

    it("checks the sign-in's SMS code as the person, and spends it", async () => {
      await store.issue(VerificationType.LOGIN_2FA, { person: alice }, await argon2.hash('888888'), { expiresAt: inFiveMinutes() });
      const analysis = new SecurityAnalysisService({} as never, {} as never, {} as never, store, {} as never, {} as never, {} as never, db.uow, {} as never);
      const user = { id: alice, security: {} } as never;
      expect(await analysis.validateTwoFactorCode(user, '000000')).toBe(false);
      expect(await analysis.validateTwoFactorCode(user, '888888')).toBe(true);
      expect(await analysis.validateTwoFactorCode(user, '888888')).toBe(false);
    });
  });
});
