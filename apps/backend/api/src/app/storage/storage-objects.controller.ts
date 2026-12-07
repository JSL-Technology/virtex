import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '../security/decorators/public.decorator';
import { InModule } from '../shared/product-scope/product-scope';
import { ForbiddenError, NotFoundError } from '../i18n/localized.exception';
import { storedFileResponse } from '../common/http/file-response';
import type { HttpResponse } from '../common/http/http.types';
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
 * What comes back is served as inert as a browser allows (`storedFileResponse`): shown in place
 * only for the raster images a page draws, typed by the key's extension, which the API chose, not
 * the uploader (`displayTypeOf`) — so not even a PDF, which the authenticated routes may preview;
 * every other object is an `application/octet-stream` attachment. The response is cacheable for as
 * long as the link lasts: the object behind a key never changes, a new upload is a new key.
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
    @Res({ passthrough: true }) reply: HttpResponse,
  ): Promise<StreamableFile> {
    const link = this.links.resolve(token, expires, signature);
    if (link.status === 'invalid') throw new NotFoundError('storage.file_not_available');
    if (link.status === 'expired') throw new ForbiddenError('storage.link_expired');

    const file = await this.storage.getStream(link.storageKey);
    const remaining = Math.max(0, link.expiresAt - Math.floor(Date.now() / 1000));
    return storedFileResponse(
      reply,
      {
        stream: file.stream,
        fileSize: file.fileSize,
        // The key's last segment: generated, and ending in the extension of what the object is.
        fileName: link.storageKey.slice(link.storageKey.lastIndexOf('/') + 1),
        mimeType: displayTypeOf(link.storageKey),
      },
      'preview',
      { cacheControl: `private, max-age=${remaining}, immutable` },
    );
  }
}
