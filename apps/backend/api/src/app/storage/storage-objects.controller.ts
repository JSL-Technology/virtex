import { Controller, Get, Query, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { Public } from '../security/decorators/public.decorator';
import { InModule } from '../shared/product-scope/product-scope';
import { ForbiddenError, NotFoundError } from '../i18n/localized.exception';
import { StorageService } from './storage.service';
import { StorageLinks } from './storage-links';
import { displayTypeOf } from './display-types';

/**
 * Where a signed link to a stored object leads (`StorageLinks`).
 *
 * Public because a browser fetches these for an `<img>`, which carries no bearer token: the
 * signature is the credential, and it names one object until it expires. Nothing else about the
 * request is trusted. A link that is not one of ours answers 404, the same as an object that does
 * not exist, so the route is no oracle for which keys exist.
 *
 * What comes back is served as inert as a browser allows: an image type only for the raster images
 * a page shows (by the key's extension, which the API chose, not the uploader), every other object
 * as an `application/octet-stream` attachment, `nosniff`, and a sandboxed CSP so that even a
 * document opened directly runs nothing on the API's origin. The response is cacheable for as long
 * as the link lasts: the object behind a key never changes, a new upload is a new key.
 */
@ApiExcludeController()
@InModule('plataforma')
@Controller('storage')
export class StorageObjectsController {
  constructor(
    private readonly links: StorageLinks,
    private readonly storage: StorageService,
  ) {}

  @Public()
  @Get('objects')
  async read(
    @Query('key') token: unknown,
    @Query('expires') expires: unknown,
    @Query('signature') signature: unknown,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const link = this.links.resolve(token, expires, signature);
    if (link.status === 'invalid') throw new NotFoundError('storage.file_not_available');
    if (link.status === 'expired') throw new ForbiddenError('storage.link_expired');

    const file = await this.storage.getStream(link.storageKey);
    const displayType = displayTypeOf(link.storageKey);
    const remaining = Math.max(0, link.expiresAt - Math.floor(Date.now() / 1000));

    reply
      .header('Content-Type', displayType ?? 'application/octet-stream')
      .header('Content-Length', String(file.fileSize))
      .header('Content-Disposition', displayType ? 'inline' : 'attachment')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cache-Control', `private, max-age=${remaining}, immutable`)
      .send(file.stream);
  }
}
