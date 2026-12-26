import { createHash, randomUUID } from 'node:crypto';
import { McpOAuthService } from './mcp-oauth.service';
import { McpOAuthCodeRetentionService } from './mcp-oauth-code-retention.service';
import { McpOAuthClient } from './entities/mcp-oauth-client.entity';
import { McpOAuthCode } from './entities/mcp-oauth-code.entity';
import { McpOAuthToken } from './entities/mcp-oauth-token.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * The OAuth server for agents over MCP, on PostgreSQL, as the application's role (AUDIT-008, 5e).
 * `McpOAuthCodeRowSecurity1790201600000`.
 *
 * Before, `mcp_oauth_codes` had no policy: any request of any company could read everyone's
 * consents or mark a used code unused, and nothing removed a lapsed code.
 */
describeWithDb('MCP OAuth row-level security', () => {
  jest.setTimeout(120_000);
  let db: AppRoleHarness;
  let oauth: McpOAuthService;
  let company: string;
  let other: string;
  let alice: string;
  let bob: string;
  let clientId: string;
  const stamp = randomUUID().slice(0, 8);
  const redirect = 'https://agent.example.test/cb';
  const verifier = 'v'.repeat(50);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorize = (scope = 'erp:read') => ({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirect,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope,
  });
  const exchange = (code: string, overrides: Record<string, unknown> = {}) =>
    oauth.token({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: redirect, code_verifier: verifier, ...overrides });
  /** The consent screen: a request of the company the person acts for. */
  const consent = (person: string, scope?: string) => db.asRequest(company, person, () => oauth.issueCode(authorize(scope), person, company));
  const refusedWith = (code: string, saying: RegExp) => (error: { code?: string; message?: string }) =>
    error.code === code && saying.test(error.message ?? '') ? 'refused' : String(error);

  const person = async (name: string) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ($1, 'QA', $2, $3) RETURNING id`,
      [name, `qa-mcp-${name}-${stamp}@virtex.test`, company],
    );
    return id as string;
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    oauth = new McpOAuthService(
      db.uow.getRepository(McpOAuthClient),
      db.uow.getRepository(McpOAuthCode),
      db.uow.getRepository(McpOAuthToken),
      { get: () => 'https://app.virtex.test' } as never,
      db.uow,
    );
    company = await createTestOrganization(db.admin, 'MCP');
    other = await createTestOrganization(db.admin, 'MCP B');
    alice = await person('alicia');
    bob = await person('bernardo');
    ({ client_id: clientId } = await oauth.register({ client_name: `QA ${stamp}`, redirect_uris: [redirect] }));
  });

  afterAll(async () => {
    if (db) {
      const people = [alice, bob].filter(Boolean);
      await db.admin.query(`DELETE FROM mcp_oauth_tokens WHERE user_id = ANY($1)`, [people]);
      await db.admin.query(`DELETE FROM mcp_oauth_codes WHERE user_id = ANY($1)`, [people]);
      await db.admin.query(`DELETE FROM mcp_oauth_clients WHERE client_id = $1`, [clientId]);
      await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [people]);
      await deleteTestOrganizations(db.admin, company, other);
    }
    await db?.close();
  });

  it("keeps a person's consent to themselves, in the company they gave it in", async () => {
    await consent(alice);
    const seen = (m: { query: (sql: string, p?: unknown[]) => Promise<unknown> }) =>
      (m.query(`SELECT count(*)::int AS n FROM mcp_oauth_codes WHERE user_id = $1`, [alice]) as Promise<Array<{ n: number }>>).then((r) => r[0].n);
    const reopened = (m: { query: (sql: string, p?: unknown[]) => Promise<unknown> }) =>
      (m.query(`UPDATE mcp_oauth_codes SET used_at = NULL WHERE user_id = $1`, [alice]) as Promise<[unknown, number]>).then((r) => r[1]);
    expect(await db.asRequest(company, alice, seen)).toBeGreaterThan(0);
    // Another person of the company, the company without a person, alice elsewhere, nobody.
    for (const reach of [
      (work: typeof seen) => db.asRequest(company, bob, work),
      (work: typeof seen) => db.asTenant(company, work),
      (work: typeof seen) => db.asPerson(alice, work),
      (work: typeof seen) => db.asRequest(other, alice, work),
      (work: typeof seen) => work(db.app),
    ]) {
      expect(await reach(seen)).toBe(0);
      expect(await reach(reopened)).toBe(0);
    }
  });

  it('refuses a consent written for someone else, or for another company', async () => {
    await expect(
      db.asRequest(company, bob, () => oauth.issueCode(authorize(), alice, company)).then(() => 'written', refusedWith('42501', /row-level security/)),
    ).resolves.toBe('refused');
    await expect(
      db.asRequest(company, alice, () => oauth.issueCode(authorize(), alice, other)).then(() => 'written', refusedWith('42501', /row-level security/)),
    ).resolves.toBe('refused');
  });

  it('exchanges a code once, with nobody signed in, for tokens bound to the person', async () => {
    const code = await consent(alice, 'erp:read erp:draft');
    const tokens = await exchange(code);
    expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'erp:read erp:draft' });
    expect(await oauth.resolve(tokens.access_token)).toMatchObject({ userId: alice, organizationId: company, scopes: ['erp:read', 'erp:draft'] });
    await expect(exchange(code)).rejects.toMatchObject({ error: 'invalid_grant', message: 'The code is invalid, used or expired.' });
  });

  it('redeems a code once under a race: ten presenters, one set of tokens', async () => {
    const code = await consent(alice);
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => exchange(code).then(() => 'tokens', (e: { error?: string }) => e.error)));
    expect(outcomes.filter((o) => o === 'tokens')).toHaveLength(1);
    expect(outcomes.filter((o) => o === 'invalid_grant')).toHaveLength(9);
  });

  it('refuses a request without PKCE or to an unregistered address, and a code with the wrong verifier, client or address — without spending it', async () => {
    await expect(oauth.validateAuthorize({ response_type: 'code', client_id: clientId, redirect_uri: redirect })).rejects.toMatchObject({ error: 'invalid_request' });
    await expect(oauth.validateAuthorize({ ...authorize(), redirect_uri: 'https://elsewhere.example.test/cb' })).rejects.toMatchObject({ error: 'invalid_redirect_uri' });
    const code = await consent(alice);
    await expect(exchange(code, { code_verifier: 'x'.repeat(50) })).rejects.toMatchObject({ error: 'invalid_grant', message: 'code_verifier does not match.' });
    await expect(exchange(code, { code_verifier: 'short' })).rejects.toMatchObject({ message: 'code_verifier does not match.' });
    await expect(exchange(code, { client_id: 'mcp_someone_else' })).rejects.toMatchObject({ message: 'The code was issued to another client or address.' });
    await expect(exchange(code, { redirect_uri: 'https://elsewhere.example.test/cb' })).rejects.toMatchObject({
      message: 'The code was issued to another client or address.',
    });
    await expect(exchange(code, { client_id: 42 })).rejects.toMatchObject({ message: 'The code was issued to another client or address.' });
    // None of those spent it: the agent that holds the right verifier still redeems it.
    await expect(exchange(code)).resolves.toMatchObject({ token_type: 'Bearer' });
  });

  it('refuses a lapsed code, and an unknown one', async () => {
    const code = await consent(alice);
    await db.admin.query(`UPDATE mcp_oauth_codes SET expires_at = now() - interval '1 second' WHERE user_id = $1 AND used_at IS NULL`, [alice]);
    await expect(exchange(code)).rejects.toMatchObject({ message: 'The code is invalid, used or expired.' });
    await expect(exchange('not-a-code')).rejects.toMatchObject({ message: 'The code is invalid, used or expired.' });
    await expect(exchange('')).rejects.toMatchObject({ message: 'The code is invalid, used or expired.' });
  });

  it('rotates refresh tokens, and revokes the whole authorisation when a spent one comes back', async () => {
    const first = await exchange(await consent(bob));
    const second = await oauth.token({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: clientId });
    expect(await oauth.resolve(second.access_token)).not.toBeNull();
    await expect(oauth.token({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: clientId })).rejects.toMatchObject({
      error: 'invalid_grant',
    });
    expect(await oauth.resolve(second.access_token)).toBeNull();
    await expect(
      oauth.token({ grant_type: 'refresh_token', refresh_token: second.refresh_token, client_id: clientId, scope: 'erp:draft' }),
    ).rejects.toMatchObject({ error: 'invalid_grant' });
  });

  it('purges the codes that lapsed more than an hour ago, and nothing else', async () => {
    const lapsedLongAgo = await consent(alice);
    const lapsedRecently = await consent(alice);
    const live = await consent(alice);
    const hash = (code: string) => createHash('sha256').update(code).digest('hex');
    await db.admin.query(`UPDATE mcp_oauth_codes SET expires_at = now() - interval '2 hours' WHERE code_hash = $1`, [hash(lapsedLongAgo)]);
    await db.admin.query(`UPDATE mcp_oauth_codes SET expires_at = now() - interval '30 minutes' WHERE code_hash = $1`, [hash(lapsedRecently)]);
    await new McpOAuthCodeRetentionService(oauth).purgeExpired();
    const left = await db.admin.query(`SELECT code_hash FROM mcp_oauth_codes WHERE code_hash = ANY($1)`, [
      [lapsedLongAgo, lapsedRecently, live].map(hash),
    ]);
    expect(left.map((r: { code_hash: string }) => r.code_hash).sort()).toEqual([hash(lapsedRecently), hash(live)].sort());
  });

  it("lets the codes' function owner nothing but what the redemption needs", async () => {
    const [owner] = await db.admin.query(`SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'virtex_mcp_oauth_codes'`);
    expect(owner).toEqual({ rolcanlogin: false, rolbypassrls: false, rolsuper: false });
    expect(
      await db.admin.query(
        `SELECT table_name, privilege_type, string_agg(column_name, ',' ORDER BY column_name) AS columns
           FROM information_schema.column_privileges WHERE grantee = 'virtex_mcp_oauth_codes'
          GROUP BY table_name, privilege_type ORDER BY table_name, privilege_type`,
      ),
    ).toEqual([
      {
        table_name: 'mcp_oauth_codes',
        privilege_type: 'SELECT',
        columns: 'client_id,code_challenge,code_hash,expires_at,organization_id,redirect_uri,scope,used_at,user_id',
      },
      { table_name: 'mcp_oauth_codes', privilege_type: 'UPDATE', columns: 'used_at' },
    ]);
    expect(
      await db.admin.query(`SELECT table_name, privilege_type FROM information_schema.table_privileges WHERE grantee = 'virtex_mcp_oauth_codes'`),
    ).toEqual([{ table_name: 'mcp_oauth_codes', privilege_type: 'DELETE' }]);
  });
});
