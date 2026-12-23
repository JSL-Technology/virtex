import axios from 'axios';
import { CounterpartyServiceError, DgiiCounterpartyClient, rootElementOf, serviceUrl, tokenOf } from './dgii-counterparty-client';
import { DgiiDirectoryService, DirectoryUnavailableError, entryOf } from './dgii-directory.service';

/**
 * The HTTP side of delivering an e-CF to a buyer (audit 2026-12-12, N-01): the receptor's standard
 * resources, its optional authentication, the outbound guard, and the DGII's directory.
 */
describe('DgiiCounterpartyClient', () => {
  const signer = { sign: jest.fn((xml: string) => `${xml}<!--signed-->`) };
  const config = { httpTimeoutMs: 1000 };
  let request: jest.SpyInstance;
  let client: DgiiCounterpartyClient;
  const certificate = {} as never;
  const previous = process.env['EXTERNAL_EFFECTS'];

  beforeAll(() => {
    process.env['EXTERNAL_EFFECTS'] = 'all';
  });
  afterAll(() => {
    if (previous === undefined) delete process.env['EXTERNAL_EFFECTS'];
    else process.env['EXTERNAL_EFFECTS'] = previous;
  });

  beforeEach(() => {
    request = jest.spyOn(axios, 'request');
    signer.sign.mockClear();
    client = new DgiiCounterpartyClient(config as never, signer as never);
  });
  afterEach(() => request.mockRestore());

  // A public address literal: the guard resolves nothing, and nothing leaves the test.
  const host = 'https://8.8.8.8/ambiente/receptor';

  it('posts the e-CF to the standard reception resource, without a token where none is declared', async () => {
    request.mockResolvedValueOnce({ status: 200, data: '<ARECF/>' });
    const answer = await client.deliver('org', { receptionUrl: host, authenticationUrl: null }, '<ECF/>', '199862341E310000000001.xml', certificate);
    expect(answer).toEqual({ status: 200, body: '<ARECF/>', endpoint: `${host}/fe/recepcion/api/ecf` });
    const options = request.mock.calls[0][0];
    expect(options).toMatchObject({ method: 'POST', url: `${host}/fe/recepcion/api/ecf`, maxRedirects: 0, proxy: false });
    expect(options.headers.Authorization).toBeUndefined();
    expect(options.httpsAgent).toBeDefined();
  });

  it('authenticates first where the receptor declared it, signing the seed under its own root', async () => {
    request
      .mockResolvedValueOnce({ status: 200, data: '<?xml version="1.0"?><SemillaModel><valor>abc</valor><fecha>x</fecha></SemillaModel>' })
      .mockResolvedValueOnce({ status: 200, data: JSON.stringify({ token: 'tok-1', expira: new Date(Date.now() + 3_600_000).toISOString() }) })
      .mockResolvedValueOnce({ status: 200, data: '<ARECF/>' })
      .mockResolvedValueOnce({ status: 200, data: '<ARECF/>' });
    const target = { receptionUrl: host, authenticationUrl: host };
    await client.deliver('org', target, '<ECF/>', 'f.xml', certificate);
    await client.deliver('org', target, '<ECF/>', 'f.xml', certificate);

    expect(request.mock.calls.map(([options]) => `${options.method} ${options.url}`)).toEqual([
      `GET ${host}/fe/autenticacion/api/semilla`,
      `POST ${host}/fe/autenticacion/api/validacioncertificado`,
      `POST ${host}/fe/recepcion/api/ecf`,
      // The token is reused while it lasts.
      `POST ${host}/fe/recepcion/api/ecf`,
    ]);
    expect(signer.sign).toHaveBeenCalledWith(expect.stringContaining('<SemillaModel>'), certificate, 'SemillaModel');
    expect(request.mock.calls[2][0].headers.Authorization).toBe('Bearer tok-1');
  });

  it('replaces a token the receptor refuses, once', async () => {
    request
      .mockResolvedValueOnce({ status: 200, data: '<semillamodel><valor>a</valor></semillamodel>' })
      .mockResolvedValueOnce({ status: 200, data: '<respuestaautenticacion><token>old</token></respuestaautenticacion>' })
      .mockRejectedValueOnce({ response: { status: 401, data: '' } })
      .mockResolvedValueOnce({ status: 200, data: '<semillamodel><valor>b</valor></semillamodel>' })
      .mockResolvedValueOnce({ status: 200, data: '<respuestaautenticacion><token>new</token></respuestaautenticacion>' })
      .mockResolvedValueOnce({ status: 200, data: '<ARECF/>' });
    await client.deliver('org', { receptionUrl: host, authenticationUrl: host }, '<ECF/>', 'f.xml', certificate);
    expect(request.mock.calls[5][0].headers.Authorization).toBe('Bearer new');
    expect(signer.sign).toHaveBeenLastCalledWith(expect.any(String), certificate, 'semillamodel');
  });

  it('keeps the body of a refusal, which can carry the acknowledgement', async () => {
    request.mockRejectedValueOnce({ response: { status: 400, data: '<ARECF><Estado>1</Estado></ARECF>' } });
    const error = await client.deliver('org', { receptionUrl: host, authenticationUrl: null }, '<ECF/>', 'f.xml', certificate).catch((e) => e);
    expect(error).toBeInstanceOf(CounterpartyServiceError);
    expect(error).toMatchObject({ reason: 'refused', retryable: false, body: '<ARECF><Estado>1</Estado></ARECF>' });
  });

  it('calls a service that does not answer retryable', async () => {
    request.mockRejectedValueOnce(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }));
    await expect(client.deliver('org', { receptionUrl: host, authenticationUrl: null }, '<ECF/>', 'f.xml', certificate)).rejects.toMatchObject({
      reason: 'unreachable',
      retryable: true,
    });
  });

  it.each([
    ['http://8.8.8.8/r', 'scheme_not_allowed'],
    ['https://10.0.0.5/r', 'private_address'],
    ['https://169.254.169.254/latest', 'private_address'],
    ['https://user:pw@8.8.8.8/r', 'credentials_in_url'],
    ['https://8.8.8.8:2222/r', 'port_not_allowed'],
  ])('refuses %s before sending anything (%s)', async (receptionUrl, rejection) => {
    await expect(client.deliver('org', { receptionUrl, authenticationUrl: null }, '<ECF/>', 'f.xml', certificate)).rejects.toMatchObject({
      reason: 'endpoint_refused',
      detail: expect.stringContaining(rejection),
    });
    expect(request).not.toHaveBeenCalled();
  });
});

describe('receptor helpers', () => {
  it('appends the standard resource to a host, unless the host already names it', () => {
    expect(serviceUrl('https://h/ecf/', '/fe/recepcion/api/ecf')).toBe('https://h/ecf/fe/recepcion/api/ecf');
    expect(serviceUrl('https://h/ecf/FE/Recepcion/api/ecf', '/fe/recepcion/api/ecf')).toBe('https://h/ecf/FE/Recepcion/api/ecf');
  });

  it('reads the token in either of the two forms the standard allows', () => {
    expect(tokenOf('{"Token":"a","Expira":"2030-01-01T00:00:00Z"}')).toEqual({ token: 'a', expiresAt: Date.parse('2030-01-01T00:00:00Z') });
    expect(tokenOf('<respuestaautenticacion><token>b</token><expira>2030-01-01T00:00:00Z</expira></respuestaautenticacion>')?.token).toBe('b');
    expect(tokenOf('{"error":"no"}')).toBeNull();
    expect(tokenOf('not json')).toBeNull();
  });

  it('names the root of the seed as served', () => {
    expect(rootElementOf('\uFEFF<?xml version="1.0"?><!-- x --><SemillaModel xmlns:xsi="i"><valor/></SemillaModel>')).toBe('SemillaModel');
    expect(rootElementOf('<ns:semillamodel/>')).toBe('semillamodel');
    expect(rootElementOf('{"seed":1}')).toBeNull();
    // A root behind a comment that holds markup is read as the document's own.
    expect(rootElementOf('<!-- <Otro/> --><SemillaModel><valor/></SemillaModel>')).toBe('SemillaModel');
    // R-23: a counterparty's answer that declares a document type is not parsed at all.
    expect(rootElementOf('<?xml version="1.0"?><!DOCTYPE SemillaModel [<!ENTITY x SYSTEM "file:///etc/hosts">]><SemillaModel>&x;</SemillaModel>')).toBeNull();
  });
});

describe('DGII directory', () => {
  it('takes the entry of the RNC asked about, in any letter case, and nobody else’s', () => {
    const answer = [
      { nombre: 'Otro', rnc: '199910109', urlRecepcion: 'https://otro' },
      { Nombre: 'Cliente SRL', RNC: '199246756', UrlRecepcion: 'https://cliente/ecf', UrlAceptacion: 'https://cliente/ecf', UrlOpcional: '' },
    ];
    expect(entryOf(answer, '199246756')).toEqual({
      rnc: '199246756',
      name: 'Cliente SRL',
      receptionUrl: 'https://cliente/ecf',
      approvalUrl: 'https://cliente/ecf',
      authenticationUrl: null,
    });
    expect(entryOf(answer, '999999999')).toBeNull();
    expect(entryOf([], '199246756')).toBeNull();
    expect(entryOf([{ rnc: '199246756', urlRecepcion: '' }], '199246756')).toBeNull();
  });

  describe('lookup', () => {
    const store = new Map<string, string>();
    const cache = { get: jest.fn(async (k: string) => store.get(k)), set: jest.fn(async (k: string, v: string) => void store.set(k, v)) };
    const auth = { getToken: jest.fn(async () => 'dgii-token'), invalidate: jest.fn(async () => undefined) };
    const endpoints = { environment: 'TesteCF', directory: 'https://ecf.dgii.gov.do/testecf/consultadirectorio/api/consultas/obtenerdirectorioporrnc' };
    const config = { transmissionEndpointsFor: jest.fn(async () => endpoints), httpTimeoutMs: 1000 };
    let get: jest.SpyInstance;
    let directory: DgiiDirectoryService;

    beforeEach(() => {
      store.clear();
      get = jest.spyOn(axios, 'get');
      auth.getToken.mockClear();
      auth.invalidate.mockClear();
      directory = new DgiiDirectoryService(config as never, auth as never, cache as never);
    });
    afterEach(() => get.mockRestore());

    it('asks with the issuer’s bearer token, and answers from the cache afterwards', async () => {
      get.mockResolvedValueOnce({ data: [{ nombre: 'C', rnc: '199246756', urlRecepcion: 'https://c' }] });
      await expect(directory.lookup('org', '199246756', {} as never)).resolves.toMatchObject({ receptionUrl: 'https://c' });
      await expect(directory.lookup('org', '199246756', {} as never)).resolves.toMatchObject({ receptionUrl: 'https://c' });
      expect(get).toHaveBeenCalledTimes(1);
      expect(get.mock.calls[0][1]).toMatchObject({ params: { RNC: '199246756' }, headers: { Authorization: 'Bearer dgii-token' } });
    });

    it('reads a 404 as «not a receptor», and caches that too', async () => {
      get.mockRejectedValueOnce({ response: { status: 404 } });
      await expect(directory.lookup('org', '199246756', {} as never)).resolves.toBeNull();
      await expect(directory.lookup('org', '199246756', {} as never)).resolves.toBeNull();
      expect(get).toHaveBeenCalledTimes(1);
      expect(cache.set).toHaveBeenLastCalledWith(expect.any(String), 'null', DgiiDirectoryService.NOT_FOUND_TTL_MS);
    });

    it('shakes hands again once when the token is refused, and reports an outage as one', async () => {
      get.mockRejectedValueOnce({ response: { status: 401 } }).mockResolvedValueOnce({ data: [] });
      await expect(directory.lookup('org', '199246756', {} as never)).resolves.toBeNull();
      expect(auth.invalidate).toHaveBeenCalledWith('org');
      expect(auth.getToken).toHaveBeenLastCalledWith('org', {}, true);

      get.mockRejectedValueOnce({ code: 'ECONNRESET' });
      await expect(directory.lookup('org', '199910109', {} as never)).rejects.toMatchObject({ messageKey: 'einvoicing.transport.authority_unreachable' });
    });

    it('says when the environment publishes no directory, and never asks about a malformed RNC', async () => {
      config.transmissionEndpointsFor.mockResolvedValueOnce({ environment: 'CerteCF', directory: null } as never);
      await expect(directory.lookup('org', '199246756', {} as never)).rejects.toBeInstanceOf(DirectoryUnavailableError);
      await expect(directory.lookup('org', '13124', {} as never)).resolves.toBeNull();
      expect(get).not.toHaveBeenCalled();
    });
  });
});
