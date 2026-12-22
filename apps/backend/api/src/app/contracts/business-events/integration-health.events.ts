/**
 * Something about the company's integrations needs a person. Published by the integrations module
 * after its own commit; the notifications module tells whoever manages integrations.
 */
export const API_KEY_EXPIRING = 'integrations.api-key.expiring';

export interface ApiKeyExpiringEvent {
  organizationId: string;
  apiKeyId: string;
  name: string;
  hint: string;
  /** ISO timestamp. */
  expiresAt: string;
}
