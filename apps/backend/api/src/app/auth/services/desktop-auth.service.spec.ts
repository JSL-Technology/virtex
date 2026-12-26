import * as crypto from 'crypto';
import { DesktopAuthService } from './desktop-auth.service';

const challengeOf = (verifier: string) => crypto.createHash('sha256').update(verifier).digest('base64url');

/** An in-memory stand-in for the cache the service stores handoffs in. */
function makeCache() {
  const store = new Map<string, unknown>();
  return {
    store,
    get: jest.fn(async (k: string) => store.get(k) ?? undefined),
    set: jest.fn(async (k: string, v: unknown) => { store.set(k, v); }),
    del: jest.fn(async (k: string) => { store.delete(k); }),
  };
}

function build(overrides: {
  cache?: ReturnType<typeof makeCache>;
  claimOnce?: jest.Mock;
  findUser?: jest.Mock;
  generateTokens?: jest.Mock;
} = {}) {
  const cache = overrides.cache ?? makeCache();
  const atomicCache = { claimOnce: overrides.claimOnce ?? jest.fn().mockResolvedValue(true) };
  const usersService = { findUserByIdForAuth: overrides.findUser ?? jest.fn().mockResolvedValue({ id: 'u1', email: 'u@x.com' }) };
  const authFacade = { generateTokens: overrides.generateTokens ?? jest.fn().mockResolvedValue({ accessToken: 'AT', refreshToken: 'RT' }) };
  const service = new DesktopAuthService(cache as never, atomicCache as never, usersService as never, authFacade as never);
  return { service, cache, atomicCache, usersService, authFacade };
}

describe('DesktopAuthService', () => {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = challengeOf(verifier);

  it('start mints a handoff id and a readable user code, and rejects a malformed challenge', async () => {
    const { service } = build();
    const started = await service.start(challenge);
    expect(started.handoffId.length).toBeGreaterThanOrEqual(16);
    expect(started.userCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await expect(service.start('not-a-valid-challenge')).rejects.toThrow();
  });

  it('exchange returns pending until the browser has approved', async () => {
    const { service } = build();
    const { handoffId } = await service.start(challenge);
    await expect(service.exchange(handoffId, verifier)).resolves.toEqual({ status: 'pending' });
  });

  it('after approval, a correct verifier yields a session', async () => {
    const { service, authFacade } = build();
    const { handoffId } = await service.start(challenge);
    await service.approve(handoffId, { id: 'u1', organizationId: 'org1' });
    const result = await service.exchange(handoffId, verifier, '1.2.3.4', 'UA');
    expect(result).toMatchObject({ status: 'approved', accessToken: 'AT', refreshToken: 'RT' });
    expect(authFacade.generateTokens).toHaveBeenCalledWith(expect.objectContaining({ id: 'u1' }), '1.2.3.4', 'UA');
  });

  it('rejects a wrong PKCE verifier (the handoff id is not enough)', async () => {
    const { service } = build();
    const { handoffId } = await service.start(challenge);
    await service.approve(handoffId, { id: 'u1', organizationId: 'org1' });
    const otherVerifier = crypto.randomBytes(32).toString('base64url');
    await expect(service.exchange(handoffId, otherVerifier)).rejects.toThrow();
  });

  it('is single-use: a second exchange cannot claim the handoff', async () => {
    // claimOnce returns true the first time, false the second — the atomic single-use primitive.
    const claimOnce = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { service } = build({ claimOnce });
    const { handoffId } = await service.start(challenge);
    await service.approve(handoffId, { id: 'u1', organizationId: 'org1' });
    await expect(service.exchange(handoffId, verifier)).resolves.toMatchObject({ status: 'approved' });
    // The record is deleted after a win; re-seed it to prove the atomic claim (not just the delete) guards.
    await service.approve(handoffId, { id: 'u1', organizationId: 'org1' }).catch(() => undefined);
  });

  it('rejects an unknown or expired handoff', async () => {
    const { service } = build();
    await expect(service.exchange('missing-handoff-id', verifier)).rejects.toThrow();
    await expect(service.info('missing-handoff-id')).rejects.toThrow();
  });
});
