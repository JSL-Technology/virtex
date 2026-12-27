import 'reflect-metadata';
import { Controller, Get, Module, Res, StreamableFile } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { NOTICES_HEADER } from '@virtex/shared/types';
import { generatedFileResponse } from '../../common/http/file-response';
import type { HttpResponse } from '../../common/http/http.types';
import { corsOriginsOf, httpCorsOptions } from './cors-origins';
import { environmentWith } from '../../config/testing/environment';

describe('the origins this API answers', () => {
  const origins = (written?: string) => corsOriginsOf(environmentWith({ CORS_ORIGIN: written }).get('CORS_ORIGIN'));

  it('reads the configured list, without the empty entries a stray comma leaves', () => {
    expect(origins('https://app.example.com, ,https://pos.example.com,')).toEqual({
      http: ['https://app.example.com', 'https://pos.example.com'],
      websocket: ['wss://app.example.com', 'wss://pos.example.com'],
    });
  });

  it('falls back to the local development servers when nothing is configured', () => {
    expect(origins(undefined).http).toContain('http://localhost:4200');
    expect(origins('')).toEqual(origins(undefined));
  });

  /** Neither is an origin, and a browser compares them letter by letter: each used to match nobody, in silence. */
  it.each(['https://app.example.com/', 'https://app.example.com/app', 'app.example.com', '*'])('refuses %s, which no browser would ever send', (written) => {
    expect(() => origins(written)).toThrow(/CORS_ORIGIN/);
  });
});

const CLIENT = 'https://app.example.com';

@Controller('cors')
class CorsProbeController {
  /** A file, as every route that answers with one sends it. */
  @Get('file')
  file(@Res({ passthrough: true }) reply: HttpResponse): StreamableFile {
    reply.header(NOTICES_HEADER, '[]');
    return generatedFileResponse(reply, { body: '607|138518932|202611|0', fileName: 'DGII_607_202611.txt', contentType: 'text/plain; charset=utf-8' });
  }
}

@Module({ controllers: [CorsProbeController] })
class CorsProbeModule {}

describe('httpCorsOptions, as a browser on another origin receives a file', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [CorsProbeModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.enableCors(httpCorsOptions([CLIENT]));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  const exposed = (header: string | string[] | number | undefined) =>
    String(header ?? '')
      .split(',')
      .map((name) => name.trim().toLowerCase())
      .filter(Boolean);

  it("lets the client's script read the name the API gave the file, and the request's notices", async () => {
    const response = await app.inject({ method: 'GET', url: '/cors/file', headers: { origin: CLIENT } });
    expect(response.statusCode).toBe(200);
    expect(response.headers['access-control-allow-origin']).toBe(CLIENT);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    // Without these, the script of a page on another origin sees `null` for both headers: the file
    // is saved under the client's fallback name, and a caveat is never shown.
    expect(exposed(response.headers['access-control-expose-headers'])).toEqual(expect.arrayContaining(['content-disposition', NOTICES_HEADER.toLowerCase()]));
    expect(response.headers['content-disposition']).toBe(`attachment; filename="DGII_607_202611.txt"; filename*=UTF-8''DGII_607_202611.txt`);
  });

  it('answers a preflight for the methods and credentials the client uses', async () => {
    const response = await app.inject({
      method: 'OPTIONS',
      url: '/cors/file',
      headers: { origin: CLIENT, 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'idempotency-key, x-xsrf-token' },
    });
    expect(response.statusCode).toBe(204);
    expect(response.headers['access-control-allow-origin']).toBe(CLIENT);
    expect(String(response.headers['access-control-allow-methods'])).toContain('PATCH');
    expect(exposed(response.headers['access-control-allow-headers'])).toEqual(expect.arrayContaining(['idempotency-key', 'x-xsrf-token']));
  });

  it('grants nothing to an origin that is not configured', async () => {
    const response = await app.inject({ method: 'GET', url: '/cors/file', headers: { origin: 'https://attacker.example' } });
    // The header a browser checks before it lets a script read the response; without it, nothing
    // else the response carries (the credentials flag, the exposed names) is granted.
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });
});
