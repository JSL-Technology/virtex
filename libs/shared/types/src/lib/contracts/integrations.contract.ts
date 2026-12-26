import { PERMISSIONS } from '../permissions';

/**
 * What the server grants to programs of other companies and what the settings screen offers, in one
 * place: the API validates with these lists and the screen draws them (audit 2026-12-18, R-16).
 */

/**
 * What an API key may be granted: the permissions of the public API's routes, and nothing else.
 *
 * The same words the roles use, so a key reads as what it is — a slice of a person's rights — and
 * there is no second vocabulary to keep in step. A permission enters this list with the public
 * route that needs it; the API's `public-api-surface.spec.ts` compares the two.
 */
export const PUBLIC_API_SCOPES = [
  PERMISSIONS.CUSTOMERS_VIEW,
  PERMISSIONS.CUSTOMERS_CREATE,
  PERMISSIONS.CUSTOMERS_EDIT,
  PERMISSIONS.PRODUCTS_VIEW,
  PERMISSIONS.INVOICES_VIEW,
  PERMISSIONS.INVOICES_CREATE,
] as const;
export type PublicApiScope = (typeof PUBLIC_API_SCOPES)[number];

/** How long a key may live. There is no «never»: a forgotten key has to stop by itself. */
export const API_KEY_LIFETIMES_DAYS = [30, 90, 180, 365] as const;
/** How long before a key stops working its company is told. */
export const API_KEY_EXPIRY_NOTICE_DAYS = 14;
/** How long the replaced key or secret keeps working, so an integration can change over without a cut. */
export const CREDENTIAL_OVERLAP_HOURS = [0, 24, 72, 168] as const;

/**
 * What the company's other programs can be told of, and the permission that reads it (ADR-0009,
 * ADR-0017). Whoever points a webhook at a server of their choosing must hold it: otherwise
 * managing integrations would be a way to read anything.
 *
 * Published words: within a version one may be added, and none removed or renamed.
 */
export const INTEGRATION_EVENTS = {
  'customer.created': 'customers:view',
  'customer.updated': 'customers:view',
  'customer.deleted': 'customers:view',
  'customer_payment.received': 'accounts_receivable:view',
  'customer_payment.voided': 'accounts_receivable:view',
  'invoice.issued': 'invoices:view',
  'invoice.voided': 'invoices:view',
  'invoice.fiscal_status_changed': 'invoices:view',
} as const;
export type IntegrationEventType = keyof typeof INTEGRATION_EVENTS;
export const INTEGRATION_EVENT_TYPES = Object.keys(INTEGRATION_EVENTS) as IntegrationEventType[];

/** Sent on request, to the endpoint being tried and to no other; nobody subscribes to it. */
export const WEBHOOK_TEST_EVENT = 'webhook.test';

/** Why a server gave no answer at all to a message. */
export type OutboundFailure = 'private_address' | 'host_unresolvable' | 'timeout' | 'tls_failed' | 'connection_failed';
