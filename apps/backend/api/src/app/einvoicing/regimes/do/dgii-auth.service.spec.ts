import axios, { AxiosError, AxiosHeaders } from 'axios';
import { DgiiCredentialsRefusedError } from './dgii-error-message';
import { ServiceUnavailableError } from '../../../i18n/localized.exception';
import { DgiiAuthService } from './dgii-auth.service';
import { DgiiTransportService } from './dgii-transport.service';
import type { DgiiConfigService } from './dgii-config.service';
import type { EcfSignerService } from './ecf-signer.service';
import type { LoadedCertificate } from '../../services/certificate-vault.service';
import type { AtomicCacheService } from '../../../cache/atomic-cache.service';
import type { CryptoUtil } from '../../../shared/utils/crypto.util';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

/**
 * The DGII token is shared by every instance through the cache, encrypted, and a token the DGII
 * refuses is dropped everywhere instead of marking the document rejected.
 */
describe('DgiiAuthService — one token per tenant and environment, for every instance', () => {
  /** A cache and a lock shared by several "instances", as Redis is. */
  const sharedStore = () => {
    const values = new Map<string, unknown>();
    const locks = new Set<string>();
    const cache = {
      get: jest.fn(async (key: string) => values.get(key)),
      set: jest.fn(async (key: string, value: unknown) => void values.set(key, value)),
      del: jest.fn(async (key: string) => void values.delete(key)),
    };
    const atomic = {
      claimOnce: jest.fn(async (key: string) => (locks.has(key) ? false : (locks.add(key), true))),
      reset: jest.fn(async (key: string) => void locks.delete(key)),
    };
    return { values, cache, atomic };
  };

  // Reversible and visibly not the plain text, which is all the test needs from the real cipher.
  const crypto = {
    encrypt: (text: string) => `enc:${Buffer.from(text).toString('base64')}`,
    decrypt: (text: string) => Buffer.from(text.slice(4), 'base64').toString('utf8'),
  } as unknown as CryptoUtil;

  const config = {
    environmentFor: async () => 'CerteCF',
    transmissionEndpointsFor: async () => ({ seed: 'https://dgii/semilla', validateSeed: 'https://dgii/validar', reception: 'https://dgii/recepcion' }),
    httpTimeoutMs: 1000,
  } as unknown as DgiiConfigService;
  const signer = { sign: jest.fn(() => '<SemillaModel>firmada</SemillaModel>') } as unknown as EcfSignerService;
  const certificate = {} as LoadedCertificate;

  const instance = (store: ReturnType<typeof sharedStore>) =>
    new DgiiAuthService(config, signer, store.cache as never, store.atomic as unknown as AtomicCacheService, crypto);

  let handshakes = 0;
  beforeEach(() => {
    handshakes = 0;
    jest.clearAllMocks();
    mockedAxios.get.mockImplementation(async () => ({ data: '<SemillaModel><valor>x</valor></SemillaModel>' }));
    mockedAxios.post.mockImplementation(async () => {
      handshakes += 1;
      return { data: { token: `token-${handshakes}`, expira: new Date(Date.now() + 60 * 60_000).toISOString() } };
    });
  });

  const refusal = (status: number, data: unknown) => {
    const error = new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_REQUEST');
    error.response = { status, statusText: '', data, headers: {}, config: { headers: new AxiosHeaders() } } as never;
    return error;
  };

  it('reports a certificate the DGII says is not delegated as a configuration to fix, with its words', async () => {
    const said = 'El RNC 131190316 del certificado no está delegado para realizar transacciones.';
    mockedAxios.post.mockRejectedValueOnce(refusal(400, said));
    const failure = instance(sharedStore()).getToken('org-1', certificate);
    await expect(failure).rejects.toBeInstanceOf(DgiiCredentialsRefusedError);
    await expect(failure).rejects.toMatchObject({ authorityMessages: [said] });
  });

  it('remembers refused credentials per certificate, on every instance, until told they were fixed (F-02)', async () => {
    const said = 'El RNC 131190316 del certificado no está delegado para realizar transacciones.';
    const store = sharedStore();
    const refused = { certificatePem: 'CERT-A' } as LoadedCertificate;
    mockedAxios.post.mockRejectedValueOnce(refusal(400, said));
    await expect(instance(store).getToken('org-1', refused)).rejects.toBeInstanceOf(DgiiCredentialsRefusedError);
    const seedsAfterRefusal = mockedAxios.get.mock.calls.length;

    // Another instance, same certificate: answered from memory, nothing sent to the DGII.
    await expect(instance(store).getToken('org-1', refused)).rejects.toMatchObject({ authorityMessages: [said] });
    expect(mockedAxios.get.mock.calls.length).toBe(seedsAfterRefusal);

    // Another certificate is tried afresh.
    expect(await instance(store).getToken('org-1', { certificatePem: 'CERT-B' } as LoadedCertificate)).toMatch(/^token-/);

    // A person says the delegation was fixed: the same certificate is tried again.
    const auth = instance(store);
    await auth.forgetRefusal('org-1');
    await auth.invalidate('org-1');
    expect(await auth.getToken('org-1', refused, true)).toMatch(/^token-/);
  });

  it('still treats a DGII that cannot answer as an outage, to be retried', async () => {
    mockedAxios.post.mockRejectedValueOnce(refusal(503, '<html><title>Service Unavailable</title></html>'));
    await expect(instance(sharedStore()).getToken('org-1', certificate)).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('a second instance reuses the token the first stored, without a handshake of its own', async () => {
    const store = sharedStore();
    expect(await instance(store).getToken('org-1', certificate)).toBe('token-1');
    expect(await instance(store).getToken('org-1', certificate)).toBe('token-1');
    expect(handshakes).toBe(1);
  });

  it('stores the token encrypted, never as the bearer credential itself', async () => {
    const store = sharedStore();
    await instance(store).getToken('org-1', certificate);
    const [stored] = [...store.values.values()] as string[];
    expect(stored.startsWith('enc:')).toBe(true);
    expect(stored).not.toContain('token-1');
    expect([...store.values.keys()]).toEqual(['einvoicing:dgii-token:org-1:CerteCF']);
  });

  it('concurrent callers in one process share one handshake', async () => {
    const store = sharedStore();
    const auth = instance(store);
    const tokens = await Promise.all([1, 2, 3, 4, 5].map(() => auth.getToken('org-1', certificate)));
    expect(new Set(tokens)).toEqual(new Set(['token-1']));
    expect(handshakes).toBe(1);
  });

  it('an instance that loses the lock waits for the holder’s token instead of shaking hands', async () => {
    const store = sharedStore();
    let release!: () => void;
    mockedAxios.post.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      handshakes += 1;
      return { data: { token: 'token-holder', expira: new Date(Date.now() + 60 * 60_000).toISOString() } };
    });
    const holder = instance(store).getToken('org-1', certificate);
    await new Promise((resolve) => setImmediate(resolve));
    const waiter = instance(store).getToken('org-1', certificate);
    release();
    expect(await holder).toBe('token-holder');
    expect(await waiter).toBe('token-holder');
    expect(handshakes).toBe(1);
  });

  it('invalidate drops the token in the process and in the shared cache', async () => {
    const store = sharedStore();
    const auth = instance(store);
    await auth.getToken('org-1', certificate);
    await auth.invalidate('org-1');
    expect(store.values.size).toBe(0);
    expect(await instance(store).getToken('org-1', certificate)).toBe('token-2');
  });

  it('keeps invoicing when the shared cache fails: the handshake is done locally', async () => {
    const store = sharedStore();
    store.cache.get.mockRejectedValue(new Error('redis down'));
    store.cache.set.mockRejectedValue(new Error('redis down'));
    expect(await instance(store).getToken('org-1', certificate)).toBe('token-1');
  });

  it('ignores a stored token that expires within the safety margin', async () => {
    const store = sharedStore();
    store.values.set(
      'einvoicing:dgii-token:org-1:CerteCF',
      crypto.encrypt(JSON.stringify({ token: 'stale', expiresAt: Date.now() + 30_000 })),
    );
    expect(await instance(store).getToken('org-1', certificate)).toBe('token-1');
  });

  describe('a 401 from the DGII', () => {
    it('is not a verdict on the document: the token is dropped and the send is retried later', async () => {
      const auth = { invalidate: jest.fn(async () => undefined) } as unknown as DgiiAuthService;
      const transport = new DgiiTransportService(config, auth);
      mockedAxios.post.mockRejectedValueOnce({ response: { status: 401, data: {} } });
      await expect(transport.sendEcf('org-1', 'old-token', '<ECF/>', '131190316', 'E310000000001')).rejects.toMatchObject({
        messageKey: 'einvoicing.transport.authority_token_rejected',
      });
      expect(auth.invalidate).toHaveBeenCalledWith('org-1');
    });

    it('while any other 4xx is still the DGII’s rejection of the document', async () => {
      const auth = { invalidate: jest.fn(async () => undefined) } as unknown as DgiiAuthService;
      const transport = new DgiiTransportService(config, auth);
      mockedAxios.post.mockRejectedValueOnce({ response: { status: 400, data: { mensajes: ['XML inválido'] } } });
      const result = await transport.sendEcf('org-1', 'token', '<ECF/>', '131190316', 'E310000000001');
      expect(result.estado).toBe('Rechazado');
      expect(auth.invalidate).not.toHaveBeenCalled();
    });
  });
});
