import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { DECLARES_PERSON_SQL } from '../../common/database/session-declarations';
import {
  APPLICATION_ROLE,
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
  openTestDataSource,
} from '../../common/database/testing/integration-db';
import { SCOPED_TABLES } from './tenant-table-classification';

/**
 * What a rollback leaves working on the person tables (AUDIT-008), in PostgreSQL, as the application
 * role.
 *
 * A rollback starts the previous image over this schema (docs/operacion/releases-y-reversion.md).
 * The previous version never declares the person of its unit of work: its sign-in was refused its
 * trail, its inbox was empty, a person saw one company and could not switch, and registering a
 * browser failed with a 500 — measured over HTTP with its own code (de0f62de), as `virtex_app`, and
 * each of them working over its own schema. The person policies now tell its connections from this
 * version's by the declaration this version makes when it opens one (`session-declarations.ts`).
 *
 * The statements below are the previous version's, as it sends them (de0f62de):
 *   - audit/audit.service.ts:91 — the sign-in's row, with no company (auth-audit.listener.ts:26);
 *   - organizations/services/membership.service.ts:149 — the person's companies, at sign-in;
 *   - notifications/notifications.service.ts:172 — the inbox: the company's notices and the person's;
 *   - push-notifications/push-notifications.controller.ts:34 — registering a browser;
 *   - users/invitations/organization-invitations.service.ts:136, :322 and :297 — the addressee's
 *     invitations: listing them, reading one and declining it;
 *   - auth/services/webauthn.service.ts:177 and :234 — the passkey sign-in, with nobody signed in,
 *     and the sign-in it records; :247, :263 and :273 — listing, renaming and revoking them;
 *   - auth/services/mfa-orchestrator.service.ts:240-255 and :322-349 — the sign-up's code: issuing it
 *     and checking it, with nobody signed in;
 *   - legal/legal.service.ts:59-72 — joining the waitlist of a market not served yet, with nobody
 *     signed in;
 *   - control-plane/onboarding/tenant-onboarding.service.ts and pending-registration-cleanup.service.ts
 *     — opening a signup, recording its checkout, reading and completing it once paid, and sweeping
 *     what expired, with its repository and nobody signed in.
 * It stamps only `app.current_organization`, at session level, on the connection a request pins
 * (tenant-connection.interceptor.ts:164).
 */
describeWithDb('the previous version over the person tables', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let previous: DataSource;
  let companyA: string;
  let companyB: string;
  let person: string;
  let stranger: string;

  /** A connection as the previous version pins one for a request: its company, no person. */
  const asPreviousVersion = async <T>(organizationId: string | null, work: (runner: QueryRunner) => Promise<T>): Promise<T> => {
    const runner = previous.createQueryRunner();
    await runner.connect();
    try {
      await runner.query(`SELECT set_config('app.current_organization', $1, false)`, [organizationId ?? '']);
      return await work(runner);
    } finally {
      await runner.query(`RESET app.current_organization`);
      await runner.release();
    }
  };

  const refusal = (error: Error & { code?: string }) => (error.code === '42501' ? 'refused' : error.message);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    previous = await openTestDataSource({ asRole: APPLICATION_ROLE, asPreviousVersion: true });
    companyA = await createTestOrganization(db.admin, 'previous sessions A');
    companyB = await createTestOrganization(db.admin, 'previous sessions B');
    [person, stranger] = await Promise.all(
      ['Persona', 'Ajena'].map(async (name) => {
        const [{ id }] = await db.admin.query<{ id: string }[]>(
          `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ($1, 'QA', $2, $3) RETURNING id`,
          [name, `previous-sessions-${randomUUID()}@example.test`, companyA],
        );
        return id;
      }),
    );
    // Both are members of A, their home, by `users_join_home`; `person` also of B.
    await db.admin.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [person, companyB]);
    await db.admin.query(
      `INSERT INTO notification (title, body, "userId", organization_id) VALUES ('De A', 'x', $1, $2), ('Personal', 'x', $1, NULL)`,
      [person, companyA],
    );
  });

  afterAll(async () => {
    if (db) {
      await db.admin.query(`DELETE FROM push_subscription WHERE "userId" = ANY($1)`, [[person, stranger]]);
      await db.admin.query(`DELETE FROM notification WHERE "userId" = ANY($1)`, [[person, stranger]]);
      await db.admin.query(`DELETE FROM user_organizations WHERE user_id = ANY($1)`, [[person, stranger]]);
      await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [[person, stranger]]);
      await deleteTestOrganizations(db.admin, companyA, companyB);
    }
    if (previous?.isInitialized) await previous.destroy();
    await db?.close();
  });

  it("tells this version's connections from the previous version's, and keeps telling after RESET and DISCARD ALL", async () => {
    expect(await db.app.query(DECLARES_PERSON_SQL)).toEqual([{ declares: true }]);
    expect(await previous.query(DECLARES_PERSON_SQL)).toEqual([{ declares: false }]);
    // A startup parameter is what RESET and DISCARD ALL go back to: a pooled connection keeps it.
    const runner = db.app.createQueryRunner();
    await runner.connect();
    try {
      await runner.query(`RESET app.declares_person`);
      expect(await runner.query(DECLARES_PERSON_SQL)).toEqual([{ declares: true }]);
      await runner.query(`DISCARD ALL`);
      expect(await runner.query(DECLARES_PERSON_SQL)).toEqual([{ declares: true }]);
    } finally {
      await runner.release();
    }
  });

  it("records the previous version's sign-in, and still refuses this version's company-less writes", async () => {
    const signIn = randomUUID();
    await asPreviousVersion(null, (runner) =>
      runner.query(
        `INSERT INTO audit_logs (user_id, organization_id, entity, entity_id, "actionType") VALUES ($1, NULL, 'User', $2, 'LOGIN')`,
        [person, signIn],
      ),
    );
    expect(await db.admin.query(`SELECT user_id AS "userId" FROM audit_logs WHERE entity_id = $1`, [signIn])).toEqual([{ userId: person }]);
    // This version writes an event of no company only through audit_append_without_company.
    await expect(
      db.asTenant(companyA, (m) =>
        m.query(`INSERT INTO audit_logs (organization_id, entity, entity_id, "actionType") VALUES (NULL, 'User', $1, 'LOGIN')`, [randomUUID()]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it("lists the person's companies at the previous version's sign-in, and no one else's to this version", async () => {
    // membership.service.ts:149, run in the guard with the person's home company stamped.
    const listFor = (runner: QueryRunner, userId: string) =>
      runner.query(
        `SELECT o.id FROM organizations o INNER JOIN user_organizations uo ON uo.organization_id = o.id
          WHERE uo.user_id = $1 AND uo.suspended_at IS NULL ORDER BY o.id`,
        [userId],
      );
    const both = [companyA, companyB].sort().map((id) => ({ id }));
    expect(await asPreviousVersion(companyA, (runner) => listFor(runner, person))).toEqual(both);
    // This version reads them in the person's unit of work, and without one sees only the company's.
    expect(await db.asPerson(person, (m) => m.query(`SELECT organization_id AS id FROM user_organizations WHERE user_id = $1 ORDER BY 1`, [person]))).toEqual(both);
    expect(await db.asTenant(companyB, (m) => m.query(`SELECT organization_id AS id FROM user_organizations WHERE user_id = $1`, [person]))).toEqual([{ id: companyB }]);
  });

  it('keeps the identity of someone the previous version removes from one company while they belong to another', async () => {
    const [{ id: leaving }] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('Saliente', 'QA', $1, $2) RETURNING id`,
      [`previous-sessions-${randomUUID()}@example.test`, companyA],
    );
    try {
      // A member of A, their home (`users_join_home`), and of B.
      await db.admin.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [leaving, companyB]);
      // users.service.ts:454: the membership goes (membership.service.ts:91), then the identity
      // only if none is left (:464, :467), or else their home moves to a company they are still in
      // when it was the one they left (:468-474), in one transaction with the removing company stamped.
      const left = await asPreviousVersion(companyA, async (runner) => {
        await runner.startTransaction();
        await runner.query(`DELETE FROM user_organizations WHERE user_id = $1 AND organization_id = $2`, [leaving, companyA]);
        const [{ organization_id: home }] = await runner.query(`SELECT id, organization_id FROM users WHERE id = $1`, [leaving]);
        const [{ count }] = await runner.query(`SELECT count(*)::int AS count FROM user_organizations WHERE user_id = $1`, [leaving]);
        if (count === 0) await runner.query(`DELETE FROM users WHERE id = $1`, [leaving]);
        else if (home === companyA) {
          const [next] = await runner.query(`SELECT organization_id FROM user_organizations WHERE user_id = $1 LIMIT 1`, [leaving]);
          await runner.query(`UPDATE users SET organization_id = $2 WHERE id = $1`, [leaving, next.organization_id]);
        }
        await runner.commitTransaction();
        return count;
      });
      expect(left).toBe(1);
      expect(await db.admin.query(`SELECT organization_id FROM users WHERE id = $1`, [leaving])).toEqual([{ organization_id: companyB }]);
      // The same count from this version's connection of that company sees none: which is why this
      // version decides through membership_leave, and the previous one can count.
      expect(
        await db.asTenant(companyA, (m) => m.query(`SELECT count(*)::int AS count FROM user_organizations WHERE user_id = $1`, [leaving])),
      ).toEqual([{ count: 0 }]);
    } finally {
      await db.admin.query(`DELETE FROM user_organizations WHERE user_id = $1`, [leaving]);
      await db.admin.query(`DELETE FROM users WHERE id = $1`, [leaving]);
    }
  });

  it("serves the previous version's inbox, and this version's only to the person", async () => {
    // notifications.service.ts:172: the active company's notices and the person's own.
    const inbox = (runner: QueryRunner | { query: QueryRunner['query'] }) =>
      runner.query(
        `SELECT title FROM notification WHERE ("userId" = $1 AND organization_id = $2) OR ("userId" = $1 AND organization_id IS NULL) ORDER BY title`,
        [person, companyA],
      );
    expect(await asPreviousVersion(companyA, inbox)).toEqual([{ title: 'De A' }, { title: 'Personal' }]);
    expect(await db.asRequest(companyA, person, (m) => inbox(m))).toEqual([{ title: 'De A' }, { title: 'Personal' }]);
    expect(await db.asTenant(companyA, (m) => inbox(m))).toEqual([]);
    expect(await db.asRequest(companyA, stranger, (m) => inbox(m))).toEqual([]);
  });

  it("registers the previous version's browser, and this version's only through its function", async () => {
    const endpoint = `https://fcm.googleapis.com/fcm/send/previous-${randomUUID()}`;
    // push-notifications.controller.ts:34: delete the endpoint, then insert it for the person.
    await asPreviousVersion(companyA, async (runner) => {
      await runner.startTransaction();
      await runner.query(`DELETE FROM push_subscription WHERE endpoint = $1`, [endpoint]);
      await runner.query(`INSERT INTO push_subscription (endpoint, p256dh, auth, "userId") VALUES ($1, 'p', 'a', $2)`, [endpoint, person]);
      await runner.commitTransaction();
    });
    expect(await db.admin.query(`SELECT "userId" FROM push_subscription WHERE endpoint = $1`, [endpoint])).toEqual([{ userId: person }]);
    const plainInsert = await db
      .asRequest(companyA, person, (m) =>
        m.query(`INSERT INTO push_subscription (endpoint, p256dh, auth, "userId") VALUES ($1, 'p', 'a', $2)`, [`${endpoint}-2`, person]),
      )
      .then(() => 'accepted', refusal);
    expect(plainInsert).toBe('refused');
  });

  it("lists, reads and declines the previous version's invitations, and this version's only to the addressee", async () => {
    const [{ id: roleOfB }] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO roles (name, permissions, organization_id) VALUES ($1, 'invoices:read', $2) RETURNING id`,
      [`Lector ${randomUUID()}`, companyB],
    );
    const [{ id: invitation }] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO organization_invitations (organization_id, user_id, role_id, invited_by_id, expires_at)
       VALUES ($1, $2, $3, $4, now() + interval '7 days') RETURNING id`,
      [companyB, stranger, roleOfB, person],
    );
    try {
      // :136, from the company the addressee acts in (A), which is not the one inviting (B).
      const received = await asPreviousVersion(companyA, (runner) =>
        runner.query(
          `SELECT inv.id AS id, inv.organization_id AS "organizationId", org.legal_name AS "organizationName", role.name AS "roleName",
                  NULLIF(TRIM(CONCAT(inviter."firstName", ' ', inviter."lastName")), '') AS "invitedByName"
             FROM organization_invitations inv
            INNER JOIN organizations org ON org.id = inv.organization_id
            INNER JOIN roles role ON role.id = inv.role_id
             LEFT JOIN users inviter ON inviter.id = inv.invited_by_id
            WHERE inv.user_id = $1 AND inv.status = 'PENDING' AND inv.expires_at > now()
            ORDER BY inv.created_at DESC`,
          [stranger],
        ),
      );
      expect(received).toMatchObject([{ id: invitation, organizationId: companyB, invitedByName: 'Persona QA' }]);
      // This version reads it only in a unit of work that carries the addressee.
      const countIt = (m: { query: QueryRunner['query'] }) =>
        m.query(`SELECT count(*)::int AS count FROM organization_invitations WHERE id = $1`, [invitation]);
      expect(await db.asTenant(companyA, countIt)).toEqual([{ count: 0 }]);
      expect(await db.asRequest(companyA, person, countIt)).toEqual([{ count: 0 }]);
      expect(await db.asRequest(companyA, stranger, countIt)).toEqual([{ count: 1 }]);
      // And the addressee never rewrites it: their answer goes through organization_invitation_decline.
      const rewritten = await db.asRequest(companyA, stranger, (m) =>
        m.query(`UPDATE organization_invitations SET role_id = NULL WHERE id = $1`, [invitation]),
      );
      expect(rewritten).toEqual([[], 0]);

      // :322 reads the invitation, :297 declines it, both by the addressee in a WHERE.
      const answered = await asPreviousVersion(companyA, async (runner) => {
        const found = await runner.query(
          `SELECT id FROM organization_invitations WHERE id = $1 AND user_id = $2 AND status = 'PENDING'`,
          [invitation, stranger],
        );
        const result = await runner.query(
          `UPDATE organization_invitations SET status = 'DECLINED', responded_at = now() WHERE id = $1 AND status = 'PENDING'`,
          [invitation],
        );
        return { found: found.length, declined: result[1] };
      });
      expect(answered).toEqual({ found: 1, declined: 1 });
      expect(await db.admin.query(`SELECT status FROM organization_invitations WHERE id = $1`, [invitation])).toEqual([
        { status: 'DECLINED' },
      ]);
    } finally {
      await db.admin.query(`DELETE FROM organization_invitations WHERE id = $1`, [invitation]);
      await db.admin.query(`DELETE FROM roles WHERE id = $1`, [roleOfB]);
    }
  });

  it("builds the previous version's principal from every role the person holds, and this version's only as the person", async () => {
    const stamp = randomUUID().slice(0, 8);
    const [{ id: roleOfA }] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO roles (name, permissions, organization_id) VALUES ($1, 'invoices:read', $2) RETURNING id`,
      [`Lector A ${stamp}`, companyA],
    );
    const [{ id: roleOfB }] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO roles (name, permissions, organization_id) VALUES ($1, 'invoices:edit', $2) RETURNING id`,
      [`Editor B ${stamp}`, companyB],
    );
    await db.admin.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2), ($1, $3)`, [person, roleOfA, roleOfB]);
    try {
      // users.service.ts:1184-1190 of de0f62de: the principal, before any company is in play.
      const principal = (runner: { query: QueryRunner['query'] }) =>
        runner
          .query(
            `SELECT roles.id FROM users "user"
               LEFT JOIN user_roles ur ON ur.user_id = "user".id
               LEFT JOIN roles ON roles.id = ur.role_id
              WHERE "user".id = $1 AND roles.organization_id IN ($2, $3)`,
            [person, companyA, companyB],
          )
          .then((rows: Array<{ id: string }>) => rows.map((row) => row.id).sort());
      expect(await asPreviousVersion(null, principal)).toEqual([roleOfA, roleOfB].sort());
      // roles.service.ts:212 and identity-writes.ts:57-101: administering a company's roles, as it.
      const administered = await asPreviousVersion(companyA, async (runner) => {
        await runner.query(`UPDATE roles SET description = 'revisado' WHERE id = $1`, [roleOfA]);
        await runner.query(`DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2`, [person, roleOfA]);
        await runner.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [person, roleOfA]);
        return runner.query(`SELECT description FROM roles WHERE id = $1`, [roleOfA]);
      });
      expect(administered).toEqual([{ description: 'revisado' }]);

      // This version: nothing outside a unit of work; the person sees theirs; a company, its own.
      expect(await db.app.query(`SELECT count(*)::int AS count FROM user_roles WHERE user_id = $1`, [person])).toEqual([{ count: 0 }]);
      expect(await db.asPerson(person, principal)).toEqual([roleOfA, roleOfB].sort());
      expect(await db.asTenant(companyA, principal)).toEqual([roleOfA]);
    } finally {
      await db.admin.query(`DELETE FROM roles WHERE id = ANY($1)`, [[roleOfA, roleOfB]]);
    }
  });

  it("signs in with the previous version's passkeys, and this version's only through its function", async () => {
    const credential = `previous-sessions-${randomUUID()}`;
    const [{ id: key }] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO passkeys ("credentialID", "publicKey", counter, "userId", name) VALUES ($1, 'a2V5', 0, $2, 'Llave') RETURNING id`,
      [credential, person],
    );
    try {
      // webauthn.service.ts:177 and :234 of de0f62de: a public route, with no company and no person.
      const signedIn = await asPreviousVersion(null, async (runner) => {
        const found = await runner.query(
          `SELECT p.id, p."userId" FROM passkeys p LEFT JOIN users u ON u.id = p."userId" WHERE p."credentialID" = $1`,
          [credential],
        );
        const [, recorded] = await runner.query(`UPDATE passkeys SET counter = 1, "lastUsedAt" = now() WHERE id = $1`, [key]);
        return { found, recorded };
      });
      expect(signedIn).toEqual({ found: [{ id: key, userId: person }], recorded: 1 });
      // :247, :263 and :273: the account screen, as the company of the request, the person in a WHERE.
      const managed = await asPreviousVersion(companyA, async (runner) => {
        const listed = await runner.query(`SELECT id FROM passkeys WHERE "userId" = $1`, [person]);
        const [, renamed] = await runner.query(`UPDATE passkeys SET name = 'Portátil' WHERE id = $1 AND "userId" = $2`, [key, person]);
        return { listed, renamed };
      });
      expect(managed).toEqual({ listed: [{ id: key }], renamed: 1 });

      // This version: nothing outside a unit of work or in a company's; the person sees theirs; and
      // the sign-in finds the credential only through `passkey_for_sign_in`.
      const visible = (runner: { query: (sql: string, parameters: unknown[]) => Promise<unknown> }) =>
        runner.query(`SELECT count(*)::int AS count FROM passkeys WHERE id = $1`, [key]);
      expect(await visible(db.app)).toEqual([{ count: 0 }]);
      expect(await db.asTenant(companyA, visible)).toEqual([{ count: 0 }]);
      expect(await db.asPerson(person, visible)).toEqual([{ count: 1 }]);
      expect(await db.app.query(`SELECT id, user_id FROM passkey_for_sign_in($1)`, [credential])).toEqual([{ id: key, user_id: person }]);
      const [, revoked] = await asPreviousVersion(companyA, (runner) =>
        runner.query(`DELETE FROM passkeys WHERE id = $1 AND "userId" = $2`, [key, person]),
      );
      expect(revoked).toBe(1);
    } finally {
      await db.admin.query(`DELETE FROM passkeys WHERE id = $1`, [key]);
    }
  });

  it("issues and checks the previous version's one-time codes, and this version's only through its functions", async () => {
    const target = `previous-sessions-${randomUUID()}@example.test`;
    try {
      // mfa-orchestrator.service.ts:240-255 and :322-349 of de0f62de: a public route, nobody stamped.
      const checked = await asPreviousVersion(null, async (runner) => {
        await runner.query(`DELETE FROM verification_codes WHERE target = $1 AND type = 'EMAIL_VERIFY'`, [target]);
        await runner.query(`INSERT INTO verification_codes (target, code, type, "expiresAt") VALUES ($1, 'hash', 'EMAIL_VERIFY', now() + interval '5 minutes')`, [
          target,
        ]);
        const [record] = await runner.query(`SELECT id, attempts FROM verification_codes WHERE target = $1 AND type = 'EMAIL_VERIFY'`, [target]);
        const [, counted] = await runner.query(`UPDATE verification_codes SET attempts = $2 WHERE id = $1`, [record.id, record.attempts + 1]);
        const [, spent] = await runner.query(`DELETE FROM verification_codes WHERE id = $1`, [record.id]);
        return { counted, spent };
      });
      expect(checked).toEqual({ counted: 1, spent: 1 });

      // This version: no direct access at all, as nobody, a person or a company.
      await db.admin.query(`INSERT INTO verification_codes (target, code, type, "expiresAt") VALUES ($1, 'hash', 'EMAIL_VERIFY', now() + interval '5 minutes')`, [
        target,
      ]);
      const visible = (runner: { query: (sql: string, parameters: unknown[]) => Promise<unknown> }) =>
        runner.query(`SELECT count(*)::int AS count FROM verification_codes WHERE target = $1`, [target]);
      expect(await visible(db.app)).toEqual([{ count: 0 }]);
      expect(await db.asPerson(person, visible)).toEqual([{ count: 0 }]);
      expect(await db.asTenant(companyA, visible)).toEqual([{ count: 0 }]);
      expect(await db.app.query(`SELECT code_attempts FROM verification_code_attempt('EMAIL_VERIFY', false, $1)`, [target])).toEqual([
        { code_attempts: 1 },
      ]);
    } finally {
      await db.admin.query(`DELETE FROM verification_codes WHERE target = $1`, [target]);
    }
  });

  it("signs in, renews, ends and sweeps the previous version's sessions, and this version's only as the person or through its functions", async () => {
    const family = randomUUID();
    try {
      const reached = await asPreviousVersion(null, async (runner) => {
        // token.service.ts:219-260 of de0f62de: the sign-in writes its row, nobody stamped.
        const [{ id }] = await runner.query(
          `INSERT INTO refresh_tokens (session_id, user_id, "expiresAt") VALUES ($1, $2, now() + interval '1 day') RETURNING id`,
          [family, person],
        );
        // session.service.ts:105 and :182 of de0f62de: the renewal finds the row by its jti and claims it.
        const found = await runner.query(`SELECT id, user_id FROM refresh_tokens WHERE id = $1`, [id]);
        const [, claimed] = await runner.query(`UPDATE refresh_tokens SET is_revoked = true, revoked_at = now() WHERE id = $1 AND NOT is_revoked`, [id]);
        // session-registry.service.ts:183 of de0f62de: the family, when the cache is down.
        const familyRows = await runner.query(`SELECT id, is_revoked FROM refresh_tokens WHERE session_id = $1`, [family]);
        // session.service.ts:881-889 of de0f62de: the nightly sweep deletes by id.
        const [, swept] = await runner.query(`DELETE FROM refresh_tokens WHERE id = $1`, [id]);
        return { found: found.length, claimed, family: familyRows.length, swept };
      });
      expect(reached).toEqual({ found: 1, claimed: 1, family: 1, swept: 1 });

      // This version: the person's own, as the person; a company or nobody sees no one's.
      await db.admin.query(`INSERT INTO refresh_tokens (session_id, user_id, "expiresAt") VALUES ($1, $2, now() + interval '1 day')`, [family, person]);
      const visible = (runner: { query: (sql: string, parameters: unknown[]) => Promise<unknown> }) =>
        runner.query(`SELECT count(*)::int AS count FROM refresh_tokens WHERE session_id = $1`, [family]);
      expect(await db.asPerson(person, visible)).toEqual([{ count: 1 }]);
      expect(await db.asTenant(companyA, visible)).toEqual([{ count: 0 }]);
      expect(await visible(db.app)).toEqual([{ count: 0 }]);
      expect(await db.app.query(`SELECT refresh_session_is_revoked($1) AS revoked`, [family])).toEqual([{ revoked: false }]);
    } finally {
      await db.admin.query(`DELETE FROM refresh_tokens WHERE session_id = $1`, [family]);
    }
  });

  it("issues and redeems the previous version's agent codes, and this version's only as the person or through its function", async () => {
    const hash = randomUUID().replace(/-/g, '').padEnd(64, '0');
    const clientId = `mcp_previous_${randomUUID().slice(0, 8)}`;
    try {
      // mcp-oauth.service.ts:142 of de0f62de: the consent writes the code in a request of the company, nobody's person.
      await asPreviousVersion(companyA, (runner) =>
        runner.query(
          `INSERT INTO mcp_oauth_codes (code_hash, client_id, user_id, organization_id, redirect_uri, code_challenge, scope, expires_at)
           VALUES ($1, $2, $3, $4, 'https://agent.example.test/cb', 'challenge', 'erp:read', now() + interval '1 minute')`,
          [hash, clientId, person, companyA],
        ),
      );
      // mcp-oauth.service.ts:175 and :180 of de0f62de: the token endpoint finds it by its hash and claims it, nobody stamped.
      const redeemed = await asPreviousVersion(null, async (runner) => {
        const found = await runner.query(`SELECT client_id FROM mcp_oauth_codes WHERE code_hash = $1`, [hash]);
        const [, claimed] = await runner.query(`UPDATE mcp_oauth_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL`, [hash]);
        return { found: found.length, claimed };
      });
      expect(redeemed).toEqual({ found: 1, claimed: 1 });

      // This version: the person in their company sees their consent; the company alone, and nobody, do not.
      const visible = (runner: { query: (sql: string, parameters: unknown[]) => Promise<unknown> }) =>
        runner.query(`SELECT count(*)::int AS count FROM mcp_oauth_codes WHERE code_hash = $1`, [hash]);
      expect(await db.asRequest(companyA, person, visible)).toEqual([{ count: 1 }]);
      expect(await db.asTenant(companyA, visible)).toEqual([{ count: 0 }]);
      expect(await visible(db.app)).toEqual([{ count: 0 }]);
      expect(await db.app.query(`SELECT code_outcome FROM mcp_oauth_code_redeem($1, $2, 'x', 'y')`, [hash, clientId])).toEqual([
        { code_outcome: 'invalid' },
      ]);
    } finally {
      await db.admin.query(`DELETE FROM mcp_oauth_codes WHERE code_hash = $1`, [hash]);
    }
  });

  it("issues, renews and resolves the previous version's agent tokens, and this version's only as the person or through its functions", async () => {
    const family = randomUUID();
    const access = randomUUID().replace(/-/g, '').padEnd(64, 'a');
    const refresh = randomUUID().replace(/-/g, '').padEnd(64, 'b');
    const clientId = `mcp_previous_${randomUUID().slice(0, 8)}`;
    try {
      const reached = await asPreviousVersion(null, async (runner) => {
        // mcp-oauth.service.ts:209 of de0f62de: the pair, written by the token endpoint with nobody stamped.
        await runner.query(
          `INSERT INTO mcp_oauth_tokens (token_hash, kind, family_id, client_id, user_id, organization_id, scope, expires_at)
           VALUES ($1, 'ACCESS', $3, $4, $5, $6, 'erp:read', now() + interval '1 hour'), ($2, 'REFRESH', $3, $4, $5, $6, 'erp:read', now() + interval '30 days')`,
          [access, refresh, family, clientId, person, companyA],
        );
        // :187 and :195: the refresh finds its token by hash and claims it; :228, every call resolves the access token.
        const found = await runner.query(`SELECT id FROM mcp_oauth_tokens WHERE token_hash = $1 AND kind = 'REFRESH'`, [refresh]);
        const [, claimed] = await runner.query(`UPDATE mcp_oauth_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [refresh]);
        const resolved = await runner.query(`SELECT user_id FROM mcp_oauth_tokens WHERE token_hash = $1 AND kind = 'ACCESS'`, [access]);
        return { found: found.length, claimed, resolved: resolved.length };
      });
      expect(reached).toEqual({ found: 1, claimed: 1, resolved: 1 });

      // This version: the person sees their tokens; the company alone, and nobody, do not.
      const visible = (runner: { query: (sql: string, parameters: unknown[]) => Promise<unknown> }) =>
        runner.query(`SELECT count(*)::int AS count FROM mcp_oauth_tokens WHERE family_id = $1`, [family]);
      expect(await db.asPerson(person, visible)).toEqual([{ count: 2 }]);
      expect(await db.asTenant(companyA, visible)).toEqual([{ count: 0 }]);
      expect(await visible(db.app)).toEqual([{ count: 0 }]);
      expect(await db.app.query(`SELECT token_user FROM mcp_oauth_token_resolve($1)`, [access])).toEqual([{ token_user: person }]);
    } finally {
      await db.admin.query(`DELETE FROM mcp_oauth_tokens WHERE family_id = $1`, [family]);
    }
  });

  it("signs in, counts, clears and resets the previous version's credentials, and this version's only as the person or through its functions", async () => {
    const [{ id: credentialsId }] = await db.admin.query<{ id: string }[]>(`SELECT id FROM user_security WHERE user_id = $1`, [person]);
    const link = randomUUID().replace(/-/g, '').padEnd(64, 'c');
    try {
      const reached = await asPreviousVersion(null, async (runner) => {
        // users.service.ts:1166-1170 of de0f62de: the sign-in reads the person with their credentials, nobody stamped.
        const signIn = await runner.query(
          `SELECT u.id, s.password_hash FROM users u JOIN user_security s ON s.user_id = u.id WHERE u.id = $1`,
          [person],
        );
        // security-analysis.service.ts:229-240: a failed attempt counted by the row's id; :289-296, cleared.
        const [, counted] = await runner.query(
          `UPDATE user_security SET failed_login_attempts = failed_login_attempts + 1 WHERE id = $1`,
          [credentialsId],
        );
        const [, cleared] = await runner.query(
          `UPDATE user_security SET failed_login_attempts = 0, lockout_until = NULL WHERE id = $1 AND failed_login_attempts <> 0`,
          [credentialsId],
        );
        // password-recovery.service.ts:78 and :90-98: the link written, then found by its hash.
        const [, issued] = await runner.query(
          `UPDATE user_security SET password_reset_token = $2, password_reset_expires = now() + interval '15 minutes' WHERE id = $1`,
          [credentialsId, link],
        );
        const found = await runner.query(`SELECT user_id FROM user_security WHERE password_reset_token = $1 AND password_reset_expires > now()`, [link]);
        return { signIn: signIn.length, counted, cleared, issued, found: found.length };
      });
      expect(reached).toEqual({ signIn: 1, counted: 1, cleared: 1, issued: 1, found: 1 });

      // This version: the person's own, as the person; a company or nobody sees no one's.
      const visible = (runner: { query: (sql: string, parameters: unknown[]) => Promise<unknown> }) =>
        runner.query(`SELECT count(*)::int AS count FROM user_security WHERE user_id = $1`, [person]);
      expect(await db.asPerson(person, visible)).toEqual([{ count: 1 }]);
      expect(await db.asTenant(companyA, visible)).toEqual([{ count: 0 }]);
      expect(await visible(db.app)).toEqual([{ count: 0 }]);
      expect(await db.app.query(`SELECT user_password_reset_holder($1) AS holder`, [link])).toEqual([{ holder: person }]);
    } finally {
      await db.admin.query(`UPDATE user_security SET password_reset_token = NULL, password_reset_expires = NULL, failed_login_attempts = 0 WHERE user_id = $1`, [person]);
    }
  });

  it("joins the previous version's visitors to the waitlist, and this version's only through its function", async () => {
    const email = `previous-waitlist-${randomUUID()}@example.test`;
    // Its upsert, as its query builder sends it, with nobody signed in. The entity is named, not
    // imported: the connection's metadata resolves it, `RETURNING` of its generated columns included.
    const join = (language: string) =>
      asPreviousVersion(null, (runner) =>
        runner.manager
          .createQueryBuilder()
          .insert()
          .into('MarketWaitlistEntry')
          .values({ email, countryCode: 'PT', language, ipAddress: '203.0.113.9' })
          .orUpdate(['language', 'ip_address', 'updated_at'], ['email', 'country_code'])
          .execute(),
      );
    try {
      await join('pt');
      await join('es');
      expect(await db.admin.query(`SELECT country_code, language FROM market_waitlist WHERE email = $1`, [email])).toEqual([
        { country_code: 'PT', language: 'es' },
      ]);
      // This version's connections do not reach the table at all.
      expect(await db.app.query(`SELECT count(*)::int AS n FROM market_waitlist WHERE email = $1`, [email])).toEqual([{ n: 0 }]);
    } finally {
      await db.admin.query(`DELETE FROM market_waitlist WHERE email = $1`, [email]);
    }
  });

  it("opens, pays and sweeps the previous version's signups, which this version reaches only through their functions", async () => {
    const email = `previous-signup-${randomUUID()}@example.test`;
    try {
      const id = await asPreviousVersion(null, async (runner) => {
        // Its repository, as it opens a signup, records the checkout and completes it once paid.
        const signups = runner.manager.getRepository('PendingRegistration');
        const opened = await signups.save(
          signups.create({
            email,
            firstName: 'Ana',
            lastName: 'Anterior',
            passwordHash: 'hash',
            organizationName: 'Anterior SRL',
            planSlug: 'starter',
            status: 'pending',
            expiresAt: new Date(Date.now() + 3_600_000),
          }),
        );
        await signups.update({ id: opened.id }, { stripeSessionId: 'cs_previous' });
        const paid = (await signups.findOne({ where: { id: opened.id } })) as { status: string; organizationId: string | null };
        paid.status = 'completed';
        paid.organizationId = companyA;
        await signups.save(paid);
        return opened.id as string;
      });
      expect(await db.admin.query(`SELECT status, stripe_session_id, organization_id FROM pending_registrations WHERE id = $1`, [id])).toEqual([
        { status: 'completed', stripe_session_id: 'cs_previous', organization_id: companyA },
      ]);
      // This version's connections see none of it.
      expect(await db.app.query(`SELECT count(*)::int AS n FROM pending_registrations WHERE id = $1`, [id])).toEqual([{ n: 0 }]);
      // And the previous version's sweep removes what expired, as it did.
      await db.admin.query(`UPDATE pending_registrations SET status = 'pending', organization_id = NULL, expires_at = now() - interval '1 minute' WHERE id = $1`, [id]);
      const swept = await asPreviousVersion(null, (runner) =>
        runner.manager.getRepository('PendingRegistration').delete({ id, status: 'pending' }),
      );
      expect(swept.affected).toBe(1);
    } finally {
      await db.admin.query(`DELETE FROM pending_registrations WHERE email = $1`, [email]);
    }
  });

  it('holds the previous version to company isolation everywhere else', async () => {
    const [{ id: customerOfB }] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO customers (organization_id, "companyName") VALUES ($1, 'Cliente de B') RETURNING id`,
      [companyB],
    );
    try {
      expect(await asPreviousVersion(companyA, (runner) => runner.query(`SELECT id FROM customers WHERE id = $1`, [customerOfB]))).toEqual([]);
      const written = await asPreviousVersion(companyA, (runner) =>
        runner.query(`UPDATE customers SET "companyName" = 'reescrito' WHERE id = $1 RETURNING id`, [customerOfB]),
      );
      expect(written).toEqual([[], 0]);
    } finally {
      await db.admin.query(`DELETE FROM customers WHERE id = $1`, [customerOfB]);
    }
  });

  it('admits undeclared connections on the person tables that declare it, and nowhere else', async () => {
    const admitting = await db.admin.query<{ name: string }[]>(
      `SELECT DISTINCT CASE WHEN schemaname = 'public' THEN tablename ELSE schemaname || '.' || tablename END AS name
         FROM pg_policies
        WHERE coalesce(qual, '') || coalesce(with_check, '') LIKE '%virtex_session_declares_person%'
        ORDER BY 1`,
    );
    const declared = SCOPED_TABLES.filter((entry) => entry.previousVersion).map((entry) => entry.table).sort();
    expect(admitting.map((row) => row.name)).toEqual(declared);
    expect(declared).toEqual([
      'audit_logs',
      'market_waitlist',
      'mcp_oauth_codes',
      'mcp_oauth_tokens',
      'notification',
      'organization_invitations',
      'passkeys',
      'pending_registrations',
      'push_subscription',
      'refresh_tokens',
      'roles',
      'user_organizations',
      'user_roles',
      'user_security',
      'users',
      'verification_codes',
    ]);
  });
});
