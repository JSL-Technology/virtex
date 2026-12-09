import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { StorageLinks } from './storage-links';
import { storedPicturesIn } from './stored-pictures';

/**
 * Links every stored picture in a response: a person's photo, a company's logo, whatever a DTO
 * declares under `STORED_PICTURES`.
 *
 * The rows keep storage keys, not URLs: the URL a driver returned at upload used to be stored, and
 * it stopped working — fifteen minutes later on S3, at once with the local driver. A link is made
 * when the picture is read, good for a few hours (`StorageLinks`), and the same within a window, so
 * the browser keeps the image cached.
 *
 * Storage's, not Identity's (ARQ-07): it used to live in `auth/` and look for `UserResponseDto`, so
 * linking a picture was the authentication module's job and no other module's DTO could have one.
 * Now each DTO says where its pictures are and this module knows none of them.
 *
 * At the edge, because twenty call sites serialise a user and any one of them could forget; the key
 * travels on the DTO from the entity to here and is never sent (its `toJSON`). A key that cannot be
 * linked shows as no picture rather than failing the response — this is the session, and a picture
 * is not worth a person being unable to load the application.
 */
@Injectable()
export class StoredPictureLinksInterceptor implements NestInterceptor {
  constructor(private readonly links: StorageLinks) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    return next.handle().pipe(map((body) => this.link(body)));
  }

  /** Every picture in `body`, linked in place. */
  link(body: unknown, now: number = Date.now()): unknown {
    for (const slot of storedPicturesIn(body)) {
      slot.show(this.links.displayUrl(slot.storageKey, slot.fallback, now));
    }
    return body;
  }
}
