import { ConfigService } from '@nestjs/config';
import type { Repository } from 'typeorm';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import type { FiscalRegimeSettings } from '../../entities/fiscal-regime-settings.entity';
import type { ProcessFiscalBinding } from '../../services/process-fiscal-binding';
import type { AtomicCacheService } from '../../../cache/atomic-cache.service';
import type { CryptoUtil } from '../../../shared/utils/crypto.util';
import { testSigningCertificate } from '../signing-certificate.testing';
import { XmlSignatureService } from '../xml-signature.service';
import { SiiAuthService } from './sii-auth.service';
import { SiiConfigService } from './sii-config.service';
import {
  SiiCredentialsRefusedError,
  SiiSessionRefusedError,
  SiiTokenRefusedError,
  SiiTransportError,
} from './sii-errors';
import { FakeSii } from './sii-fake-server.testing';
import { SiiSession } from './sii-session';
import { SiiTransportService } from './sii-transport.service';

/**
 * The SII's protocol against a server that reads requests the way the SII does (F-48): the seed
 * signed and exchanged for a token, the envío uploaded as the form the manual describes, and the two
 * status queries — every request checked by the other end, not by a mock told what to accept.
 */
describe('SII client (seed, token, DTEUpload, QueryEstUp, QueryEstDte)', () => {
  let sii: FakeSii;
  const certificate = testSigningCertificate();
  const signatures = new XmlSignatureService();
  const previous = process.env['EXTERNAL_EFFECTS'];

  beforeAll(async () => {
    sii = await FakeSii.start();
  });
  afterAll(async () => {
    await sii.close();
    if (previous === undefined) delete process.env['EXTERNAL_EFFECTS'];
    else process.env['EXTERNAL_EFFECTS'] = previous;
  });
  beforeEach(() => {
    process.env['EXTERNAL_EFFECTS'] = 'fiscal_authority';
    sii.tokenState = null;
    sii.nextUploadStatus = null;
    sii.dropNextUploadAfterStoring = false;
  });

  const sharedStore = () => {
    const values = new Map<string, unknown>();
    const locks = new Set<string>();
    return {
      cache: {
        get: async (key: string) => values.get(key),
        set: async (key: string, value: unknown) => void values.set(key, value),
        del: async (key: string) => void values.delete(key),
      },
      atomic: {
        claimOnce: async (key: string) =>
          locks.has(key) ? false : (locks.add(key), true),
        reset: async (key: string) => void locks.delete(key),
      },
    };
  };
  const crypto = {
    encrypt: (text: string) => `enc:${Buffer.from(text).toString('base64')}`,
    decrypt: (text: string) =>
      Buffer.from(text.slice(4), 'base64').toString('utf8'),
  } as unknown as CryptoUtil;

  /** The client as the module wires it, pointed at the fake through the process override a development process may use. */
  const client = (baseUrl = sii.baseUrl) => {
    const config = new SiiConfigService(
      new ConfigService({
        EINVOICE_CL_BASE_URL: baseUrl,
        EINVOICE_TIMEOUT_MS: '2000',
      }),
      {
        findOne: async () => ({ id: 'settings', environment: 'CERTIFICATION' }),
      } as unknown as Repository<FiscalRegimeSettings>,
      {
        enabled: () => false,
        serves: async () => false,
      } as unknown as ProcessFiscalBinding,
    );
    const transport = new SiiTransportService(config);
    const store = sharedStore();
    const auth = new SiiAuthService(
      config,
      transport,
      signatures,
      store.cache as never,
      store.atomic as unknown as AtomicCacheService,
      crypto,
    );
    return { config, transport, auth };
  };

  /** A minimal envío signed as the SII's profile signs one: the DTE by its `Documento`, the set by `SetDoc`. */
  const envio = (folio: number, total = 1190) => {
    const dte = signatures.signForSii(
      `<?xml version="1.0" encoding="ISO-8859-1"?>\n<DTE xmlns="http://www.sii.cl/SiiDte" version="1.0"><Documento ID="F${folio}T33">` +
        `<Encabezado><IdDoc><TipoDTE>33</TipoDTE><Folio>${folio}</Folio><FchEmis>2027-01-02</FchEmis></IdDoc>` +
        '<Emisor><RUTEmisor>76543210-3</RUTEmisor><RznSoc>COMERCIAL ÑUÑOA LTDA</RznSoc></Emisor><Receptor><RUTRecep>11111111-1</RUTRecep></Receptor>' +
        `<Totales><MntTotal>${total}</MntTotal></Totales></Encabezado></Documento></DTE>`,
      certificate,
      { appendTo: 'DTE', elementId: `F${folio}T33` },
    );
    const body = dte.replace(
      '<?xml version="1.0" encoding="ISO-8859-1"?>\n',
      '',
    );
    const xml = signatures.signForSii(
      `<?xml version="1.0" encoding="ISO-8859-1"?>\n<EnvioDTE xmlns="http://www.sii.cl/SiiDte" version="1.0"><SetDTE ID="SetDoc">${body}</SetDTE></EnvioDTE>`,
      certificate,
      { appendTo: 'EnvioDTE', elementId: 'SetDoc' },
    );
    return {
      senderRut: '11111111-1',
      companyRut: '76543210-3',
      fileName: `EnvioDTE-${folio}.xml`,
      document: Buffer.from(xml, 'latin1'),
    };
  };

  it('signs the seed the way the SII verifies it, and presents one token for every request after', async () => {
    const { auth } = client();
    const before = sii.tokensIssued;
    const token = await auth.getToken('org-1', certificate);
    expect(await auth.getToken('org-1', certificate)).toBe(token);
    expect(sii.tokensIssued - before).toBe(1);
    expect(sii.calls.slice(-2).map((call) => call.service)).toEqual([
      'getSeed',
      'getToken',
    ]);
    // The token went nowhere but the answer: never a parameter of the SII's own authentication.
    expect(JSON.stringify(sii.calls)).not.toContain(token);
  });

  it('is checked by the other end: a seed signed in another profile, or an envío changed after signing, is refused', async () => {
    const { auth, transport } = client();
    // The DTE's profile (a reference by id, the C14N transform) is not the one the SII verifies a seed with.
    const seed = await transport.seed('org-strict');
    const wrongProfile = signatures.signForSii(
      `<?xml version="1.0"?>\n<getToken><item ID="S"><Semilla>${seed}</Semilla></item></getToken>`,
      certificate,
      { appendTo: 'getToken', elementId: 'S' },
    );
    await expect(
      transport.token('org-strict', wrongProfile),
    ).rejects.toBeInstanceOf(SiiCredentialsRefusedError);

    const token = await auth.getToken('org-strict', certificate);
    const form = envio(100);
    const changed = Buffer.from(
      form.document
        .toString('latin1')
        .replace('<MntTotal>1190</MntTotal>', '<MntTotal>1</MntTotal>'),
      'latin1',
    );
    expect(
      (
        await transport.upload('org-strict', token, {
          ...form,
          document: changed,
        })
      ).status,
    ).toBe(8);
  });

  it('reports refused credentials with the SII’s words, and does not ask again with the same certificate', async () => {
    const { auth } = client();
    sii.tokenState = '-07';
    await expect(
      auth.getToken('org-refused', certificate),
    ).rejects.toBeInstanceOf(SiiCredentialsRefusedError);
    const asked = sii.calls.length;
    await expect(
      auth.getToken('org-refused', certificate),
    ).rejects.toMatchObject({
      messageKey: 'einvoicing.cl.authority_refused_credentials',
      authorityMessages: ['Estado -07'],
    });
    expect(sii.calls.length).toBe(asked);
  });

  it('treats a signed seed the SII could not read as this process’s defect, not the credentials', async () => {
    sii.tokenState = '04';
    await expect(
      client().auth.getToken('org-defect', certificate),
    ).rejects.toMatchObject({
      messageKey: 'einvoicing.cl.authentication_request_refused',
      delivery: FiscalDelivery.NOT_DELIVERED,
    });
  });

  it('uploads the envío as the form the manual describes, and reads its TRACKID', async () => {
    const { auth, transport } = client();
    const token = await auth.getToken('org-1', certificate);
    const form = envio(101);
    const receipt = await transport.upload('org-1', token, form);
    expect(receipt).toMatchObject({
      status: 0,
      trackId: sii.envios.at(-1)?.trackId,
      errors: [],
    });
    expect(sii.envios.at(-1)).toMatchObject({
      senderRut: '11111111-1',
      companyRut: '76543210-3',
      fileName: 'EnvioDTE-101.xml',
    });
    // The bytes the SII received are the envío's, ISO-8859-1, exactly as signed: the Ñ is one byte.
    expect(sii.envios.at(-1)?.xml).toBe(form.document.toString('latin1'));
    expect(sii.lastUpload?.body.includes(Buffer.from([0xd1]))).toBe(true);
    expect(sii.lastUpload?.headers['cookie']).toBe(`TOKEN=${token}`);
  });

  it('renews a token the SII stopped honouring and makes the same upload again, once', async () => {
    const { auth, transport } = client();
    const session = new SiiSession(auth, 'org-renew', certificate);
    await session.current();
    sii.expireTokens();
    const before = sii.envios.length;
    const receipt = await session.call((token) =>
      transport.upload('org-renew', token, envio(102)),
    );
    expect(receipt.status).toBe(0);
    expect(sii.envios.length - before).toBe(1);
  });

  it('stops at a token refused again right after its renewal: a session to look at, not an outage', async () => {
    const { auth } = client();
    const session = new SiiSession(auth, 'org-loop', certificate);
    await expect(
      session.call(async () => {
        throw new SiiTokenRefusedError('DTEUpload STATUS 5');
      }),
    ).rejects.toBeInstanceOf(SiiSessionRefusedError);
  });

  it('reads an envío’s state and its counts, and a document’s by its data', async () => {
    const { auth, transport } = client();
    const token = await auth.getToken('org-1', certificate);
    const receipt = await transport.upload('org-1', token, envio(103));
    const state = await transport.uploadStatus('org-1', token, {
      companyRut: '76543210-3',
      trackId: receipt.trackId as string,
    });
    expect(state).toMatchObject({
      estado: 'EPR',
      counts: { informados: 1, aceptados: 1, rechazados: 0, reparos: 0 },
    });

    const query = {
      consultantRut: '11111111-1',
      companyRut: '76543210-3',
      buyerRut: '11111111-1',
      documentType: '33',
      folio: 103,
      issueDate: '2027-01-02',
      total: 1190,
    };
    expect((await transport.documentStatus('org-1', token, query)).estado).toBe(
      'DOK',
    );
    expect(sii.calls.at(-1)?.params).toMatchObject({
      FechaEmisionDte: '02012027',
      MontoDte: '1190',
      FolioDte: '103',
      RutCompania: '76543210',
      DvCompania: '3',
    });
    expect(
      (
        await transport.documentStatus('org-1', token, {
          ...query,
          total: 1000,
        })
      ).estado,
    ).toBe('DNK');
    expect(
      (await transport.documentStatus('org-1', token, { ...query, folio: 999 }))
        .estado,
    ).toBe('FAU');
  });

  it('says an upload whose answer never came may have been filed: UNKNOWN, never resent blind', async () => {
    const { auth, transport } = client();
    const token = await auth.getToken('org-1', certificate);
    sii.dropNextUploadAfterStoring = true;
    const before = sii.envios.length;
    const failure = await transport
      .upload('org-1', token, envio(104))
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SiiTransportError);
    expect((failure as SiiTransportError).delivery).toBe(
      FiscalDelivery.UNKNOWN,
    );
    // It was, in fact, filed: which is why it must be asked about before it is sent again.
    expect(sii.envios.length - before).toBe(1);
  });

  it('sends nothing when this process may not talk to an authority, and says so', async () => {
    process.env['EXTERNAL_EFFECTS'] = 'none';
    const asked = sii.calls.length;
    await expect(
      client().auth.getToken('org-off', certificate),
    ).rejects.toMatchObject({
      messageKey: 'einvoicing.transport.authority_not_contacted',
      delivery: FiscalDelivery.NOT_DELIVERED,
    });
    expect(sii.calls.length).toBe(asked);
  });

  it('refuses an answer that is not the SII’s, rather than reading something into it', async () => {
    await expect(
      client(`${sii.baseUrl}/elsewhere`).auth.getToken('org-lost', certificate),
    ).rejects.toMatchObject({
      messageKey: 'einvoicing.transport.authority_unreachable',
      delivery: FiscalDelivery.NOT_DELIVERED,
      httpStatus: 404,
    });
  });
});
