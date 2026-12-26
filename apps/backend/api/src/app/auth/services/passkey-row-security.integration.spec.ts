jest.mock('@simplewebauthn/server', () => ({
  generateRegistrationOptions: jest.fn(async () => ({ challenge: 'registration-challenge' })),
  verifyRegistrationResponse: jest.fn(),
  generateAuthenticationOptions: jest.fn(),
  verifyAuthenticationResponse: jest.fn(),
}));

import { randomUUID } from 'node:crypto';
import { verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { Passkey } from '../../users/entities/passkey.entity';
import { UserStatus } from '../../users/entities/user.entity/user.entity';
import { WebAuthnService } from './webauthn.service';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * `passkeys` under its own policies (AUDIT-008, 5e), as the application's role.
 *
 * A passkey is its person's: only they register, see, rename and revoke it. Before anybody is signed
 * in, the sign-in reads the one credential the authenticator presented through
 * `passkey_for_sign_in`, and records the sign-in as the person it has just proven.
 * `PasskeyRowSecurity1790201300000`.
 *
 * The signature check is the library's and is replaced here; what is proven is what the database
 * lets each step read and write.
 */
describeWithDb('passkeys row-level security', () => {
  jest.setTimeout(90_000);
  let db: AppRoleHarness;
  let company: string;
  let alice: string;
  let bob: string;
  let alicesKey: string;
  let bobsKey: string;
  const stamp = randomUUID().slice(0, 8);
  const credentialOf = (name: string) => `cred-${name}-${stamp}`;
  const refused = (error: { code?: string }) => (error.code === '42501' ? 'refused' : String(error));
  const affected = (result: unknown) => (result as [unknown, number])[1];

  const person = async (name: string) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id, status) VALUES ($1, 'QA', $2, $3, 'ACTIVE') RETURNING id`,
      [name, `qa-passkeys-${name}-${stamp}@virtex.test`, company],
    );
    return id as string;
  };
  const passkey = async (userId: string, name: string) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO passkeys ("credentialID", "publicKey", counter, transports, "userId", name) VALUES ($1, 'a2V5', 0, 'internal,hybrid', $2, $3) RETURNING id`,
      [credentialOf(name), userId, `Llave de ${name}`],
    );
    return id as string;
  };
  /** What the database holds, read as the administrator (RLS does not apply to it). */
  const stored = (id: string) =>
    db.admin
      .query(`SELECT counter, "lastUsedAt", "backedUp", "deviceType", name FROM passkeys WHERE id = $1`, [id])
      .then((rows: Array<Record<string, unknown>>) => rows[0]);

  const service = (principal: (id: string) => unknown) =>
    new WebAuthnService(
      db.uow.getRepository(Passkey),
      { findUserByIdForAuth: jest.fn(async (id: string) => principal(id)) } as never,
      { get: jest.fn().mockReturnValue(undefined) } as never,
      {
        get: jest.fn(async () => ({ challenge: 'stored-challenge' })),
        set: jest.fn(),
        del: jest.fn(),
      } as never,
      db.uow,
    );

  beforeAll(async () => {
    db = await openAppRoleHarness();
    company = await createTestOrganization(db.admin, 'Passkeys');
    alice = await person('Alicia');
    bob = await person('Bernardo');
    alicesKey = await passkey(alice, 'alicia');
    bobsKey = await passkey(bob, 'bernardo');
  });

  afterAll(async () => {
    if (db) {
      await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [[alice, bob].filter(Boolean)]);
      await deleteTestOrganizations(db.admin, company);
    }
    await db?.close();
  });

  describe('the policies', () => {
    it('show a person their own credentials, and nobody else any', async () => {
      const both = [alicesKey, bobsKey];
      const visible = (m: { query: (sql: string, p: unknown[]) => Promise<Array<{ id: string }>> }) =>
        m.query(`SELECT id FROM passkeys WHERE id = ANY($1)`, [both]).then((rows) => rows.map((row) => row.id));
      expect(await db.asPerson(alice, visible)).toEqual([alicesKey]);
      expect(await db.asRequest(company, bob, visible)).toEqual([bobsKey]);
      // A company's job, with no person: none, although both are its members.
      expect(await db.asTenant(company, visible)).toEqual([]);
      // Nobody claimed, as before a sign-in: none.
      expect(await db.app.query(`SELECT id FROM passkeys WHERE id = ANY($1)`, [both])).toEqual([]);
    });

    it("let nobody rename, revoke or register another person's credential", async () => {
      const fromAlice = await db.asPerson(alice, async (m) => ({
        renamed: affected(await m.query(`UPDATE passkeys SET name = 'mía' WHERE id = $1`, [bobsKey])),
        revoked: affected(await m.query(`DELETE FROM passkeys WHERE id = $1`, [bobsKey])),
        moved: affected(await m.query(`UPDATE passkeys SET "userId" = $2 WHERE id = $1`, [alicesKey, bob])
          .catch((error) => [null, refused(error)])),
      }));
      expect(fromAlice).toEqual({ renamed: 0, revoked: 0, moved: 'refused' });
      await expect(
        db.asPerson(alice, (m) =>
          m.query(`INSERT INTO passkeys ("credentialID", "publicKey", counter, "userId") VALUES ($1, 'a2V5', 0, $2)`, [
            credentialOf('intruso'),
            bob,
          ]),
        ),
      ).rejects.toMatchObject({ code: '42501' });
      expect(await stored(bobsKey)).toMatchObject({ name: 'Llave de bernardo' });
    });
  });

  describe('passkey_for_sign_in', () => {
    it('answers, with nobody claimed, for the one credential it is asked about and with only what the check needs', async () => {
      const rows = await db.app.query(`SELECT * FROM passkey_for_sign_in($1)`, [credentialOf('alicia')]);
      expect(rows).toEqual([
        {
          id: alicesKey,
          user_id: alice,
          credential_id: credentialOf('alicia'),
          public_key: 'a2V5',
          counter: 0,
          transports: 'internal,hybrid',
        },
      ]);
      expect(await db.app.query(`SELECT * FROM passkey_for_sign_in($1)`, [`cred-nadie-${stamp}`])).toEqual([]);
      await expect(db.app.query(`SELECT * FROM passkey_for_sign_in('')`)).rejects.toMatchObject({ code: '22023' });
    });

    it('is the only way in for the application: its owner reads nothing beyond those columns', async () => {
      const [grants] = await db.admin.query(`
        SELECT has_column_privilege('virtex_passkey_sign_in', 'passkeys', 'name', 'SELECT') AS name,
               has_column_privilege('virtex_passkey_sign_in', 'passkeys', 'publicKey', 'SELECT') AS key,
               has_table_privilege('virtex_passkey_sign_in', 'passkeys', 'UPDATE') AS updates,
               (SELECT rolcanlogin OR rolbypassrls FROM pg_roles WHERE rolname = 'virtex_passkey_sign_in') AS escapes`);
      expect(grants).toEqual({ name: false, key: true, updates: false, escapes: false });
    });
  });

  describe('WebAuthnService under these policies', () => {
    it('signs in with a passkey and records the sign-in as the person it proved', async () => {
      (verifyAuthenticationResponse as jest.Mock).mockResolvedValue({
        verified: true,
        authenticationInfo: { newCounter: 5, credentialDeviceType: 'multiDevice', credentialBackedUp: true },
      });
      const result = await service((id) => ({ id, status: UserStatus.ACTIVE })).verifyAuthentication({
        challengeId: 'cid',
        credential: { id: credentialOf('alicia') },
      });

      expect(result.user).toEqual({ id: alice, status: UserStatus.ACTIVE });
      expect(await stored(alicesKey)).toMatchObject({ counter: 5, backedUp: true, deviceType: 'multiDevice', lastUsedAt: expect.any(Date) });
      expect(await stored(bobsKey)).toMatchObject({ counter: 0, lastUsedAt: null });
    });

    it('records nothing when the person it proved cannot sign in', async () => {
      (verifyAuthenticationResponse as jest.Mock).mockResolvedValue({ verified: true, authenticationInfo: { newCounter: 9 } });
      const before = await stored(bobsKey);
      await expect(
        service((id) => ({ id, status: UserStatus.BLOCKED })).verifyAuthentication({ challengeId: 'cid', credential: { id: credentialOf('bernardo') } }),
      ).rejects.toMatchObject({ messageKey: 'auth.user_inactive_blocked' });
      expect(await stored(bobsKey)).toEqual(before);
    });

    it('registers, lists, renames and revokes a credential as its person', async () => {
      (verifyRegistrationResponse as jest.Mock).mockResolvedValue({
        verified: true,
        registrationInfo: {
          credential: { id: credentialOf('nueva'), publicKey: new Uint8Array([1, 2, 3]), counter: 0 },
          aaguid: '00000000-0000-0000-0000-000000000000',
          credentialDeviceType: 'singleDevice',
          credentialBackedUp: false,
        },
      });
      const webauthn = service((id) => ({ id, status: UserStatus.ACTIVE }));
      const identity = { id: alice, email: `qa-passkeys-Alicia-${stamp}@virtex.test` } as never;
      await expect(webauthn.verifyRegistration(identity, { credential: { response: { transports: ['internal'] } } }, 'Portátil')).resolves.toEqual({
        verified: true,
      });

      const listed = await webauthn.listCredentials(alice);
      expect(listed.map((summary) => summary.name).sort()).toEqual(['Llave de alicia', 'Portátil']);
      const fresh = listed.find((summary) => summary.name === 'Portátil')!;
      await expect(webauthn.renameCredential(alice, fresh.id, 'Portátil del trabajo')).resolves.toMatchObject({ name: 'Portátil del trabajo' });
      // Bob's credential, named by Alice: nothing found, as for an id that does not exist.
      await expect(webauthn.renameCredential(alice, bobsKey, 'mía')).rejects.toMatchObject({ messageKey: 'auth.passkey_not_found' });
      await expect(webauthn.deleteCredential(alice, bobsKey)).rejects.toMatchObject({ messageKey: 'auth.passkey_not_found' });
      await webauthn.deleteCredential(alice, fresh.id);
      expect((await webauthn.listCredentials(alice)).map((summary) => summary.id)).toEqual([alicesKey]);
      expect(await stored(bobsKey)).toMatchObject({ name: 'Llave de bernardo' });
    });
  });
});
