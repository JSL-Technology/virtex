import type { Type } from '@nestjs/common';
import type { IntegrationEventType, WEBHOOK_TEST_EVENT } from '@virtex/shared/types';

/** The version of the events' shapes: the major of the public API, whose resources they carry. */
export const INTEGRATION_EVENTS_VERSION = 'v1';

export { INTEGRATION_EVENTS, INTEGRATION_EVENT_TYPES, WEBHOOK_TEST_EVENT, type IntegrationEventType } from '@virtex/shared/types';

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
