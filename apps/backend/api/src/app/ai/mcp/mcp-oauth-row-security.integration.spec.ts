import { createHash, randomUUID } from 'node:crypto';
import { McpOAuthService } from './mcp-oauth.service';
import { McpOAuthRetentionService } from './mcp-oauth-retention.service';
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
 * `McpOAuthTokenRowSecurity1790201700000`.
 *
 * Before, neither table had a policy: any request of any company could read everyone's consents and
 * connected agents, mark a used code unused, or revive a revoked token; nothing removed a lapsed
 * code or token; and a rotation that raced a reuse could leave the winner's new pair alive.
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

  const refreshWith = (refreshToken: string, overrides: Record<string, unknown> = {}) =>
    oauth.token({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, ...overrides });
  const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
  /** What a family still has alive, read as the administrator. */
  const liveIn = async (family: string) =>
    (await db.admin.query(`SELECT count(*)::int AS n FROM mcp_oauth_tokens WHERE family_id = $1 AND revoked_at IS NULL`, [family]))[0].n as number;
  const familyOf = async (secret: string) =>
    (await db.admin.query(`SELECT family_id FROM mcp_oauth_tokens WHERE token_hash = $1`, [hash(secret)]))[0].family_id as string;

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
    await db.admin.query(`UPDATE mcp_oauth_codes SET expires_at = now() - interval '2 hours' WHERE code_hash = $1`, [hash(lapsedLongAgo)]);
    await db.admin.query(`UPDATE mcp_oauth_codes SET expires_at = now() - interval '30 minutes' WHERE code_hash = $1`, [hash(lapsedRecently)]);
    await new McpOAuthRetentionService(oauth).purgeExpired();
    const left = await db.admin.query(`SELECT code_hash FROM mcp_oauth_codes WHERE code_hash = ANY($1)`, [
      [lapsedLongAgo, lapsedRecently, live].map(hash),
    ]);
    expect(left.map((r: { code_hash: string }) => r.code_hash).sort()).toEqual([hash(lapsedRecently), hash(live)].sort());
  });

  it("keeps a person's tokens to themselves", async () => {
    const tokens = await exchange(await consent(alice));
    const family = await familyOf(tokens.access_token);
    const reach = async (m: { query: (sql: string, p?: unknown[]) => Promise<unknown> }) => ({
      seen: ((await m.query(`SELECT count(*)::int AS n FROM mcp_oauth_tokens WHERE family_id = $1`, [family])) as Array<{ n: number }>)[0].n,
      revoked: ((await m.query(`UPDATE mcp_oauth_tokens SET revoked_at = now() WHERE family_id = $1`, [family])) as [unknown, number])[1],
      forged: await m
        .query(
          `INSERT INTO mcp_oauth_tokens (token_hash, kind, family_id, client_id, user_id, organization_id, scope, expires_at)
           VALUES (repeat('f', 64), 'ACCESS', gen_random_uuid(), $1, $2, $3, 'erp:read', now() + interval '1 hour')`,
          [clientId, alice, company],
        )
        .then(() => 'written', refusedWith('42501', /row-level security/)),
    });
    for (const nobodyOfHers of [
      (work: typeof reach) => db.asRequest(company, bob, work),
      (work: typeof reach) => db.asTenant(company, work),
      (work: typeof reach) => work(db.app),
    ]) {
      expect(await nobodyOfHers(reach)).toEqual({ seen: 0, revoked: 0, forged: 'refused' });
    }
    expect(await liveIn(family)).toBe(2);
    // Her connected agents, listed and ended as her; Bob ending hers ends nothing.
    expect((await db.asRequest(company, alice, () => oauth.grants(alice, company))).map((g) => g.id)).toContain(family);
    await db.asRequest(company, bob, () => oauth.revokeGrant(bob, company, family));
    expect(await liveIn(family)).toBe(2);
    await db.asRequest(company, alice, () => oauth.revokeGrant(alice, company, family));
    expect(await liveIn(family)).toBe(0);
  });

  it('resolves a live access token before anyone is authenticated, and records its use', async () => {
    const tokens = await exchange(await consent(alice, 'erp:read erp:draft'));
    expect(await oauth.resolve(tokens.access_token)).toMatchObject({ userId: alice, organizationId: company, clientId, scopes: ['erp:read', 'erp:draft'] });
    const [{ last_used_at: used }] = await db.admin.query(`SELECT last_used_at FROM mcp_oauth_tokens WHERE token_hash = $1`, [hash(tokens.access_token)]);
    expect(used).not.toBeNull();
    // A refresh token is not an access token; nor is a lapsed or a revoked one.
    expect(await oauth.resolve(tokens.refresh_token)).toBeNull();
    await db.admin.query(`UPDATE mcp_oauth_tokens SET expires_at = now() - interval '1 second' WHERE token_hash = $1`, [hash(tokens.access_token)]);
    expect(await oauth.resolve(tokens.access_token)).toBeNull();
    expect(await oauth.resolve('unknown')).toBeNull();
  });

  it('rotates atomically: under a race of ten, one rotation, and a reuse ends the whole authorisation — the pair it wrote included', async () => {
    const first = await exchange(await consent(bob));
    const family = await familyOf(first.refresh_token);
    const outcomes = await Promise.all(
      Array.from({ length: 10 }, () =>
        refreshWith(first.refresh_token).then(
          (tokens) => ({ kind: 'rotated' as const, tokens }),
          (error: { message?: string }) => ({ kind: error.message ?? 'error', tokens: null }),
        ),
      ),
    );
    const winners = outcomes.filter((o) => o.kind === 'rotated');
    expect(winners).toHaveLength(1);
    expect(outcomes.filter((o) => o.kind === 'The refresh token was already used; the authorisation has been revoked.')).toHaveLength(9);
    // The nine reuses came after the rotation's pair was written: none of it survives.
    expect(await liveIn(family)).toBe(0);
    expect(await oauth.resolve(winners[0].tokens!.access_token)).toBeNull();
  });

  it('refuses a wider scope without spending the token, and narrows on request', async () => {
    const first = await exchange(await consent(bob, 'erp:read'));
    await expect(refreshWith(first.refresh_token, { scope: 'erp:read erp:draft' })).rejects.toMatchObject({
      error: 'invalid_scope',
      message: 'A refresh cannot widen the scope.',
    });
    const narrowed = await exchange(await consent(bob, 'erp:read erp:draft'));
    const rotated = await refreshWith(narrowed.refresh_token, { scope: 'erp:read' });
    expect(rotated.scope).toBe('erp:read');
    expect(await oauth.resolve(rotated.access_token)).toMatchObject({ scopes: ['erp:read'] });
    // The refused one was not spent.
    await expect(refreshWith(first.refresh_token)).resolves.toMatchObject({ scope: 'erp:read' });
  });

  it("refuses a lapsed refresh token, another agent's, and an unknown one", async () => {
    const tokens = await exchange(await consent(bob));
    await expect(refreshWith(tokens.refresh_token, { client_id: 'mcp_someone_else' })).rejects.toMatchObject({ message: 'Unknown refresh token.' });
    await expect(refreshWith('unknown')).rejects.toMatchObject({ message: 'Unknown refresh token.' });
    await expect(refreshWith('')).rejects.toMatchObject({ message: 'Unknown refresh token.' });
    await db.admin.query(`UPDATE mcp_oauth_tokens SET expires_at = now() - interval '1 second' WHERE token_hash = $1`, [hash(tokens.refresh_token)]);
    await expect(refreshWith(tokens.refresh_token)).rejects.toMatchObject({ message: 'The refresh token expired.' });
  });

  it('revokes the whole authorisation from either token (RFC 7009), and ignores an unknown one', async () => {
    const tokens = await exchange(await consent(alice));
    const family = await familyOf(tokens.refresh_token);
    await oauth.revoke('unknown');
    await oauth.revoke('');
    expect(await liveIn(family)).toBe(2);
    await oauth.revoke(tokens.access_token);
    expect(await liveIn(family)).toBe(0);
  });

  it('refuses a rotation with lifetimes out of bounds', async () => {
    await expect(
      db.app
        .query(`SELECT * FROM mcp_oauth_token_rotate($1, $2, NULL, $3, $4, 10, 2592000)`, [hash('a'), clientId, hash('b'), hash('c')])
        .then(() => 'rotated', refusedWith('22023', /lifetimes out of bounds/)),
    ).resolves.toBe('refused');
  });

  it('purges an authorisation a day after its last token lapsed, and keeps one with a live token whole', async () => {
    const over = await exchange(await consent(alice));
    const live = await exchange(await consent(alice));
    const overFamily = await familyOf(over.access_token);
    const liveFamily = await familyOf(live.access_token);
    await db.admin.query(`UPDATE mcp_oauth_tokens SET expires_at = now() - interval '2 days' WHERE family_id = $1`, [overFamily]);
    // A live family whose spent refresh token lapsed long ago keeps it: it is what detects a reuse.
    await db.admin.query(`UPDATE mcp_oauth_tokens SET expires_at = now() - interval '2 days', revoked_at = now() WHERE token_hash = $1`, [
      hash(live.access_token),
    ]);
    await new McpOAuthRetentionService(oauth).purgeExpired();
    const left = await db.admin.query(`SELECT family_id, count(*)::int AS n FROM mcp_oauth_tokens WHERE family_id = ANY($1) GROUP BY family_id`, [
      [overFamily, liveFamily],
    ]);
    expect(left).toEqual([{ family_id: liveFamily, n: 2 }]);
  });

  it("lets the tokens' function owner nothing but what the functions need", async () => {
    const [owner] = await db.admin.query(`SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'virtex_mcp_oauth_tokens'`);
    expect(owner).toEqual({ rolcanlogin: false, rolbypassrls: false, rolsuper: false });
    expect(
      await db.admin.query(
        `SELECT privilege_type, string_agg(column_name, ',' ORDER BY column_name) AS columns
           FROM information_schema.column_privileges WHERE grantee = 'virtex_mcp_oauth_tokens' AND table_name = 'mcp_oauth_tokens'
          GROUP BY privilege_type ORDER BY privilege_type`,
      ),
    ).toEqual([
      { privilege_type: 'INSERT', columns: 'client_id,expires_at,family_id,kind,organization_id,scope,token_hash,user_id' },
      {
        privilege_type: 'SELECT',
        columns: 'client_id,expires_at,family_id,id,kind,last_used_at,organization_id,revoked_at,scope,token_hash,user_id',
      },
      { privilege_type: 'UPDATE', columns: 'last_used_at,revoked_at' },
    ]);
    expect(
      await db.admin.query(`SELECT table_name, privilege_type FROM information_schema.table_privileges WHERE grantee = 'virtex_mcp_oauth_tokens'`),
    ).toEqual([{ table_name: 'mcp_oauth_tokens', privilege_type: 'DELETE' }]);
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
