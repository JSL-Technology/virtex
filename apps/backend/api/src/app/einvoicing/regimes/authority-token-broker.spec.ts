import type { Logger } from '@nestjs/common';
import {
  AuthorityTokenBroker,
  AuthorityTokenPolicy,
  IssuedToken,
} from './authority-token-broker';
import type { AtomicCacheService } from '../../cache/atomic-cache.service';
import type { CryptoUtil } from '../../shared/utils/crypto.util';
import type { LoadedCertificate } from '../services/certificate-vault.service';

class Refused extends Error {
  constructor(readonly words: readonly string[]) {
    super(words.join(' · '));
  }
}

/**
 * The keeper of an authority's tokens (F-48: the DGII's and the SII's). What the DGII's own suite
 * does not cover: a token belongs to its certificate, and a failure of the shared cache is said,
 * never swallowed.
 */
describe('AuthorityTokenBroker', () => {
  const store = () => {
    const values = new Map<string, unknown>();
    const locks = new Set<string>();
    return {
      values,
      cache: {
        get: jest.fn(async (key: string) => values.get(key)),
        set: jest.fn(
          async (key: string, value: unknown) => void values.set(key, value),
        ),
        del: jest.fn(async (key: string) => void values.delete(key)),
      },
      atomic: {
        claimOnce: jest.fn(async (key: string) =>
          locks.has(key) ? false : (locks.add(key), true),
        ),
        reset: jest.fn(async (key: string) => void locks.delete(key)),
      },
    };
  };
  const crypto = {
    encrypt: (text: string) => `enc:${Buffer.from(text).toString('base64')}`,
    decrypt: (text: string) =>
      Buffer.from(text.slice(4), 'base64').toString('utf8'),
  } as unknown as CryptoUtil;
  const policy: AuthorityTokenPolicy = {
    authority: 'sii',
    expirySkewMs: 60_000,
    handshakeLockMs: 1_000,
    waitPollMs: 10,
    refusalMemoryMs: 60_000,
    refusalOf: (error) => (error instanceof Refused ? error.words : null),
    refused: (words) => new Refused(words),
  };
  const logger = () =>
    ({ warn: jest.fn() }) as unknown as Logger & { warn: jest.Mock };
  const broker = (shared: ReturnType<typeof store>, log = logger()) =>
    new AuthorityTokenBroker(
      policy,
      shared.cache as never,
      shared.atomic as unknown as AtomicCacheService,
      crypto,
      log,
    );
  const certificate = (pem: string) =>
    ({ certificatePem: pem, privateKeyPem: 'k' }) as LoadedCertificate;
  let issued = 0;
  const handshake = jest.fn(async (): Promise<IssuedToken> => ({
    token: `tok-${++issued}`,
    expiresAt: Date.now() + 3_600_000,
  }));

  beforeEach(() => {
    issued = 0;
    jest.clearAllMocks();
  });

  it('never presents a token obtained with another certificate, held or shared', async () => {
    const shared = store();
    const first = broker(shared);
    expect(
      await first.token('org-1:Certificacion', certificate('A'), handshake),
    ).toBe('tok-1');
    // The company made another certificate active: this process and another instance both shake hands.
    expect(
      await first.token('org-1:Certificacion', certificate('B'), handshake),
    ).toBe('tok-2');
    expect(
      await broker(shared).token(
        'org-1:Certificacion',
        certificate('A'),
        handshake,
      ),
    ).toBe('tok-3');
    expect(handshake).toHaveBeenCalledTimes(3);
  });

  it('stores what a later instance reuses under the authority’s own key, encrypted', async () => {
    const shared = store();
    await broker(shared).token(
      'org-1:Certificacion',
      certificate('A'),
      handshake,
    );
    expect([...shared.values.keys()]).toEqual([
      'einvoicing:sii-token:org-1:Certificacion',
    ]);
    expect(
      String(shared.values.get('einvoicing:sii-token:org-1:Certificacion')),
    ).not.toContain('tok-1');
    expect(
      await broker(shared).token(
        'org-1:Certificacion',
        certificate('A'),
        handshake,
      ),
    ).toBe('tok-1');
    expect(handshake).toHaveBeenCalledTimes(1);
  });

  it('says so when the handshake lock cannot be released, and still hands out the token', async () => {
    const shared = store();
    shared.atomic.reset.mockRejectedValueOnce(new Error('redis down'));
    const log = logger();
    expect(
      await broker(shared, log).token(
        'org-1:Certificacion',
        certificate('A'),
        handshake,
      ),
    ).toBe('tok-1');
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'sii_token_lock_release_failed',
        expiresInMs: 1_000,
      }),
      expect.stringContaining('redis down'),
    );
  });

  it('remembers a refusal of the credentials for that certificate only', async () => {
    const shared = store();
    const refusing = jest.fn(async (): Promise<IssuedToken> => {
      throw new Refused(['RUT no autorizado']);
    });
    await expect(
      broker(shared).token('org-1:Produccion', certificate('A'), refusing),
    ).rejects.toBeInstanceOf(Refused);
    // Another instance answers from the shared memory, without asking the authority again.
    await expect(
      broker(shared).token('org-1:Produccion', certificate('A'), refusing),
    ).rejects.toMatchObject({ words: ['RUT no autorizado'] });
    expect(refusing).toHaveBeenCalledTimes(1);
    // Another certificate is tried afresh.
    expect(
      await broker(shared).token(
        'org-1:Produccion',
        certificate('B'),
        handshake,
      ),
    ).toBe('tok-1');
  });

  it('forgets a refusal when told its cause was fixed', async () => {
    const shared = store();
    const tokens = broker(shared);
    await expect(
      tokens.token('org-1:Produccion', certificate('A'), async () =>
        Promise.reject(new Refused(['no'])),
      ),
    ).rejects.toBeInstanceOf(Refused);
    await tokens.forgetRefusal('org-1:Produccion');
    expect(
      await tokens.token('org-1:Produccion', certificate('A'), handshake),
    ).toBe('tok-1');
  });

  it('reads a stored refusal it cannot understand as none, and says so', async () => {
    const shared = store();
    shared.values.set('einvoicing:sii-refusal:org-1:Produccion', '{not json');
    const log = logger();
    expect(
      await broker(shared, log).token(
        'org-1:Produccion',
        certificate('A'),
        handshake,
      ),
    ).toBe('tok-1');
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'sii_token_cache_error' }),
      expect.any(String),
    );
  });

  it('does not remember a failure that is not a refusal of the credentials', async () => {
    const shared = store();
    const tokens = broker(shared);
    await expect(
      tokens.token('org-1:Produccion', certificate('A'), async () =>
        Promise.reject(new Error('timeout')),
      ),
    ).rejects.toThrow('timeout');
    expect(
      await tokens.token('org-1:Produccion', certificate('A'), handshake),
    ).toBe('tok-1');
  });
});
