import { domainEvent } from '../../common/events/domain-event';

/**
 * Something about the company's integrations needs a person. Published by the integrations module
 * after its own commit; the notifications module tells whoever manages integrations.
 */
export const API_KEY_EXPIRING = domainEvent<ApiKeyExpiringEvent>('integrations.api-key.expiring');

export interface ApiKeyExpiringEvent {
  organizationId: string;
  apiKeyId: string;
  name: string;
  hint: string;
  /** ISO timestamp. */
  expiresAt: string;
}

/** An endpoint has not taken a message for a day. */
export const WEBHOOK_FAILING = domainEvent<WebhookTroubleEvent>('integrations.webhook.failing');
/** Nothing more is sent to an endpoint until someone looks at it. */
export const WEBHOOK_DISABLED = domainEvent<WebhookTroubleEvent>('integrations.webhook.disabled');

export interface WebhookTroubleEvent {
  organizationId: string;
  endpointId: string;
  name: string;
  /** ISO timestamp of the first message it did not take. */
  since: string;
}
