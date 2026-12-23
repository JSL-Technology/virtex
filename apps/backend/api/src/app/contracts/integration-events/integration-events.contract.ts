import type { Type } from '@nestjs/common';
import { PERMISSIONS } from '../../shared/permissions';

/** The version of the events' shapes: the major of the public API, whose resources they carry. */
export const INTEGRATION_EVENTS_VERSION = 'v1';

/**
 * What the company's other programs can be told of, and the permission that reads it (ADR-0009,
 * ADR-0017). Whoever points a webhook at a server of their choosing must hold it: otherwise
 * managing integrations would be a way to read anything.
 *
 * Published words: within a version one may be added, and none removed or renamed.
 */
export const INTEGRATION_EVENTS = {
  'customer.created': PERMISSIONS.CUSTOMERS_VIEW,
  'customer.updated': PERMISSIONS.CUSTOMERS_VIEW,
  'customer.deleted': PERMISSIONS.CUSTOMERS_VIEW,
  'customer_payment.received': PERMISSIONS.ACCOUNTS_RECEIVABLE_VIEW,
  'customer_payment.voided': PERMISSIONS.ACCOUNTS_RECEIVABLE_VIEW,
  'invoice.issued': PERMISSIONS.INVOICES_VIEW,
  'invoice.voided': PERMISSIONS.INVOICES_VIEW,
  'invoice.fiscal_status_changed': PERMISSIONS.INVOICES_VIEW,
} as const;

export type IntegrationEventType = keyof typeof INTEGRATION_EVENTS;
export const INTEGRATION_EVENT_TYPES = Object.keys(INTEGRATION_EVENTS) as IntegrationEventType[];

/** Sent on request, to the endpoint being tried and to no other; nobody subscribes to it. */
export const WEBHOOK_TEST_EVENT = 'webhook.test';

export interface DescribedIntegrationEvent {
  /** The class whose `@ApiProperty` describe the event's `data`. */
  data: Type<unknown>;
  summary: string;
}
const described = new Map<string, DescribedIntegrationEvent>();

/**
 * Marks the class that describes the `data` of an event, in the module that owns it. The published
 * contract is written from these marks, so an event cannot be sent without being documented.
 */
export const DescribesIntegrationEvent =
  (type: IntegrationEventType | typeof WEBHOOK_TEST_EVENT, summary: string): ClassDecorator =>
  (target) =>
    void described.set(type, { data: target as unknown as Type<unknown>, summary });

export function describedIntegrationEvents(): ReadonlyMap<string, DescribedIntegrationEvent> {
  return described;
}
