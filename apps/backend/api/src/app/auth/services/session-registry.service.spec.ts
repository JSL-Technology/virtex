import { Test, TestingModule } from '@nestjs/testing';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { SessionRegistryService } from './session-registry.service';

/**
 * C-2 regression suite.
 *
 * Before this registry existed, the only revocation signal consulted when validating an access
 * token was the per-user `tokenVersion`. Single-session operations — logout and the "revoke this
 * device" button — deliberately do not bump it (that would kill every other session), so they
 * flagged the refresh-token row and nothing ever read that flag. The access token stayed valid
 * for its full remaining lifetime and the UI advertised a control that did nothing.
 *
 * These cover when the registry trusts its cache and when it asks the database. What the database
 * answers — the whole family, one live row is a live session, an expired or unknown family is
 * revoked — is `refresh_session_is_revoked`, proven on PostgreSQL in
 * refresh-token-row-security.integration.spec.ts.
 */
describe('SessionRegistryService', () => {
  let service: SessionRegistryService;
  let cache: { get: jest.Mock; set: jest.Mock; del: jest.Mock };
  let db: { query: jest.Mock };
  /** What the database says about the session: whether every row of its family is over. */
  const databaseSays = (revoked: boolean) => db.query.mockResolvedValue([{ revoked }]);

  beforeEach(async () => {
    cache = { get: jest.fn(), set: jest.fn(), del: jest.fn() };
    db = { query: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SessionRegistryService,
        { provide: CACHE_MANAGER, useValue: cache },
        { provide: TenantUnitOfWork, useValue: db },
      ],
    }).compile();

    service = module.get(SessionRegistryService);
  });

  /** A cache whose denylist has been complete for longer than any access token lives. */
  const settledCache = (revoked: Record<string, unknown> = {}) =>
    cache.get.mockImplementation(async (key: string) =>
      key === SessionRegistryService.EPOCH_KEY ? Date.now() - 24 * 60 * 60 * 1000 : revoked[key] ?? null,
    );

  it('reports a revoked session as revoked', async () => {
    settledCache({ 'sess_revoked:session-1': 1 });
    await expect(service.isRevoked('session-1')).resolves.toBe(true);
  });

  it('treats a cache miss as "not revoked"', async () => {
    // The denylist is exhaustive for the window it covers, so a miss is meaningful — and this is
    // the hot path for every authenticated request.
    settledCache();
    await expect(service.isRevoked('session-1')).resolves.toBe(false);
    expect(db.query).not.toHaveBeenCalled();
  });

  describe('when the denylist may have forgotten revocations', () => {
    /**
     * Redis restarted without persistence, was flushed, or evicted keys. Nothing errors; the
     * revocations made before are simply gone, and a miss would let their tokens back in.
     */
    it('checks the database, and re-arms the epoch, when the epoch is missing', async () => {
      cache.get.mockResolvedValue(null);
      databaseSays(true);

      await expect(service.isRevoked('session-1')).resolves.toBe(true);
      expect(cache.set).toHaveBeenCalledWith(SessionRegistryService.EPOCH_KEY, expect.any(Number), expect.any(Number));
    });

    it('keeps checking the database until a whole access-token lifetime has passed', async () => {
      cache.get.mockImplementation(async (key: string) =>
        key === SessionRegistryService.EPOCH_KEY ? Date.now() - 1_000 : null,
      );
      databaseSays(true);
      await expect(service.isRevoked('session-1')).resolves.toBe(true);
    });

    it('stops trusting a miss on this instance after its own denylist write failed', async () => {
      cache.set.mockRejectedValueOnce(new Error('redis down'));
      await service.revoke('session-1');

      settledCache();
      databaseSays(true);
      await expect(service.isRevoked('session-1')).resolves.toBe(true);
    });

    it('re-arms an old epoch keeping its value, so staying up is not a loss of state', async () => {
      const since = Date.now() - 20 * 60 * 60 * 1000;
      cache.get.mockImplementation(async (key: string) => (key === SessionRegistryService.EPOCH_KEY ? since : null));
      await expect(service.isRevoked('session-1')).resolves.toBe(false);
      expect(cache.set).toHaveBeenCalledWith(SessionRegistryService.EPOCH_KEY, since, expect.any(Number));
    });
  });

  it('ignores a token with no session anchor instead of failing it closed', async () => {
    // Tokens minted before the sessionId claim existed must not all 401 at deploy time; they
    // expire within the access-token lifetime anyway.
    await expect(service.isRevoked(undefined)).resolves.toBe(false);
    expect(cache.get).not.toHaveBeenCalled();
  });

  describe('when the cache is unreachable', () => {
    beforeEach(() => {
      cache.get.mockRejectedValue(new Error('ECONNREFUSED'));
    });

    /**
     * A Redis error is NOT a cache miss. Treating it as one would silently disable revocation for
     * the duration of an outage, so we fall back to the source of truth.
     */
    it('falls back to the database', async () => {
      databaseSays(true);
      await expect(service.isRevoked('session-1')).resolves.toBe(true);
      expect(db.query).toHaveBeenCalledWith(expect.stringContaining('refresh_session_is_revoked($1)'), ['session-1']);
    });

    it('accepts a session the database says is live', async () => {
      databaseSays(false);
      await expect(service.isRevoked('session-1')).resolves.toBe(false);
    });

    it('fails CLOSED when the database is unreachable too', async () => {
      db.query.mockRejectedValue(new Error('db down'));
      await expect(service.isRevoked('session-1')).resolves.toBe(true);
    });
  });

  it('does not throw when the denylist write fails', async () => {
    // The caller has already flagged the refresh_tokens row, so the DB fallback still returns the
    // correct answer; a cache outage must not turn logout into a 500.
    cache.set.mockRejectedValue(new Error('redis down'));
    await expect(service.revoke('session-1')).resolves.toBeUndefined();
  });

  it('ignores empty ids when revoking in bulk', async () => {
    await service.revokeMany(['a', null, undefined, 'b']);
    expect(cache.set).toHaveBeenCalledTimes(2);
  });
});
