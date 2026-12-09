import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, mergeMap } from 'rxjs';
import { SessionContributorRegistry } from '../contracts/session/session-contributor.contract';
import { serializedUsersIn } from './dto/user-response.dto';

/**
 * Hands the company of every serialised user to the modules that know something about it
 * (`SessionContributorRegistry`), so the session carries what the client may offer.
 *
 * Identity finds the companies — it owns the serialised person and knows where they are in a
 * response — and composes nothing itself: the plan's features come from Subscriptions, the
 * products and availability from the control plane (ARQ-07). This replaced
 * `PlanFeaturesInterceptor`, which imported both and so put every commercial change inside the
 * authentication module.
 *
 * At the edge, like `LocaleInterceptor`'s `localeContext`, because twenty call sites serialise a
 * user and any one of them could forget.
 */
@Injectable()
export class SessionCompositionInterceptor implements NestInterceptor {
  constructor(private readonly contributors: SessionContributorRegistry) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    return next.handle().pipe(mergeMap((body) => this.compose(body)));
  }

  async compose(body: unknown, now: Date = new Date()): Promise<unknown> {
    const companies = serializedUsersIn(body)
      .map((user) => user.organization)
      .filter((organization): organization is NonNullable<typeof organization> => Boolean(organization?.id));
    if (companies.length > 0) await this.contributors.compose(companies, now);
    return body;
  }
}
