import { TransmissionConfigService } from './transmission-config.service';
import { ProcessFiscalBinding } from './process-fiscal-binding';
import { checkPublicHttpsEndpoint, isBlockedAddress } from '../../common/net/outbound-address';

/**
 * FAC-EINV-04: the endpoint and credential of the authority were process-wide environment
 * variables, shared by every tenant of a market.
 */
describe('checkPublicHttpsEndpoint', () => {
  it.each([
    ['http://pac.example.com/stamp', 'scheme_not_allowed'],
    ['https://user:pw@pac.example.com/', 'credentials_in_url'],
    ['https://pac.example.com:22/', 'port_not_allowed'],
    ['https://127.0.0.1/stamp', 'private_address'],
    ['https://169.254.169.254/latest/meta-data', 'private_address'],
    ['https://[::1]/', 'private_address'],
    ['https://10.0.0.5/', 'private_address'],
    ['not a url', 'invalid_url'],
  ])('refuses %s (%s)', async (url, reason) => {
    await expect(checkPublicHttpsEndpoint(url)).resolves.toBe(reason);
  });

  it('accepts a public HTTPS address', async () => {
    await expect(checkPublicHttpsEndpoint('https://8.8.8.8/stamp')).resolves.toBeNull();
  });

  it('the address check is the same one the workflow webhooks use', () => {
    expect(isBlockedAddress('192.168.1.10')).toBe(true);
    expect(isBlockedAddress('1.1.1.1')).toBe(false);
  });
});

describe('TransmissionConfigService', () => {
  const build = (initial: Record<string, unknown> | null, env: Record<string, string> = {}) => {
    let stored = initial ? { ...initial } : null;
    const query = {
      addSelect: () => query,
      where: () => query,
      andWhere: () => query,
      getOne: async () => (stored ? { ...stored } : null),
    };
    const repository = {
      createQueryBuilder: () => query,
      create: (value: object) => ({ ...value }),
      save: jest.fn(async (value: Record<string, unknown>) => {
        stored = { ...value };
        return value;
      }),
    };
    // A reversible stand-in for the at-rest cipher: the service must store only what it returns.
    const crypto = { encrypt: (plain: string) => `enc(${plain})`, decrypt: (cipher: string) => cipher.slice(4, -1) };
    const config = { get: (key: string) => env[key] };
    // The directory the binding reads: one company, whose tax id is 130-45678-1.
    const directory = {
      query: jest.fn(async (sql: string) =>
        sql.includes('count(') ? [{ n: Number(env['COMPANIES'] ?? 1) }] : [{ tax_id: '130-45678-1', found: 1 }],
      ),
    };
    const binding = new ProcessFiscalBinding(config as never, directory as never);
    const service = new TransmissionConfigService(repository as never, crypto as never, config as never, binding);
    return { service, repository, stored: () => stored };
  };

  it('stores the credential encrypted and never returns it', async () => {
    const { service, stored } = build(null);
    const view = await service.save('org-1', 'MX', {
      transmissionEndpoint: 'https://8.8.8.8/stamp',
      credentialScheme: 'BEARER',
      credential: 'token-secreto',
    });
    expect(stored()?.['credentialCiphertext']).toBe('enc(token-secreto)');
    expect(JSON.stringify(view)).not.toContain('token-secreto');
    expect(view).toMatchObject({ configured: true, hasCredential: true, credentialScheme: 'BEARER' });
  });

  it('resolves the tenant target with the decrypted header', async () => {
    const { service } = build({ transmissionEndpoint: 'https://8.8.8.8/s', credentialScheme: 'BASIC', credentialCiphertext: 'enc(usuario:clave)' });
    await expect(service.resolve('org-1', 'MX')).resolves.toMatchObject({
      endpoint: 'https://8.8.8.8/s',
      authorization: `Basic ${Buffer.from('usuario:clave').toString('base64')}`,
      source: 'TENANT',
    });
  });

  it('refuses an endpoint inside the deployment', async () => {
    const { service, repository } = build(null);
    await expect(service.save('org-1', 'CO', { transmissionEndpoint: 'https://169.254.169.254/' })).rejects.toMatchObject({
      messageKey: 'einvoicing.transmission.endpoint_not_allowed',
    });
    expect(repository.save).not.toHaveBeenCalled();
  });

  it.each([
    ['DO', 'einvoicing.transmission.certificate_channel'],
    ['CL', 'einvoicing.transmission.certificate_channel'],
    ['US', 'einvoicing.transmission.no_regime'],
  ])('keeps no channel where the market has none to contract (%s)', async (country, messageKey) => {
    const { service, repository } = build(null);
    await expect(
      service.save('org-1', country, { transmissionEndpoint: 'https://8.8.8.8/recepcion', credentialScheme: 'BEARER', credential: 'token' }),
    ).rejects.toMatchObject({ messageKey, params: { country } });
    expect(repository.save).not.toHaveBeenCalled();
  });

  describe('the process credential belongs to one company and one taxpayer (AUDIT-012)', () => {
    const env = { EINVOICE_MX_ENDPOINT: 'https://8.8.8.8/stamp', EINVOICE_MX_TOKEN: 'shared', EINVOICE_MX_TAXPAYER_ID: '130456781' };

    it('is not used unless the deployment binds it', async () => {
      await expect(build(null, env).service.resolve('org-1', 'MX')).resolves.toBeNull();
    });

    it('serves the bound company, and no other', async () => {
      const bound = { ...env, EINVOICE_PROCESS_TENANT: 'org-1' };
      await expect(build(null, bound).service.resolve('org-1', 'MX')).resolves.toMatchObject({ source: 'PROCESS' });
      await expect(build(null, bound).service.resolve('org-2', 'MX')).resolves.toBeNull();
    });

    it('is not used when the declared taxpayer is missing or is not the company’s', async () => {
      const { EINVOICE_MX_TAXPAYER_ID: _unset, ...undeclared } = env;
      await expect(build(null, { ...undeclared, EINVOICE_PROCESS_TENANT: 'org-1' }).service.resolve('org-1', 'MX')).resolves.toBeNull();
      await expect(
        build(null, { ...env, EINVOICE_MX_TAXPAYER_ID: '101000001', EINVOICE_PROCESS_TENANT: 'org-1' }).service.resolve('org-1', 'MX'),
      ).resolves.toBeNull();
    });

    it('the deprecated switch serves only a database of one company', async () => {
      const legacy = { ...env, EINVOICE_PROCESS_CREDENTIALS: 'allow' };
      await expect(build(null, legacy).service.resolve('org-1', 'MX')).resolves.toMatchObject({ source: 'PROCESS' });
      await expect(build(null, { ...legacy, COMPANIES: '2' }).service.resolve('org-1', 'MX')).resolves.toBeNull();
    });

    it('a company’s own channel always wins over the process one', async () => {
      const own = {
        transmissionEndpoint: 'https://1.1.1.1/own',
        credentialScheme: 'BEARER',
        credentialCiphertext: 'enc(own-token)',
      };
      await expect(build(own, { ...env, EINVOICE_PROCESS_TENANT: 'org-1' }).service.resolve('org-1', 'MX')).resolves.toMatchObject({
        source: 'TENANT',
        authorization: 'Bearer own-token',
      });
    });
  });

  it('BASIC needs user:password, and a credential needs its scheme', async () => {
    const { service } = build(null);
    await expect(service.save('org-1', 'PE', { credential: 'x' })).rejects.toMatchObject({ messageKey: 'einvoicing.transmission.credential_scheme_required' });
    await expect(service.save('org-1', 'PE', { credential: 'sin-dos-puntos', credentialScheme: 'BASIC' })).rejects.toMatchObject({
      messageKey: 'einvoicing.transmission.basic_credential_format',
    });
  });
});
