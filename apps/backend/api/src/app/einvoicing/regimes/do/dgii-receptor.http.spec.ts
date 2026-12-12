import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import type { FastifyReply } from 'fastify';
import { isLocalizedError, UnauthorizedError } from '../../../i18n/localized.exception';
import { registerMultipart } from '../../../common/uploads/multipart-plugin';
import { UploadInterceptor } from '../../../common/uploads/upload.interceptor';
import { UploadsModule } from '../../../common/uploads/uploads.module';
import {
  MALWARE_SCANNER,
  MalwareScanResult,
  MalwareScanUnavailable,
} from '../../../common/uploads/scanning/malware-scanner';
import { ScriptedScanner } from '../../../common/uploads/testing/scanners';
import { caseInsensitiveRoutePaths } from '../../../shared/http/case-insensitive-paths';
import { DgiiReceptorController } from './dgii-receptor.controller';
import { DgiiReceptorService } from './dgii-receptor.service';

@Catch(HttpException)
class KeyFilter implements ExceptionFilter {
  catch(error: HttpException, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<FastifyReply>()
      .status(error.getStatus())
      .send({ key: isLocalizedError(error) ? error.messageKey : error.message });
  }
}

const SEED = '<?xml version="1.0" encoding="utf-8"?><SemillaModel><valor>abc</valor><fecha>2026-12-10T00:00:00.000Z</fecha></SemillaModel>';
const TOKEN = { token: 'h.p.s', expedido: '2026-12-10T12:00:00Z', expira: '2026-12-10T13:00:00Z' };

/**
 * The receptor's routes over a real Fastify server, as `main.ts` builds it: paths matched without
 * regard to case, the token answered in JSON or XML as the caller asks, and a refused token
 * answered with the RFC 6750 challenge.
 */
describe('DGII receptor over HTTP', () => {
  let app: NestFastifyApplication;
  const receptor = {
    authenticationSeed: jest.fn(async () => SEED),
    authenticate: jest.fn(async () => TOKEN),
    receiveEcf: jest.fn(async (_rnc: string, _xml: string, authorization?: string) => {
      if (authorization === undefined) throw new UnauthorizedError('einvoicing.do.receptor_token_required');
      if (authorization !== 'Bearer h.p.s') throw new UnauthorizedError('einvoicing.do.receptor_token_invalid');
      return '<ARECF/>';
    }),
  };

  /** What the malware scanner answers for the next file: clean unless a test says otherwise. */
  let verdict: () => MalwareScanResult | MalwareScanUnavailable = () => ({ outcome: 'clean' });
  const scanner = new ScriptedScanner(() => verdict());

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [UploadsModule, ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1_000 }])],
      controllers: [DgiiReceptorController],
      providers: [
        { provide: DgiiReceptorService, useValue: receptor },
        { provide: APP_INTERCEPTOR, useClass: UploadInterceptor },
        { provide: APP_FILTER, useClass: KeyFilter },
      ],
    })
      .overrideProvider(MALWARE_SCANNER)
      .useValue(scanner)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter({ rewriteUrl: (req: { url?: string }) => caseInsensitiveRoutePaths(req.url ?? '/') }),
    );
    await registerMultipart(app);
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  afterEach(() => {
    verdict = () => ({ outcome: 'clean' });
    receptor.receiveEcf.mockClear();
  });

  const xmlForm = (xml: string) => {
    const boundary = '----virtexReceptor';
    const payload =
      `--${boundary}\r\nContent-Disposition: form-data; name="xml"; filename="semilla.xml"\r\nContent-Type: text/xml\r\n\r\n` +
      `${xml}\r\n--${boundary}--\r\n`;
    return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
  };
  const inject = (options: Record<string, unknown>) =>
    app.getHttpAdapter().getInstance().inject(options as never);

  it('serves the seed however the path is capitalised, uncached', async () => {
    const response = await inject({ method: 'GET', url: '/einvoicing/do/receptor/101010632/FE/Autenticacion/API/Semilla' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/xml');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toBe(SEED);
  });

  it('answers the token in JSON by default and in XML when asked', async () => {
    const json = await inject({ method: 'POST', url: '/einvoicing/do/receptor/101010632/fe/autenticacion/api/validacioncertificado', ...xmlForm('<SemillaModel/>') });
    expect(json.statusCode).toBe(200);
    expect(JSON.parse(json.body)).toEqual(TOKEN);
    expect(json.headers['cache-control']).toBe('no-store');

    const form = xmlForm('<SemillaModel/>');
    const xml = await inject({
      method: 'POST',
      url: '/einvoicing/do/receptor/101010632/fe/autenticacion/api/validacioncertificado',
      payload: form.payload,
      headers: { ...form.headers, accept: 'application/xml' },
    });
    expect(xml.statusCode).toBe(200);
    expect(xml.body).toBe(
      '<?xml version="1.0" encoding="utf-8"?><RespuestaAutenticacion><token>h.p.s</token>' +
        '<expira>2026-12-10T13:00:00Z</expira><expedido>2026-12-10T12:00:00Z</expedido></RespuestaAutenticacion>',
    );
  });

  it('challenges a request without a token, and names an invalid one', async () => {
    const missing = await inject({ method: 'POST', url: '/einvoicing/do/receptor/101010632/fe/recepcion/api/ecf', ...xmlForm('<ECF/>') });
    expect(missing.statusCode).toBe(401);
    expect(missing.headers['www-authenticate']).toBe('Bearer realm="fe"');

    const form = xmlForm('<ECF/>');
    const invalid = await inject({
      method: 'POST',
      url: '/einvoicing/do/receptor/101010632/FE/Recepcion/api/ECF',
      payload: form.payload,
      headers: { ...form.headers, authorization: 'Bearer x.y.z' },
    });
    expect(invalid.statusCode).toBe(401);
    expect(invalid.headers['www-authenticate']).toBe('Bearer realm="fe", error="invalid_token"');

    const ok = await inject({
      method: 'POST',
      url: '/einvoicing/do/receptor/101010632/fe/recepcion/api/ecf',
      payload: form.payload,
      headers: { ...form.headers, authorization: 'Bearer h.p.s' },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('<ARECF/>');
  });
  it('scans every e-CF before the receptor reads it, and keeps one carrying malware out', async () => {
    const form = xmlForm('<ECF/>');
    const headers = { ...form.headers, authorization: 'Bearer h.p.s' };
    const url = '/einvoicing/do/receptor/101010632/fe/recepcion/api/ecf';
    const scansBefore = scanner.scanned.length;

    verdict = () => ({ outcome: 'infected', signature: 'Win.Test.EICAR_HDB-1' });
    const infected = await inject({ method: 'POST', url, payload: form.payload, headers });
    expect(infected.statusCode).toBe(422);
    expect(JSON.parse(infected.body)).toEqual({ key: 'storage.content_infected' });
    expect(scanner.scanned.at(-1)?.toString('utf8')).toBe('<ECF/>');
    expect(receptor.receiveEcf).not.toHaveBeenCalled();

    verdict = () => ({ outcome: 'clean' });
    const clean = await inject({ method: 'POST', url, payload: form.payload, headers });
    expect(clean.statusCode).toBe(200);
    expect(receptor.receiveEcf).toHaveBeenCalledTimes(1);
    expect(scanner.scanned.length).toBe(scansBefore + 2);
  });

  it('answers 503 while the scanner gives no verdict, so the sender sends the e-CF again later', async () => {
    verdict = () => new MalwareScanUnavailable('no answer within 30000 ms (scripted)');
    const form = xmlForm('<ECF/>');
    const response = await inject({
      method: 'POST',
      url: '/einvoicing/do/receptor/101010632/fe/recepcion/api/ecf',
      payload: form.payload,
      headers: { ...form.headers, authorization: 'Bearer h.p.s' },
    });
    expect(response.statusCode).toBe(503);
    expect(JSON.parse(response.body)).toEqual({ key: 'errors.malware_scan_unavailable' });
    expect(receptor.receiveEcf).not.toHaveBeenCalled();
  });
});
