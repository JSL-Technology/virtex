import axios, { AxiosError, AxiosHeaders } from 'axios';
import { ServiceUnavailableError } from '../../../i18n/localized.exception';
import { DgiiTransportService, ECF_VALIDITY_NOT_OFFERED, RANGE_VOID_NOT_OFFERED } from './dgii-transport.service';
import { AuthorityServiceNotOfferedError } from '../fiscal-regime.types';
import { DgiiCredentialsRefusedError } from './dgii-error-message';
import { DGII_HTTPS_AGENT } from './dgii-http';
import { decisiveTrackId } from './dgii.adapter';

jest.mock('axios', () => {
  const actual = jest.requireActual('axios');
  return { ...actual, __esModule: true, default: { ...actual.default, get: jest.fn(), post: jest.fn() }, get: jest.fn(), post: jest.fn() };
});

const mocked = axios as unknown as { get: jest.Mock; post: jest.Mock };

/** An HTTP error the way axios raises it. */
function httpError(status: number, data: unknown): AxiosError {
  const error = new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_REQUEST');
  error.response = { status, statusText: '', data, headers: {}, config: { headers: new AxiosHeaders() } } as never;
  return error;
}

describe('DgiiTransportService against the DGII services as they answer', () => {
  const endpoints = {
    reception: 'https://ecf.dgii.gov.do/testecf/recepcion/api/facturaselectronicas',
    trackIds: 'https://ecf.dgii.gov.do/testecf/consultatrackids/api/trackids/consulta',
    commercialApproval: 'https://ecf.dgii.gov.do/testecf/aprobacioncomercial/api/aprobacioncomercial',
    voidRange: 'https://ecf.dgii.gov.do/testecf/anulacionrangos/api/operaciones/anularrango',
  };
  const config = { httpTimeoutMs: 1_000, transmissionEndpointsFor: async () => endpoints };
  const transport = new DgiiTransportService(config as never);

  beforeEach(() => {
    mocked.get.mockReset();
    mocked.post.mockReset();
  });

  it('posts the e-CF as the multipart field «xml», named RNCEmisor + e-NCF, through the DGII agent', async () => {
    mocked.post.mockResolvedValue({ data: { trackId: 'f0e1', mensajes: [] } });
    const result = await transport.sendEcf('org', 'tok', '<ECF/>', '199190319', 'E310000000001');
    expect(result.trackId).toBe('f0e1');
    const [url, form, options] = mocked.post.mock.calls[0];
    expect(url).toBe(endpoints.reception);
    expect(form.getBuffer().toString()).toContain('name="xml"; filename="199190319E310000000001.xml"');
    expect(options.headers.Authorization).toBe('Bearer tok');
    expect(options.httpsAgent).toBe(DGII_HTTPS_AGENT);
  });

  it('records the DGII’s own refusal of a document as «Rechazado», with its words', async () => {
    mocked.post.mockRejectedValue(httpError(400, { trackId: null, mensajes: [{ valor: 'La firma del XML no es válida', codigo: 1 }] }));
    const result = await transport.sendEcf('org', 'tok', '<ECF/>', '199190319', 'E310000000001');
    expect(result.estado).toBe('Rechazado');
    expect(result.mensajes).toEqual(['La firma del XML no es válida']);
  });

  it('never takes a refusal of the credentials for a verdict on the document', async () => {
    mocked.post.mockRejectedValue(httpError(400, 'El RNC 199190319 del certificado no está delegado para realizar transacciones.'));
    await expect(transport.sendEcf('org', 'tok', '<ECF/>', '199190319', 'E310000000001')).rejects.toBeInstanceOf(
      DgiiCredentialsRefusedError,
    );
  });

  it('retries, rather than records as rejected, a 4xx that carries no word from the DGII', async () => {
    mocked.post.mockRejectedValue(httpError(400, '<!DOCTYPE html><html><head><title>400 Bad Request</title></head></html>'));
    await expect(transport.sendEcf('org', 'tok', '<ECF/>', '199190319', 'E310000000001')).rejects.toBeInstanceOf(ServiceUnavailableError);
    mocked.post.mockRejectedValue(httpError(400, ''));
    await expect(transport.sendEcf('org', 'tok', '<ECF/>', '199190319', 'E310000000001')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('reports a 401 as the token refused, never as the document rejected: the session renews it', async () => {
    mocked.post.mockRejectedValue(httpError(401, ''));
    await expect(transport.sendEcf('org', 'tok', '<ECF/>', '199190319', 'E310000000001')).rejects.toMatchObject({
      messageKey: 'einvoicing.transport.authority_token_rejected',
      httpStatus: 401,
    });
  });

  it('reads «TrackId no encontrado.» (HTTP 400) as nothing received, not as an outage', async () => {
    mocked.get.mockRejectedValue(httpError(400, { codigo: 0, estado: 'TrackId no encontrado.' }));
    await expect(transport.queryTrackIds('org', 'tok', '199190319', 'E310000000001')).resolves.toEqual([]);
    mocked.get.mockRejectedValue(httpError(500, ''));
    await expect(transport.queryTrackIds('org', 'tok', '199190319', 'E310000000001')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('says «nobody to ask» where the environment publishes no trackId lookup, without calling anything', async () => {
    const certification = new DgiiTransportService(
      { httpTimeoutMs: 1_000, transmissionEndpointsFor: async () => ({ ...endpoints, trackIds: null }) } as never,
    );
    await expect(certification.queryTrackIds('org', 'tok', '199190319', 'E310000000001')).resolves.toBeNull();
    expect(mocked.get).not.toHaveBeenCalled();
  });

  it('refuses, without calling anything, the status query and the range annulment where certification publishes neither (R-21)', async () => {
    const certification = new DgiiTransportService({
      httpTimeoutMs: 1_000,
      transmissionEndpointsFor: async () => ({ ...endpoints, environment: 'CerteCF', ecfValidity: null, voidRange: null }),
      endpointsFor: async () => ({ ...endpoints, environment: 'CerteCF', ecfValidity: null, voidRange: null }),
    } as never);
    const validity = certification.queryEcfValidity('org', 'tok', { rncEmisor: '199190319', eNcf: 'E310000000001' });
    await expect(validity).rejects.toBeInstanceOf(AuthorityServiceNotOfferedError);
    await expect(validity).rejects.toMatchObject({ messageKey: ECF_VALIDITY_NOT_OFFERED, params: { environment: 'CerteCF' } });
    const annulment = certification.voidSequenceRange('org', 'tok', '<ANECF/>');
    await expect(annulment).rejects.toMatchObject({ messageKey: RANGE_VOID_NOT_OFFERED, params: { environment: 'CerteCF' } });
    expect(mocked.get).not.toHaveBeenCalled();
    expect(mocked.post).not.toHaveBeenCalled();
    await expect(certification.offers('org', 'voidRange')).resolves.toEqual({ offered: false, environment: 'CerteCF' });
    const testing = new DgiiTransportService({ httpTimeoutMs: 1_000, endpointsFor: async () => ({ ...endpoints, environment: 'TesteCF' }) } as never);
    await expect(testing.offers('org', 'voidRange')).resolves.toEqual({ offered: true, environment: 'TesteCF' });
  });

  it('names a commercial approval RNCComprador + e-NCF, as the standard asks', async () => {
    mocked.post.mockResolvedValue({ data: { estado: 'Aceptado' } });
    await transport.sendCommercialApproval('org', 'tok', '<ACECF/>', '199672917', 'E310000000001');
    const [url, form] = mocked.post.mock.calls[0];
    expect(url).toBe(endpoints.commercialApproval);
    const body = form.getBuffer().toString();
    expect(body).toContain('filename="199672917E310000000001.xml"');
    expect(body).toContain('Content-Type: text/xml');
  });

  // «Recepción de aprobación comercial»: { mensaje: [], estado, codigo } (*Descripción Técnica
  // Servicios DGII*, pág. 33–34). None of its words is one of a document's reception, and a refusal
  // was recorded as sent (QA-16).
  it.each([
    [{ mensaje: [], estado: 'Aprobación comercial aprobada', codigo: '1' }, 'Aceptado', []],
    [
      { mensaje: ['Factura no encontrada para esta Aprobación Comercial'], estado: 'Aprobación comercial rechazada', codigo: '2' },
      'Rechazado',
      ['Factura no encontrada para esta Aprobación Comercial'],
    ],
    [{ mensaje: ['Certificado y/o firma inválida.'], estado: '', codigo: 2 }, 'Rechazado', ['Certificado y/o firma inválida.']],
  ])('reads the DGII’s own answer to an approval: %j', async (data, estado, mensajes) => {
    mocked.post.mockResolvedValue({ data });
    await expect(transport.sendCommercialApproval('org', 'tok', '<ACECF/>', '199672917', 'E310000000001')).resolves.toMatchObject({ estado, mensajes });
  });

  it('retries an approval the DGII could not process and asks for again', async () => {
    mocked.post.mockResolvedValue({
      data: { mensaje: ['No fue posible procesar la Aprobación Comercial. Favor intentar nuevamente'], estado: 'Aprobación comercial rechazada', codigo: '2' },
    });
    await expect(transport.sendCommercialApproval('org', 'tok', '<ACECF/>', '199672917', 'E310000000001')).rejects.toMatchObject({
      messageKey: 'einvoicing.do.authority_asks_to_send_again',
      delivery: 'NOT_DELIVERED',
    });
  });

  // «Anulación de e-NCF»: { rnc, codigo, nombre, mensajes: [] }, with no state (pág. 36–37).
  it.each([
    [['Las secuencias fueron anuladas correctamente'], 'Aceptado'],
    [['Las secuencias fueron anuladas correctamente con excepción de las secuencias del detalle'], 'Aceptado Condicional'],
    [['No fue posible anular las secuencias'], 'Rechazado'],
  ])('reads the DGII’s own answer to an annulment: %j', async (mensajes, estado) => {
    mocked.post.mockResolvedValue({ data: { rnc: '199672917', codigo: '01', nombre: 'Anulación', mensajes } });
    await expect(transport.voidSequenceRange('org', 'tok', '<ANECF/>')).resolves.toMatchObject({ estado, mensajes });
  });

  it.each(['sendCommercialApproval', 'voidSequenceRange'] as const)('reads a 4xx of %s as the DGII’s refusal, not as an outage to retry', async (service) => {
    mocked.post.mockRejectedValue(httpError(400, { mensajes: ['El archivo XML no cumple con la especificación técnica'] }));
    await expect(transport[service]('org', 'tok', '<X/>', '199672917', 'E310000000001')).resolves.toMatchObject({
      estado: 'Rechazado',
      mensajes: ['El archivo XML no cumple con la especificación técnica'],
    });
  });

  it('keeps the DGII’s message when it refuses an approval', async () => {
    mocked.post.mockRejectedValue(httpError(400, 'El RNC del certificado no está delegado para realizar transacciones para el RNC: 199672917'));
    await expect(transport.sendCommercialApproval('org', 'tok', '<ACECF/>', '199672917', 'E310000000001')).rejects.toMatchObject({
      authorityMessages: ['El RNC del certificado no está delegado para realizar transacciones para el RNC: 199672917'],
    });
  });
});

describe('decisiveTrackId: what became of an e-NCF sent more than once', () => {
  const entry = (trackId: string, estado: string) => ({ trackId, estado });

  it.each([
    [[entry('a', 'Rechazado'), entry('b', 'Aceptado')], 'b'],
    [[entry('a', 'Aceptado'), entry('b', 'Rechazado')], 'a'],
    [[entry('a', 'Rechazado'), entry('b', 'En Proceso')], 'b'],
    [[entry('a', 'Rechazado'), entry('b', 'Aceptado Condicional')], 'b'],
    [[entry('a', 'Aceptado Condicional'), entry('b', 'Aceptado')], 'b'],
    [[entry('a', 'Rechazado')], 'a'],
  ])('%j → %s', (entries, expected) => {
    expect(decisiveTrackId(entries)?.trackId).toBe(expected);
  });

  it('has nothing to say about no entries', () => {
    expect(decisiveTrackId([])).toBeUndefined();
  });
});
