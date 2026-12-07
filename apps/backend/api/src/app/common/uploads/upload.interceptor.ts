import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import { Observable } from 'rxjs';
import { UnsupportedMediaTypeError } from '../../i18n/localized.exception';
import { readMultipartUpload } from './multipart-reader';
import { UPLOAD_SPEC, UploadSpec } from './receives-upload.decorator';
import { InspectedFile, UploadInspector } from './upload-inspector';

/** Where Nest's `@UploadedFile()`, `@UploadedFiles()` and `@Body()` look. */
interface UploadTarget {
  body: unknown;
  file?: InspectedFile;
  files?: InspectedFile[];
}

/**
 * Reads the multipart body of a route that declared one (`@ReceivesFile`, `@ReceivesFiles`),
 * inspects every file against the route's purpose, and refuses a multipart body anywhere else.
 *
 * A handler therefore receives `InspectedFile`s: bytes that are what their purpose accepts, named
 * and typed by what they are, images already rewritten. It never sees the sender's declared type.
 *
 * ## Where it sits, and why that is the point
 *
 * Global, so it runs after EVERY guard: an upload is read only for a caller that is signed in,
 * allowed this route, inside its rate limits and in an active company. And registered in
 * `TenancyModule` immediately before `TenantConnectionInterceptor`, so it runs before a database
 * connection is pinned to the request: a slow upload holds a socket and the bytes it has sent, not
 * one of the pool's connections. Both orders are asserted by `tenancy.module.spec.ts`.
 *
 * A route interceptor (`@UseInterceptors`) could not give either guarantee: route interceptors run
 * after the global ones, connection included.
 */
@Injectable()
export class UploadInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly inspector: UploadInspector,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    if (context.getType() !== 'http') return next.handle();

    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const spec = this.reflector.get<UploadSpec | undefined>(UPLOAD_SPEC, context.getHandler());

    if (!spec) {
      // Not read, and not silently ignored either: a form posted to a route that takes none would
      // otherwise reach the handler with no body and fail on something unrelated.
      if (request.isMultipart?.()) throw new UnsupportedMediaTypeError('storage.upload_not_accepted');
      return next.handle();
    }

    const upload = await readMultipartUpload(request, spec);
    const files: InspectedFile[] = [];
    // One at a time: a request carries at most ten, and decoding images in parallel would let one
    // request take every thread the image library has.
    for (const file of upload.files) files.push(await this.inspector.inspect(file, spec.purpose));

    const target = request as unknown as UploadTarget;
    target.body = upload.fields;
    if (spec.maxFiles === 1) target.file = files[0];
    else target.files = files;
    return next.handle();
  }
}
