import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Type } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { OpenAPIObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import Ajv2020 from 'ajv/dist/2020';
import { INTEGRATION_EVENT_TYPES, WEBHOOK_TEST_EVENT } from '../../contracts/integration-events/integration-events.contract';
import { PUBLIC_API_SCOPES } from '../../shared/permissions/public-api-scopes';
import { PUBLIC_API_ROUTE } from '../../security/decorators/public-api.decorator';
import { buildPublicApiDocument, handlersOf } from './public-api-document';

const APP_DIR = join(__dirname, '..', '..');
const CONTRACT = join(APP_DIR, '../../../../../docs/api/public-api-v1.openapi.json');

interface Operation {
  operationId: string;
  summary?: string;
  'x-required-scopes'?: string[];
  parameters?: Array<{ name: string; in: string; required?: boolean }>;
  responses: Record<string, { content?: Record<string, { schema: unknown }> }>;
}

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return sourcesUnder(full);
    return entry.endsWith('.ts') && !entry.endsWith('.spec.ts') ? [full] : [];
  });
}

/** The controller classes a file declares. */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const classesOf = (file: string) => (Object.values(require(file)) as Array<Type<unknown>>).filter((value) => typeof value === 'function' && Reflect.hasMetadata('path', value));

/**
 * The contract integrators build on (audit 2026-12-18, R-16; ADR-0017). It is read off the code, and
 * the copy in the repository is what a reviewer sees change: a difference that nobody meant fails
 * here, and one that would break an integration fails in `verify:public-api-compat`.
 */
describe('the contract of the public API', () => {
  const files = sourcesUnder(APP_DIR).filter((file) => file.endsWith('.controller.ts'));
  const publicFiles = files.filter((file) => file.endsWith('.public.controller.ts'));
  const describing = sourcesUnder(APP_DIR).filter((file) => /@DescribesIntegrationEvent\(/.test(readFileSync(file, 'utf8')));
  let app: NestFastifyApplication;
  let document: OpenAPIObject;
  let operations: Array<[string, string, Operation]>;

  beforeAll(async () => {
    // The running application loads these with the services that send them.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    describing.forEach((file) => require(file));
    const module = await Test.createTestingModule({ controllers: publicFiles.flatMap(classesOf) })
      .useMocker(() => ({}))
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix('api/v1');
    document = buildPublicApiDocument(app);
    operations = Object.entries(document.paths).flatMap(([path, item]) => Object.entries(item).map(([verb, operation]): [string, string, Operation] => [path, verb, operation as Operation]));
  });

  afterAll(() => app?.close());

  it('is the one committed; `npm run docs:public-api` writes it', () => {
    const text = `${JSON.stringify(document, null, 2)}\n`;
    if (process.env['WRITE_PUBLIC_API_CONTRACT'] === '1') writeFileSync(CONTRACT, text);
    expect(existsSync(CONTRACT)).toBe(true);
    expect(JSON.parse(readFileSync(CONTRACT, 'utf8'))).toEqual(JSON.parse(text));
  });

  it('has every route under /public, and no other', () => {
    expect(operations.length).toBeGreaterThan(0);
    for (const [path] of operations) expect(path).toMatch(/^\/api\/v1\/public\//);
    const served = publicFiles.flatMap(classesOf).flatMap((controller) => handlersOf(controller).map(([name]) => name));
    expect(operations.map(([, , { operationId }]) => operationId).sort()).toEqual(served.sort());
    expect(new Set(served).size).toBe(served.length);
  });

  it('is where every controller marked for API keys, and every path under /public, is declared', () => {
    // Read, not loaded: a file that marks a route outside the naming convention is what this looks for.
    const misplaced = files
      .filter((file) => !publicFiles.includes(file) && !file.endsWith('public-api/openapi.controller.ts'))
      .filter((file) => /@PublicApi(Route)?\(|@Controller\(\s*['"`]public[/'"`]/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(APP_DIR, file));
    expect(misplaced).toEqual([]);
    for (const controller of publicFiles.flatMap(classesOf)) {
      expect(Reflect.getMetadata(PUBLIC_API_ROUTE, controller)).toBe(true);
      expect(Reflect.getMetadata('path', controller)).toMatch(/^public\//);
    }
  });

  it('asks for exactly the permissions a key may be given', () => {
    const asked = new Set(operations.flatMap(([, , operation]) => operation['x-required-scopes'] ?? []));
    expect([...asked].sort()).toEqual([...PUBLIC_API_SCOPES].sort());
  });

  it('says what each operation does, how it fails and, where it creates something, how to repeat it', () => {
    for (const [path, verb, operation] of operations) {
      const where = `${verb} ${path}`;
      expect({ where, summary: !!operation.summary }).toEqual({ where, summary: true });
      for (const status of ['400', '401', '403', '429', '503']) {
        expect({ where, status, problem: Object.keys(operation.responses[status]?.content ?? {}) }).toEqual({ where, status, problem: ['application/problem+json'] });
      }
      if (path.includes('{')) expect({ where, notFound: '404' in operation.responses }).toEqual({ where, notFound: true });
      if (verb === 'post') {
        expect({ where, key: operation.parameters?.find(({ name }) => name === 'Idempotency-Key')?.required }).toEqual({ where, key: true });
      }
    }
  });

  it('describes every event an endpoint may ask for, the test included, and no other', () => {
    const webhooks = document.webhooks as Record<string, { post: Operation & { requestBody: { content: Record<string, { schema: { $ref: string } }> } } }>;
    expect(Object.keys(webhooks).sort()).toEqual([...INTEGRATION_EVENT_TYPES, WEBHOOK_TEST_EVENT].sort());
    for (const [type, { post }] of Object.entries(webhooks)) {
      const message = document.components?.schemas?.[post.requestBody.content['application/json'].schema.$ref.split('/').pop() as string] as { properties: Record<string, { enum?: string[] }> };
      expect(message.properties['type'].enum).toEqual([type]);
      expect({ type, summary: !!post.summary }).toEqual({ type, summary: true });
    }
  });

  it('is written in schemas a validator of the 3.1 dialect takes, with every property described by a type', () => {
    expect(document.openapi).toBe('3.1.0');
    expect(JSON.stringify(document)).not.toContain('"nullable"');
    const ajv = new Ajv2020({ strict: false, validateFormats: false });
    ajv.addSchema({ $id: 'contract', components: document.components });
    for (const [name, schema] of Object.entries(document.components?.schemas ?? {})) {
      expect(() => ajv.compile({ $ref: `contract#/components/schemas/${name}` })).not.toThrow();
      for (const [property, of] of Object.entries((schema as { properties?: Record<string, Record<string, unknown>> }).properties ?? {})) {
        const typed = ['type', '$ref', 'anyOf', 'allOf', 'enum'].some((key) => key in of) && of['type'] !== 'object';
        expect({ property: `${name}.${property}`, typed }).toEqual({ property: `${name}.${property}`, typed: true });
      }
    }
  });
});
