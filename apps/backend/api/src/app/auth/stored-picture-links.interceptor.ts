import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { StorageLinks } from '../storage/storage-links';
import { serializedOrganizationsIn, serializedUsersIn } from './dto/user-response.dto';

/**
 * Links the pictures of every serialised person and company in a response: a person's photo
 * (`avatarUrl`) and a company's logo (`logoUrl`).
 *
 * The rows keep storage keys, not URLs: the URL a driver returned at upload used to be stored, and
 * it stopped working — fifteen minutes later on S3, at once with the local driver. A link is made
 * when the picture is read, good for a few hours (`StorageLinks`), and the same within a window, so
 * the browser keeps the image cached.
 *
 * At the edge, like `LocaleInterceptor`'s `localeContext` and `PlanFeaturesInterceptor`'s plan,
 * because twenty call sites serialise a user and any one of them could forget; the key travels on
 * the DTO from the entity to here and is never sent (`UserResponseDto.toJSON`). A key that cannot
 * be linked shows as no picture rather than failing the response — this is the session, and a
 * picture is not worth a person being unable to load the application.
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
    for (const user of serializedUsersIn(body)) {
      // Their own upload, else the identity provider's photo the DTO already carries.
      user.avatarUrl = this.links.displayUrl(user.avatarStorageKey, user.avatarUrl, now);
    }
    for (const organization of serializedOrganizationsIn(body)) {
      organization.logoUrl = this.links.displayUrl(organization.logoStorageKey, null, now);
    }
    return body;
  }
}
