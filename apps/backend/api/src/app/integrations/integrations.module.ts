import { Global, Module } from '@nestjs/common';
import { TenantDataModule } from '../shared/tenancy/tenant-data.module';
import { AuthModule } from '../auth/auth.module';
import { ApiKeyAuthenticator } from '../security/ports/api-key-authenticator.port';
import { ApiKey } from './api-keys/api-key.entity';
import { ApiKeyExpiryNotifier } from './api-keys/api-key-expiry.notifier';
import { ApiKeysController } from './api-keys/api-keys.controller';
import { ApiKeysService } from './api-keys/api-keys.service';
import { MePublicController } from './public-api/me.public.controller';
import { OpenApiController, PublicApiContract } from './public-api/openapi.controller';
import { IntegrationEvent } from './webhooks/integration-event.entity';
import { WebhookDeliveriesService } from './webhooks/webhook-deliveries.service';
import { WebhookDelivery } from './webhooks/webhook-delivery.entity';
import { WebhookDispatcher } from './webhooks/webhook-dispatcher.service';
import { WebhookEndpoint } from './webhooks/webhook-endpoint.entity';
import { WebhookEndpointsService } from './webhooks/webhook-endpoints.service';
import { WebhookTransport } from './webhooks/webhook-transport';
import { WebhooksController } from './webhooks/webhooks.controller';

/**
 * How programs outside the product work with a company's data (ADR-0017): the keys they come in
 * with and the webhooks they are told by. The public API's routes live in the domain that owns the
 * data; this module owns who may call them.
 *
 * Global because the application's guard chain asks it who a key belongs to.
 */
@Global()
@Module({
  imports: [
    TenantDataModule.forFeature([ApiKey, WebhookEndpoint, IntegrationEvent, WebhookDelivery]),
    // Who a key acts as, resolved the way a session is.
    AuthModule,
  ],
  controllers: [ApiKeysController, WebhooksController, MePublicController, OpenApiController],
  providers: [
    ApiKeysService,
    { provide: ApiKeyAuthenticator, useExisting: ApiKeysService },
    ApiKeyExpiryNotifier,
    PublicApiContract,
    WebhookEndpointsService,
    WebhookDeliveriesService,
    WebhookDispatcher,
    WebhookTransport,
  ],
  exports: [ApiKeyAuthenticator],
})
export class IntegrationsModule {}
