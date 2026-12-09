import fastifyMultipart, { type FastifyMultipartBaseOptions } from '@fastify/multipart';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { FORM_LIMITS } from './multipart-reader';
import { LARGEST_UPLOAD_BYTES, MAX_FILES_PER_REQUEST } from './upload-policy';

/**
 * How long a client has to send a whole request, body included: five minutes.
 *
 * Node's own default, which Fastify turns off (`requestTimeout: 0`). Without it a client that sends
 * one byte a minute keeps its socket, and the part of the upload it has sent, for ever. Five minutes
 * carries the largest upload (25 MB) at about 0.7 Mbit/s. It bounds receiving the request only; a
 * request that takes long to answer is not affected.
 */
export const REQUEST_RECEIVE_TIMEOUT_MS = 5 * 60_000;

/**
 * The multipart plugin's own limits: a backstop, not the rule.
 *
 * What a route accepts is decided by `readMultipartUpload`, per route and per purpose. These only
 * make sure that nothing reading a multipart body some other way could read more than the largest
 * thing any route accepts. `attachFieldsToBody` is deliberately absent: it read every multipart
 * request, on every route, before any guard (see `multipart-reader.ts`).
 */
export function multipartPluginOptions(): FastifyMultipartBaseOptions {
  return {
    limits: {
      fileSize: LARGEST_UPLOAD_BYTES,
      files: MAX_FILES_PER_REQUEST,
      fields: FORM_LIMITS.fields,
      fieldSize: FORM_LIMITS.fieldSize,
      fieldNameSize: FORM_LIMITS.fieldNameSize,
      parts: MAX_FILES_PER_REQUEST + FORM_LIMITS.fields,
      headerPairs: FORM_LIMITS.headerPairs,
    },
  };
}

/**
 * Multipart as this application reads it. Called by `main.ts` and by the live verifiers' boot, so
 * both serve uploads the same way.
 */
export async function registerMultipart(app: NestFastifyApplication): Promise<void> {
  await app.register(fastifyMultipart, multipartPluginOptions());
  app.getHttpAdapter().getInstance().addHook('onSend', closeIfBodyUnread);
}

/**
 * A response sent before its request finished arriving closes the connection.
 *
 * An upload refused part-way, a form posted to a route that takes none, a guard's 401 to a large
 * body: in each the rest of the body is still on its way. Kept alive, Node would read and discard it
 * all before the connection could carry another request — the whole upload, however large it was
 * declared to be. Closing it is the only answer that costs nothing.
 */
export async function closeIfBodyUnread(request: FastifyRequest, reply: FastifyReply, payload: unknown): Promise<unknown> {
  if (!request.raw.complete) reply.header('connection', 'close');
  return payload;
}
