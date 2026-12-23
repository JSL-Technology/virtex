import { STATUS_CODES } from 'node:http';
import { INestApplication, Type } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { DocumentBuilder, getSchemaPath, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { API_KEY_SCHEME } from '../../common/public-api/public-api.decorators';
import { describedIntegrationEvents, INTEGRATION_EVENTS_VERSION } from '../../contracts/integration-events/integration-events.contract';
import { PUBLIC_API_ROUTE } from '../../security/decorators/public-api.decorator';
import { PERMISSIONS_KEY } from '../../security/decorators/permissions.decorator';

/** The version of the contract. The major is the one in the path; a compatible change raises the minor. */
export const PUBLIC_API_VERSION = '1.0.0';

type Json = Record<string, unknown>;

/**
 * The contract of the public API, OpenAPI 3.1, read off the controllers that serve it (ADR-0017).
 *
 * Only those marked `@PublicApi` are in it, with the schemas they use and nothing else: the rest of
 * the API is the screens' and changes with them. The same function writes the committed copy and
 * answers `GET /public/openapi.json`, so what is published is what is running.
 */
export function buildPublicApiDocument(app: INestApplication): OpenAPIObject {
  const controllers = publicControllers(app);
  const config = new DocumentBuilder()
    .setOpenAPIVersion('3.1.0')
    .setTitle('Virtex public API')
    .setVersion(PUBLIC_API_VERSION)
    .setDescription(DESCRIPTION)
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'vtxk_…', description: 'An API key issued in Settings › Integrations.' }, API_KEY_SCHEME)
    .build();
  const document = SwaggerModule.createDocument(app, config, {
    include: [...new Set(controllers.map(({ module }) => module))],
    // The method's own name, unique across the public controllers: generated clients name their functions by it.
    operationIdFactory: (_controller, method) => method,
    extraModels: [...new Set([...describedIntegrationEvents().values()].map(({ data }) => data))],
  });

  const scopes = new Map<string, string[]>();
  for (const { controller } of controllers) {
    for (const [name, handler] of handlersOf(controller)) scopes.set(name, Reflect.getMetadata(PERMISSIONS_KEY, handler) ?? []);
  }
  const paths = Object.fromEntries(
    Object.entries(document.paths)
      .filter(([, item]) => Object.values(item).every((operation) => scopes.has((operation as { operationId?: string }).operationId ?? '')))
      .sort(([a], [b]) => a.localeCompare(b)),
  );
  for (const operation of Object.values(paths).flatMap((item) => Object.values(item) as Json[])) {
    operation['x-required-scopes'] = scopes.get(String(operation['operationId']));
    for (const [status, response] of Object.entries(operation['responses'] as Record<string, Json>)) {
      response['description'] ||= STATUS_CODES[status];
    }
  }

  const { webhooks, messages } = publicWebhooks();
  const used = schemasUsed([paths, webhooks], { ...document.components?.schemas, ...messages });
  // What is sent is taken as described and nothing more: a field we do not know is refused, not ignored.
  const sent = schemasUsed(Object.values(paths).flatMap((item) => (Object.values(item) as Json[]).map((operation) => operation['requestBody'])), used);
  for (const schema of Object.values(sent) as Json[]) schema['additionalProperties'] = false;
  return toOpenApi31({
    ...document,
    paths,
    webhooks,
    servers: [],
    components: { securitySchemes: document.components?.securitySchemes, schemas: used },
  }) as unknown as OpenAPIObject;
}

/**
 * What a company's endpoints are sent, as the contract's `webhooks`: one operation per event, that
 * the integrator implements. Written from the classes marked `@DescribesIntegrationEvent`.
 */
function publicWebhooks(): { webhooks: Json; messages: Json } {
  const webhooks: Json = {};
  const messages: Json = {};
  for (const [type, { data, summary }] of [...describedIntegrationEvents()].sort(([a], [b]) => a.localeCompare(b))) {
    const name = type.replace(/(?:^|[._])([a-z])/g, (_match, letter: string) => letter.toUpperCase());
    messages[`${name}Event`] = {
      type: 'object',
      required: ['id', 'type', 'apiVersion', 'timestamp', 'organizationId', 'data'],
      properties: {
        id: { type: 'string', format: 'uuid', description: 'The event’s, and the `webhook-id` header. The same each time it is sent: keep it, and do not carry out the same one twice.' },
        type: { type: 'string', enum: [type] },
        apiVersion: { type: 'string', enum: [INTEGRATION_EVENTS_VERSION] },
        timestamp: { type: 'string', format: 'date-time', description: 'When it happened. Events may arrive out of order: this says which is newer.' },
        organizationId: { type: 'string', format: 'uuid', description: 'The company it happened in.' },
        data: { $ref: getSchemaPath(data) },
      },
    };
    webhooks[type] = {
      post: {
        operationId: `on${name}`,
        summary,
        parameters: SIGNATURE_HEADERS.map(([header, description, schema]) => ({ name: header, in: 'header', required: true, description, schema })),
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: `#/components/schemas/${name}Event` } } } },
        responses: {
          '2XX': { description: 'Taken. Answer as soon as it is stored, within 10 seconds, and do the work afterwards.' },
          '410': { description: 'Send nothing more here: the endpoint is stopped until someone resumes it in Virtex.' },
          default: { description: 'Not taken: it is sent again, for some 72 hours. A redirection is not followed, and counts as this. `Retry-After` is honoured up to an hour.' },
        },
      },
    };
  }
  return { webhooks, messages };
}

const SIGNATURE_HEADERS = [
  ['webhook-id', 'The event’s identifier.', { type: 'string', format: 'uuid' }],
  ['webhook-timestamp', 'When it was sent, in seconds since 1970. Refuse one more than five minutes away from your clock.', { type: 'string' }],
  ['webhook-signature', '`v1,` and the signature. While a secret is being replaced, two of them separated by a space: either will do.', { type: 'string' }],
] as const;

/** Every controller of the public API, with the module that declares it. */
export function publicControllers(app: INestApplication): Array<{ controller: Type<unknown>; module: Type<unknown> }> {
  return [...app.get(ModulesContainer, { strict: false }).values()].flatMap((module) =>
    [...module.controllers.values()]
      .filter(({ metatype }) => metatype && Reflect.getMetadata(PUBLIC_API_ROUTE, metatype) === true)
      .map(({ metatype }) => ({ controller: metatype as Type<unknown>, module: module.metatype as Type<unknown> })),
  );
}

export function handlersOf(controller: Type<unknown>): Array<[string, (...args: unknown[]) => unknown]> {
  const prototype = controller.prototype as Record<string, (...args: unknown[]) => unknown>;
  return Object.getOwnPropertyNames(prototype)
    .filter((name) => name !== 'constructor' && Reflect.hasMetadata('path', prototype[name]))
    .map((name) => [name, prototype[name]]);
}

/** The schemas the operations reach, by reference, however deep; in alphabetical order. */
function schemasUsed(paths: unknown, schemas: Record<string, unknown>): Record<string, never> {
  const found = new Set<string>();
  const pending = refsIn(paths);
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    if (found.has(name)) continue;
    found.add(name);
    pending.push(...refsIn(schemas[name]));
  }
  return Object.fromEntries([...found].sort().map((name) => [name, schemas[name] as never]));
}

function refsIn(node: unknown): string[] {
  return [...JSON.stringify(node ?? null).matchAll(/"\$ref":"#\/components\/schemas\/([^"]+)"/g)].map(([, name]) => name);
}

/**
 * From the OpenAPI 3.0 the framework writes to 3.1, which is JSON Schema: what may be null is one
 * more type, not a `nullable` flag that validators of the 3.1 dialect ignore.
 */
function toOpenApi31(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(toOpenApi31);
  if (node === null || typeof node !== 'object') return node;
  const { nullable, ...rest } = node as Json;
  const out = Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, toOpenApi31(value)])) as Json;
  if (nullable !== true) return out;

  // Another schema, or nothing. The `type` the framework writes beside the reference would refuse the null.
  const { allOf, $ref, type, ...annotations } = out;
  if (allOf || $ref) return { ...annotations, anyOf: [...((allOf as unknown[]) ?? [{ $ref }]), { type: 'null' }] };
  return { ...annotations, type: [type, 'null'], ...(Array.isArray(out['enum']) ? { enum: [...out['enum'], null] } : {}) };
}

const DESCRIPTION = `Create and read customers, products and invoices of a Virtex company from another program.

**Authentication.** Send an API key as \`Authorization: Bearer vtxk_…\`. A key belongs to one company, carries the permissions it was given and never more than the person who issued it has. Each operation states the one it needs in \`x-required-scopes\`.

**Repeating safely.** Every \`POST\` takes an \`Idempotency-Key\`: repeat it with the same value and body, and it is carried out once.

**Lists** are read with \`limit\` and \`cursor\`: ask again with the \`nextCursor\` you got until it is null.

**Errors** are \`application/problem+json\` (RFC 9457). Decide on \`code\`; \`detail\` is for people.

**Limits.** \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\` and \`X-RateLimit-Reset\` come with every answer; a 429 says in \`Retry-After\` how many seconds to wait.

**Webhooks.** An endpoint added in Settings › Integrations is sent a \`POST\` for each event it asked for, listed in \`webhooks\`. Verify it before reading it: \`webhook-signature\` is the base64 HMAC-SHA256 of \`{webhook-id}.{webhook-timestamp}.{body, byte for byte}\` with the endpoint’s secret (what follows \`whsec_\`, decoded from base64). It is [Standard Webhooks](https://www.standardwebhooks.com), whose libraries do it as they are. An event is sent at least once and in no fixed order.

**Compatibility.** Within this version fields, operations, events and values of an enumeration may be added, and never removed or changed: ignore what you do not know.`;
