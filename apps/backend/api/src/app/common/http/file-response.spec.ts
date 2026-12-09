import 'reflect-metadata';
import { Controller, Get, Module, Param, Res, StreamableFile } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import fastifyHelmet from '@fastify/helmet';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Readable } from 'stream';
import { StoredFilePresentation, contentDisposition, generatedFileResponse, inertType, storedFileResponse } from './file-response';
import type { HttpResponse } from './http.types';

describe('inertType', () => {
  it('keeps the raster images and PDF, whatever their case and parameters', () => {
    expect(inertType('image/png')).toBe('image/png');
    expect(inertType('IMAGE/JPEG')).toBe('image/jpeg');
    expect(inertType('application/pdf; name="factura.pdf"')).toBe('application/pdf');
    for (const type of ['image/webp', 'image/gif', 'image/avif']) expect(inertType(type)).toBe(type);
  });

  it('refuses every type a browser renders as a page, and every type it does not know', () => {
    for (const type of ['text/html', 'image/svg+xml', 'application/xhtml+xml', 'text/xml', 'application/xml', 'text/javascript', 'application/octet-stream', 'text/plain', '', 'image/png-but-not', 'xapplication/pdf']) {
      expect(inertType(type)).toBeNull();
    }
    expect(inertType(null)).toBeNull();
    expect(inertType(undefined)).toBeNull();
  });
});

describe('contentDisposition', () => {
  it('names an ordinary file in both forms', () => {
    expect(contentDisposition('attachment', 'factura.pdf')).toBe(`attachment; filename="factura.pdf"; filename*=UTF-8''factura.pdf`);
  });

  it('carries accents exactly, and an ASCII stand-in for agents that read only the plain name', () => {
    expect(contentDisposition('inline', 'Cotización año 2026.pdf')).toBe(
      `inline; filename="Cotizaci_n a_o 2026.pdf"; filename*=UTF-8''Cotizaci%C3%B3n%20a%C3%B1o%202026.pdf`,
    );
  });

  it('cannot be ended early or given parameters by the name', () => {
    const header = contentDisposition('attachment', 'a".pdf"; filename="evil.html\r\nSet-Cookie: x=1');
    expect(header).not.toMatch(/[\r\n]/);
    // One quoted string, then `filename*` — and the name's quotes and `;` only inside them, encoded.
    expect(header).toBe(
      `attachment; filename="a_.pdf_; filename=_evil.htmlSet-Cookie: x=1"; filename*=UTF-8''a%22.pdf%22%3B%20filename%3D%22evil.htmlSet-Cookie%3A%20x%3D1`,
    );
  });

  it('encodes what RFC 8187 does not allow bare, and what some agents percent-decode', () => {
    expect(contentDisposition('attachment', "it's (1) *100%*.pdf")).toBe(
      `attachment; filename="it's (1) *100_*.pdf"; filename*=UTF-8''it%27s%20%281%29%20%2A100%25%2A.pdf`,
    );
  });

  it('keeps a composed name whole, its separators made plain, and names a file with no name `file`', () => {
    expect(contentDisposition('attachment', '2026/0001.pdf')).toBe(`attachment; filename="2026_0001.pdf"; filename*=UTF-8''2026_0001.pdf`);
    expect(contentDisposition('attachment', '../../etc/passwd')).toBe(`attachment; filename=".._.._etc_passwd"; filename*=UTF-8''.._.._etc_passwd`);
    expect(contentDisposition('attachment', '')).toBe(`attachment; filename="file"; filename*=UTF-8''file`);
    expect(contentDisposition('attachment', null)).toBe(`attachment; filename="file"; filename*=UTF-8''file`);
  });
});

/** What a row may hold: one of each kind, the last two as rows written before inspection held them. */
const ROWS: Record<string, { fileName: string; mimeType: string | null; bytes: string }> = {
  pdf: { fileName: 'factura.pdf', mimeType: 'application/pdf', bytes: '%PDF-1.7 factura' },
  photo: { fileName: 'recibo.jpg', mimeType: 'image/jpeg', bytes: 'JFIF recibo' },
  sheet: { fileName: 'saldos.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: 'PK saldos' },
  page: { fileName: 'factura.pdf', mimeType: 'text/html', bytes: '<script>alert(document.domain)</script>' },
  drawing: { fileName: 'logo.svg', mimeType: 'image/svg+xml', bytes: '<svg onload="alert(1)"/>' },
  untyped: { fileName: 'sin-tipo', mimeType: null, bytes: '?' },
};

/** What the API writes: a document, and a return whose text has accents. */
const GENERATED: Record<string, { fileName: string; contentType: string; body: Buffer | string }> = {
  invoice: { fileName: '2026/0001.pdf', contentType: 'application/pdf', body: Buffer.from('%PDF-1.7 2026/0001') },
  ret: { fileName: 'DGII_607_202611.txt', contentType: 'text/plain; charset=utf-8', body: 'RNC|Razón social\n' },
  xml: { fileName: 'E310000000001.xml', contentType: 'application/xml; charset=utf-8', body: '<ECF><Nota>Añadido</Nota></ECF>' },
  // An invoice laid out for printing: the client prints it from a sandboxed frame, never as a page.
  printable: {
    fileName: 'E310000000001.html',
    contentType: 'text/html; charset=utf-8',
    body: '<!doctype html><p>Factura</p><script>alert(document.domain)</script>',
  },
};

@Controller('files')
class FilesController {
  @Get('stored/:row/:presentation')
  stored(@Param('row') row: string, @Param('presentation') presentation: StoredFilePresentation, @Res({ passthrough: true }) reply: HttpResponse): StreamableFile {
    const { fileName, mimeType, bytes } = ROWS[row];
    const body = Buffer.from(bytes);
    return storedFileResponse(reply, { stream: Readable.from([body]), fileSize: body.length, fileName, mimeType }, presentation);
  }

  @Get('cached')
  cached(@Res({ passthrough: true }) reply: HttpResponse): StreamableFile {
    return storedFileResponse(reply, { stream: Readable.from([Buffer.from('x')]), fileSize: 1, fileName: 'logo.png', mimeType: 'image/png' }, 'preview', {
      cacheControl: 'private, max-age=60, immutable',
    });
  }

  @Get('generated/:name')
  generated(@Param('name') name: string, @Res({ passthrough: true }) reply: HttpResponse): StreamableFile {
    return generatedFileResponse(reply, GENERATED[name]);
  }
}

@Module({ controllers: [FilesController] })
class FilesModule {}

describe('file responses, as a browser receives them', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [FilesModule] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    // The application's own helmet sets a page's policy on every response; a file must replace it.
    await app.register(fastifyHelmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'"] } } });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  const get = (url: string) => app.inject({ method: 'GET', url });

  describe('a stored file', () => {
    it('previews a PDF and a photo inline, as what they are', async () => {
      const pdf = await get('/files/stored/pdf/preview');
      expect(pdf.statusCode).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.headers['content-disposition']).toBe(`inline; filename="factura.pdf"; filename*=UTF-8''factura.pdf`);
      expect(pdf.headers['content-length']).toBe(String(ROWS['pdf'].bytes.length));
      expect(pdf.body).toBe(ROWS['pdf'].bytes);

      const photo = await get('/files/stored/photo/preview');
      expect(photo.headers['content-type']).toBe('image/jpeg');
      expect(photo.headers['content-disposition']).toMatch(/^inline; /);
    });

    it('downloads the same PDF as an attachment', async () => {
      const pdf = await get('/files/stored/pdf/download');
      expect(pdf.headers['content-type']).toBe('application/pdf');
      expect(pdf.headers['content-disposition']).toMatch(/^attachment; filename="factura\.pdf"/);
    });

    it('never previews what is not inert: a spreadsheet, and rows that hold a page or a drawing, come as anonymous attachments', async () => {
      for (const row of ['sheet', 'page', 'drawing', 'untyped']) {
        for (const presentation of ['preview', 'download']) {
          const response = await get(`/files/stored/${row}/${presentation}`);
          expect(response.statusCode).toBe(200);
          expect(response.headers['content-type']).toBe('application/octet-stream');
          expect(response.headers['content-disposition']).toMatch(/^attachment; /);
        }
      }
    });

    it('caches only when the route says how long', async () => {
      expect((await get('/files/cached')).headers['cache-control']).toBe('private, max-age=60, immutable');
    });
  });

  describe('a generated file', () => {
    it('is saved, never shown in place, as the type its generator wrote', async () => {
      const invoice = await get('/files/generated/invoice');
      expect(invoice.statusCode).toBe(200);
      expect(invoice.headers['content-type']).toBe('application/pdf');
      expect(invoice.headers['content-disposition']).toBe(`attachment; filename="2026_0001.pdf"; filename*=UTF-8''2026_0001.pdf`);
      expect(invoice.body).toBe('%PDF-1.7 2026/0001');

      const xml = await get('/files/generated/xml');
      expect(xml.headers['content-type']).toBe('application/xml; charset=utf-8');
      expect(xml.headers['content-disposition']).toMatch(/^attachment; filename="E310000000001\.xml"/);
    });

    it('saves a page the API wrote, such as an invoice laid out for printing, instead of showing it on its origin', async () => {
      const printable = await get('/files/generated/printable');
      expect(printable.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(printable.headers['content-disposition']).toBe(`attachment; filename="E310000000001.html"; filename*=UTF-8''E310000000001.html`);
      // Still the whole document: the client reads it and prints it from its own frame.
      expect(printable.body).toBe(GENERATED['printable'].body);
    });

    it('sends text as UTF-8, and counts its length in bytes, not characters', async () => {
      const ret = await get('/files/generated/ret');
      const text = GENERATED['ret'].body as string;
      expect(ret.headers['content-type']).toBe('text/plain; charset=utf-8');
      expect(ret.headers['content-length']).toBe(String(Buffer.byteLength(text, 'utf8')));
      expect(Buffer.byteLength(text, 'utf8')).toBeGreaterThan(text.length);
      expect(ret.rawPayload.toString('utf8')).toBe(text);
    });
  });

  it('keeps the browser to the type given, and runs nothing even when a file is opened directly', async () => {
    for (const url of [
      '/files/stored/pdf/preview',
      '/files/stored/page/preview',
      '/files/stored/drawing/download',
      '/files/generated/invoice',
      '/files/generated/xml',
      '/files/generated/printable',
    ]) {
      const response = await get(url);
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      // The file's own policy, not the application's page policy that helmet set on the way in.
      expect(response.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
      expect(response.headers['cache-control']).toBe('private, no-store');
    }
  });
});

/** Every non-test source file of the API. */
function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [full] : [];
  });
}

/**
 * How a source would answer with a file of its own: building the body Nest streams, naming it in a
 * `Content-Disposition`, or setting a reply's type to a page.
 */
const FILE_MARKERS: readonly RegExp[] = [
  /\bnew\s+StreamableFile\b/,
  /['"`]content-disposition['"`]/i,
  /\.(?:header|type)\(\s*(?:['"`]content-type['"`]\s*,\s*)?['"`]text\/html/i,
];

describe('the one way the API answers with a file', () => {
  it('is this module: no other source names Content-Disposition, builds a StreamableFile or answers with a page', () => {
    // A route that wrote its own headers is how a row's `text/html` went back out as a page, how a
    // name with a quote in it ended the header early, and how the invoice laid out for printing was
    // served as a page of the API's origin. Every file goes through the helpers above.
    const src = path.resolve(__dirname, '..', '..', '..');
    const helper = path.join(src, 'app', 'common', 'http', 'file-response.ts');
    const markers = FILE_MARKERS;
    const offenders = sourceFiles(src)
      .filter((file) => file !== helper)
      .filter((file) => {
        const text = fs.readFileSync(file, 'utf8');
        return markers.some((marker) => marker.test(text));
      })
      .map((file) => path.relative(src, file));
    expect(offenders).toEqual([]);
  });

  it('would notice a route that did', () => {
    // The scan's premise: the markers match the ways a route wrote a file before this module.
    for (const line of [
      `return new StreamableFile(file.stream, { type: attachment.mimeType });`,
      `.header('Content-Disposition', \`attachment; filename="\${name}"\`)`,
      `reply.header("content-disposition", "inline")`,
      `res.header('Content-Type', 'text/html; charset=utf-8').send(html);`,
      `reply.type('text/html').send(page)`,
      `reply.header(\`content-type\`, \`text/html\`)`,
    ]) {
      expect(FILE_MARKERS.some((marker) => marker.test(line))).toBe(true);
    }
    // A stream of events is not a page, and a type mentioned in prose is not a reply.
    for (const line of [`.header('Content-Type', 'text/event-stream; charset=utf-8')`, `// what the sender declared: \`text/html\``]) {
      expect(FILE_MARKERS.some((marker) => marker.test(line))).toBe(false);
    }
  });
});
