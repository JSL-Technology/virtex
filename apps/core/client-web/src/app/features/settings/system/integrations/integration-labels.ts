import { CREDENTIAL_OVERLAP_HOURS, IntegrationEventType, OutboundFailure, PERMISSIONS, PublicApiScope, WEBHOOK_TEST_EVENT } from '@virtex/shared/types';

/**
 * How the screen says what the server names. Written one by one, so that a scope or an event added
 * to the shared lists does not compile until it can be read.
 */
export const SCOPE_LABELS: Readonly<Record<PublicApiScope, string>> = {
  [PERMISSIONS.CUSTOMERS_VIEW]: 'settings.integrations.scope.customers_view',
  [PERMISSIONS.CUSTOMERS_CREATE]: 'settings.integrations.scope.customers_create',
  [PERMISSIONS.CUSTOMERS_EDIT]: 'settings.integrations.scope.customers_edit',
  [PERMISSIONS.PRODUCTS_VIEW]: 'settings.integrations.scope.products_view',
  [PERMISSIONS.INVOICES_VIEW]: 'settings.integrations.scope.invoices_view',
  [PERMISSIONS.INVOICES_CREATE]: 'settings.integrations.scope.invoices_create',
};

export const EVENT_LABELS: Readonly<Record<IntegrationEventType | typeof WEBHOOK_TEST_EVENT, string>> = {
  'customer.created': 'settings.integrations.event.customer_created',
  'customer.updated': 'settings.integrations.event.customer_updated',
  'customer.deleted': 'settings.integrations.event.customer_deleted',
  'customer_payment.received': 'settings.integrations.event.customer_payment_received',
  'customer_payment.voided': 'settings.integrations.event.customer_payment_voided',
  'invoice.issued': 'settings.integrations.event.invoice_issued',
  'invoice.voided': 'settings.integrations.event.invoice_voided',
  'invoice.fiscal_status_changed': 'settings.integrations.event.invoice_fiscal_status_changed',
  [WEBHOOK_TEST_EVENT]: 'settings.integrations.event.webhook_test',
};

export const FAILURE_LABELS: Readonly<Record<OutboundFailure, string>> = {
  private_address: 'settings.integrations.failure.private_address',
  host_unresolvable: 'settings.integrations.failure.host_unresolvable',
  timeout: 'settings.integrations.failure.timeout',
  tls_failed: 'settings.integrations.failure.tls_failed',
  connection_failed: 'settings.integrations.failure.connection_failed',
};

/** How long what is replaced goes on working. */
export const OVERLAP_LABELS: Readonly<Record<(typeof CREDENTIAL_OVERLAP_HOURS)[number], string>> = {
  0: 'settings.integrations.overlap.none',
  24: 'settings.integrations.overlap.day',
  72: 'settings.integrations.overlap.three_days',
  168: 'settings.integrations.overlap.week',
};
