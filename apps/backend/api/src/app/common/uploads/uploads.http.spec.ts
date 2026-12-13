import {
  ArgumentsHost,
  Body,
  CanActivate,
  Catch,
  Controller,
  ExceptionFilter,
  ExecutionContext,
  HttpCode,
  HttpException,
  Injectable,
  Post,
  UploadedFile,
  UploadedFiles,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { FastifyReply } from 'fastify';
import { IncomingHttpHeaders, request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { isLocalizedError } from '../../i18n/localized.exception';
import { ReceivesFile, ReceivesFiles } from './receives-upload.decorator';
import { FORM_LIMITS, requestCeiling } from './multipart-reader';
import { registerMultipart } from './multipart-plugin';
import { InspectedFile, MALWARE_SCAN_UNAVAILABLE, UploadInspector } from './upload-inspector';
import { UploadInterceptor } from './upload.interceptor';
import { UPLOAD_POLICIES } from './upload-policy';
import { UploadsModule } from './uploads.module';
import { sampleExe, samplePdf } from './testing/sample-files';
import { MALWARE_SCANNER } from './scanning/malware-scanner';
import { ClamdScanner } from './scanning/clamd-scanner';
import { FakeClamd, FakeClamdBehaviour } from './testing/fake-clamd';
import { pdfCarryingEicar } from './testing/malware-samples';

/** What the routes below answer with: what the handler was handed. */
const described = (file: InspectedFile) => ({ fileName: file.fileName, kind: file.kind, mimeType: file.mimeType, size: file.size, frozen: Object.isFrozen(file) });

@Controller('qa')
class UploadsTestController {
  @Post('document')
  @HttpCode(200)
  @ReceivesFile('file', 'document')
  document(@UploadedFile() file: InspectedFile<'document'>, @Body() body: Record<string, unknown>) {
    return { file: described(file), body };
  }

  @Post('logo')
  @HttpCode(200)
  @ReceivesFile('file', 'logo')
  logo(@UploadedFile() file: InspectedFile<'logo'>) {
    return { file: described(file) };
  }

  @Post('support')
  @HttpCode(200)
  @ReceivesFiles('files', 'journalAttachment', 3)
  support(@UploadedFiles() files: InspectedFile<'journalAttachment'>[]) {
    return { files: files.map(described) };
  }

  @Post('plain')
  @HttpCode(200)
  plain(@Body() body: Record<string, unknown>) {
    return { body };
  }
}

/** A guard that turns away a request carrying `x-deny`: the stand-in for authentication. */
@Injectable()
class DenyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    return !context.switchToHttp().getRequest<{ headers: Record<string, unknown> }>().headers['x-deny'];
  }
}

/**
 * Answers with the message key and its parameters, which is what the i18n filter renders from, and
 * the code when the error names one of its own (a 5xx's wording is found by it).
 */
@Catch(HttpException)
class KeyFilter implements ExceptionFilter {
  catch(error: HttpException, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<FastifyReply>()
      .status(error.getStatus())
      .send(
        isLocalizedError(error)
          ? { key: error.messageKey, params: error.params, ...(error.code !== error.messageKey ? { code: error.code } : {}) }
          : { key: error.message, params: {} },
      );
  }
}

interface Part {
  name: string;
  filename?: string;
  type?: string;
  data: Buffer | string;
}

/** A multipart body as a browser writes one. */
function form(parts: Part[]): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----virtexQA${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${part.name}"`;
    if (part.filename !== undefined) head += `; filename="${part.filename}"`;
    head += '\r\n';
    if (part.type) head += `Content-Type: ${part.type}\r\n`;
    chunks.push(Buffer.from(`${head}\r\n`, 'utf8'), typeof part.data === 'string' ? Buffer.from(part.data, 'utf8') : part.data, Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const pdfPart = (name = 'file', filename = 'factura.pdf'): Part => ({ name, filename, type: 'application/pdf', data: samplePdf() });

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  json(): { key?: string; params?: Record<string, unknown>; [field: string]: unknown };
}

/**
 * One request over a real socket, as a browser sends it: the body in chunks, and no more of it once
 * the server has answered. A simulated request would not do: whether the server stops reading, and
 * whether it closes the connection, is decided by what has really arrived.
 */
function send(port: number, path: string, body: { payload: Buffer | string; headers: Record<string, string> }, headers: Record<string, string> = {}): Promise<Answer> {
  const payload = typeof body.payload === 'string' ? Buffer.from(body.payload, 'utf8') : body.payload;
  return new Promise<Answer>((resolve, reject) => {
    let answered = false;
    const outgoing = httpRequest(
      { host: '127.0.0.1', port, method: 'POST', path, headers: { ...body.headers, 'content-length': String(payload.length), ...headers } },
      (response) => {
        answered = true;
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({ status: response.statusCode ?? 0, headers: response.headers, json: () => JSON.parse(text) });
        });
      },
    );
    // A server that refuses early may close before the whole body is written: that is the point.
    outgoing.on('error', (error) => {
      if (!answered) reject(error);
    });
    let offset = 0;
    const writeMore = () => {
      while (!answered && offset < payload.length) {
        const chunk = payload.subarray(offset, offset + 64 * 1024);
        offset += chunk.length;
        if (!outgoing.write(chunk)) return void outgoing.once('drain', writeMore);
      }
      outgoing.end();
    };
    writeMore();
  });
}

/**
 * The upload path through a real Fastify server: the multipart plugin as `main.ts` registers it,
 * `UploadInterceptor` as `TenancyModule` registers it, a guard in front, and the inspector asking a
 * clamd over TCP (`FakeClamd`, which speaks its protocol). Each refusal is asserted with the key a
 * person reads, and with the inspector never having seen the file.
 */
describe('Uploads over HTTP', () => {
  let app: NestFastifyApplication;
  let port: number;
  let inspect: jest.SpyInstance;
  let clamd: FakeClamd;

  beforeAll(async () => {
    clamd = await FakeClamd.start();
    const moduleRef = await Test.createTestingModule({
      imports: [UploadsModule],
      controllers: [UploadsTestController],
      providers: [
        { provide: APP_GUARD, useClass: DenyGuard },
        { provide: APP_INTERCEPTOR, useClass: UploadInterceptor },
        { provide: APP_FILTER, useClass: KeyFilter },
      ],
    })
      .overrideProvider(MALWARE_SCANNER)
      .useValue(new ClamdScanner({ address: clamd.address, scanTimeoutMs: 1_000 }))
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await registerMultipart(app);
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
    inspect = jest.spyOn(moduleRef.get(UploadInspector), 'inspect');
  });

  afterAll(async () => {
    await app?.close();
    await clamd?.stop();
  });

  beforeEach(() => {
    inspect.mockClear();
    clamd.behaviour = 'scanning';
  });

  const post = (url: string, body: { payload: Buffer | string; headers: Record<string, string> }, headers: Record<string, string> = {}) =>
    send(port, url, body, headers);

  it('hands the route the file as inspected — named and typed by its bytes — and the form as text', async () => {
    const response = await post(
      '/qa/document',
      form([
        { name: 'description', data: '[Borrador] contrato' },
        { name: 'tags', data: 'a' },
        { name: 'tags', data: 'b' },
        // Declared as a photo by whoever sent it.
        { name: 'file', filename: 'C:\\fakepath\\Contrato.JPG', type: 'image/jpeg', data: samplePdf() },
      ]),
    );
    expect(response.status).toBe(200);
    expect(response.json()).toEqual({
      file: { fileName: 'Contrato.pdf', kind: 'pdf', mimeType: 'application/pdf', size: samplePdf().length, frozen: true },
      body: { description: '[Borrador] contrato', tags: ['a', 'b'] },
    });
    expect(inspect).toHaveBeenCalledTimes(1);
    // clamd judged the bytes as they arrived, whatever the file was declared as.
    expect(clamd.streams.at(-1)?.bytes.equals(samplePdf())).toBe(true);
  });

  it('hands a route that takes several files every one of them, inspected', async () => {
    const response = await post('/qa/support', form([pdfPart('files', 'a.pdf'), pdfPart('files', 'b.pdf')]));
    expect(response.status).toBe(200);
    expect((response.json().files as { fileName: string }[]).map((file) => file.fileName)).toEqual(['a.pdf', 'b.pdf']);
  });

  it('reads nothing for a caller a guard turned away, and closes the connection rather than drain the body', async () => {
    const response = await post('/qa/document', form([pdfPart()]), { 'x-deny': '1' });
    expect(response.status).toBe(403);
    expect(response.headers['connection']).toBe('close');
    expect(inspect).not.toHaveBeenCalled();
  });

  it('refuses a multipart body on a route that takes none, without reading it', async () => {
    const response = await post('/qa/plain', form([pdfPart()]));
    expect(response.status).toBe(415);
    expect(response.json()).toEqual({ key: 'storage.upload_not_accepted', params: {} });
    expect(response.headers['connection']).toBe('close');
    // The same route still takes the JSON it was written for.
    const json = await post('/qa/plain', { payload: JSON.stringify({ a: 1 }), headers: { 'content-type': 'application/json' } });
    expect(json.json()).toEqual({ body: { a: 1 } });
  });

  it('refuses anything but a form on a route that takes a file', async () => {
    const response = await post('/qa/document', { payload: JSON.stringify({ file: 'JVBERi0=' }), headers: { 'content-type': 'application/json' } });
    expect(response.status).toBe(415);
    expect(response.json().key).toBe('storage.upload_expected_multipart');
  });

  it('refuses a request whose declared length no file of the route could reach, before reading it', async () => {
    const ceiling = requestCeiling({ field: 'file', purpose: 'logo', maxFiles: 1 });
    const body = form([{ name: 'file', filename: 'logo.png', type: 'image/png', data: Buffer.alloc(ceiling + 1, 1) }]);
    const response = await post('/qa/logo', body);
    expect(response.status).toBe(413);
    expect(response.json()).toEqual({ key: 'storage.upload_too_large', params: { maxMegabytes: 2 } });
    expect(response.headers['connection']).toBe('close');
    expect(inspect).not.toHaveBeenCalled();
  });

  it('refuses a file the moment it passes its purpose\'s limit', async () => {
    // Within the request ceiling (the form's allowance), past the file's own limit.
    const body = form([{ name: 'file', filename: 'logo.png', type: 'image/png', data: Buffer.alloc(UPLOAD_POLICIES.logo.maxBytes + 1024, 1) }]);
    expect(body.payload.length).toBeLessThan(requestCeiling({ field: 'file', purpose: 'logo', maxFiles: 1 }));
    const response = await post('/qa/logo', body);
    expect(response.status).toBe(413);
    expect(response.json().key).toBe('storage.upload_too_large');
    expect(inspect).not.toHaveBeenCalled();
  });

  it('refuses more files than the route takes', async () => {
    const one = await post('/qa/document', form([pdfPart(), pdfPart()]));
    expect(one.status).toBe(400);
    expect(one.json().key).toBe('storage.upload_single_file');
    const many = await post('/qa/support', form([1, 2, 3, 4].map((index) => pdfPart('files', `${index}.pdf`))));
    expect(many.status).toBe(413);
    expect(many.json()).toEqual({ key: 'storage.upload_too_many_files', params: { max: 3 } });
    expect(inspect).not.toHaveBeenCalled();
  });

  it('refuses a file in a field the route did not declare', async () => {
    const response = await post('/qa/document', form([pdfPart('attachment')]));
    expect(response.status).toBe(400);
    expect(response.json()).toEqual({ key: 'storage.upload_unexpected_field', params: { field: 'attachment' } });
  });

  it('tells no file from an empty one', async () => {
    // A file input left empty: a part with no name and no bytes.
    const none = await post('/qa/document', form([{ name: 'file', filename: '', type: 'application/octet-stream', data: '' }]));
    expect(none.status).toBe(400);
    expect(none.json().key).toBe('storage.upload_missing_file');
    const empty = await post('/qa/document', form([{ name: 'file', filename: 'vacío.pdf', type: 'application/pdf', data: '' }]));
    expect(empty.status).toBe(400);
    expect(empty.json()).toEqual({ key: 'storage.upload_empty_file', params: { name: 'vacío.pdf' } });
  });

  it('refuses a form that is not a handful of short fields', async () => {
    const longField = await post('/qa/document', form([{ name: 'mapping', data: 'x'.repeat(FORM_LIMITS.fieldSize + 1) }, pdfPart()]));
    expect(longField.status).toBe(413);
    expect(longField.json().key).toBe('storage.upload_form_too_large');
    const fields = Array.from({ length: FORM_LIMITS.fields + 1 }, (_, index) => ({ name: `f${index}`, data: 'x' }));
    const manyFields = await post('/qa/document', form([...fields, pdfPart()]));
    expect(manyFields.status).toBe(413);
    expect(manyFields.json().key).toBe('storage.upload_form_too_large');
  });

  it('answers a body it cannot read as malformed, in a sentence and not the parser\'s words', async () => {
    const response = await post('/qa/document', { payload: '--x\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n\r\n%PDF', headers: { 'content-type': 'multipart/form-data; boundary=x' } });
    expect(response.status).toBe(400);
    expect(['storage.upload_malformed', 'storage.upload_missing_file']).toContain(response.json().key);
  });

  it('refuses a file that is not what the route takes, whatever it was declared as', async () => {
    const response = await post('/qa/document', form([{ name: 'file', filename: 'factura.pdf', type: 'application/pdf', data: sampleExe() }]));
    expect(response.status).toBe(415);
    expect(response.json().key).toBe('storage.content_not_allowed');
  });

  it('refuses a file clamd recognises as malware, naming the file and not what clamd found', async () => {
    const response = await post('/qa/document', form([{ name: 'file', filename: 'factura.pdf', type: 'application/pdf', data: pdfCarryingEicar() }]));
    expect(response.status).toBe(422);
    expect(response.json()).toEqual({ key: 'storage.content_infected', params: { name: 'factura.pdf' } });
  });

  it('refuses the whole request when one of its files carries malware', async () => {
    const response = await post(
      '/qa/support',
      form([pdfPart('files', 'a.pdf'), { name: 'files', filename: 'b.pdf', type: 'application/pdf', data: pdfCarryingEicar() }]),
    );
    expect(response.status).toBe(422);
    expect(response.json()).toEqual({ key: 'storage.content_infected', params: { name: 'b.pdf' } });
  });

  it('refuses a file clamd could not judge whole as too large or complex to check, never as malware', async () => {
    clamd.behaviour = 'file-limit';
    clamd.maxStreamBytes = 16;
    const response = await post('/qa/document', form([pdfPart('file', 'catalogo.pdf')]));
    expect(response.status).toBe(422);
    expect(response.json()).toEqual({ key: 'storage.content_unscannable', params: { name: 'catalogo.pdf' } });
  });

  it.each<[string, FakeClamdBehaviour]>([
    ['does not answer in time', 'silent'],
    ['drops the connection', 'hang-up'],
    ['answers something else', 'gibberish'],
    ['refuses the file’s size', 'size-limit'],
  ])('answers 503 with the code its wording is found by when clamd %s: nothing is kept', async (_, behaviour) => {
    clamd.behaviour = behaviour;
    clamd.maxStreamBytes = 16;
    const response = await post('/qa/document', form([pdfPart()]));
    expect(response.status).toBe(503);
    expect(response.json()).toEqual({ key: 'errors.malware_scan_unavailable', params: {}, code: MALWARE_SCAN_UNAVAILABLE });
  });
});

describe('ReceivesFile', () => {
  it('stops the application from starting on a declaration that could never be right', () => {
    expect(() => ReceivesFile('file name', 'document')).toThrow('is not a plain identifier');
    expect(() => ReceivesFile('file', 'executable' as never)).toThrow('Unknown upload purpose');
    expect(() => ReceivesFiles('files', 'document', 0)).toThrow('between 1 and 10 files');
    expect(() => ReceivesFiles('files', 'document', 11)).toThrow('between 1 and 10 files');
    expect(() => ReceivesFiles('files', 'document', 10)).not.toThrow();
  });
});
