import { Body, Controller, Delete, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { Repository } from 'typeorm';
import { PushSubscription } from './entities/push-subscription.entity';
import { CurrentUser } from '../security/decorators/current-user.decorator';
import { AuthenticatedUser } from '../security/principal';
import { AuthenticatedOnly } from '../security/decorators/authenticated-only.decorator';
import { SubscribePushDto, UnsubscribePushDto } from './dto/push-subscription.dto';
import { InModule } from '../shared/product-scope/product-scope';
import { InjectTenantRepository } from '../shared/tenancy/tenant-unit-of-work';

@InModule('configuracion')
@Controller('push')
@AuthenticatedOnly(
  'Subscribing and unsubscribing the caller\'s own browser or device from push. The subscription is\n' +
  'keyed to the user; there is nothing here another permission could scope.',
)
export class PushNotificationsController {
  constructor(
    @InjectTenantRepository(PushSubscription)
    private readonly pushSubscriptionRepository: Repository<PushSubscription>,
  ) {}

  /**
   * Register this browser for the signed-in user.
   *
   * Keyed by the endpoint, never by a caller-supplied id: the previous `create({ ...body })` +
   * `save()` treated an `id` in the body as "update that row", so any user could take over anyone's
   * subscription (PLT-NOT-01). An endpoint already registered to ANOTHER user moves to this one: it
   * identifies a browser, and that browser is now signed in as this user. That row is someone
   * else's, which the policies hide from this request (AUDIT-008), so the move is
   * `push_subscription_claim`'s: it registers the browser for the person the connection acts for —
   * never a `userId` the caller passes — and can read no one's keys
   * (`PushSubscriptionRowSecurity1790200500000`).
   */
  @Post('subscribe')
  @HttpCode(HttpStatus.OK)
  async subscribe(@Body() dto: SubscribePushDto) {
    await this.pushSubscriptionRepository.query(`SELECT public.push_subscription_claim($1, $2, $3)`, [
      dto.endpoint,
      dto.keys.p256dh,
      dto.keys.auth,
    ]);
    return { success: true };
  }

  /** The caller's own subscription for this browser; another person's is invisible to them. */
  @Delete('unsubscribe')
  @HttpCode(HttpStatus.OK)
  async unsubscribe(@Body() dto: UnsubscribePushDto, @CurrentUser() user: AuthenticatedUser) {
    await this.pushSubscriptionRepository.delete({ endpoint: dto.endpoint, userId: user.id });
    return { success: true };
  }
}
