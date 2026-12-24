import type { EntityManager } from 'typeorm';
import type { BusinessEventName, BusinessEventPayload } from './business-events.contract';

/** What the event is about: the order of delivery is kept among the events of the same thing. */
export interface BusinessEventAggregate {
  type: string;
  id: string;
}

/**
 * Announces a business fact that must not be lost (ADR-0009, C-41).
 *
 * The announcement is written in the caller's transaction, with the fact itself: both are committed or
 * neither is. It is delivered afterwards to whoever registered for it (`BusinessEventConsumerRegistry`),
 * as many times as it takes.
 *
 * Emitting on the in-process bus after the commit, as most events still are, loses the announcement
 * when the process stops in between — acceptable for refreshing a screen, not for starting a control.
 *
 * An abstract class so it is its own injection token.
 */
export abstract class BusinessEvents {
  abstract publish(
    manager: EntityManager,
    name: BusinessEventName,
    aggregate: BusinessEventAggregate,
    payload: BusinessEventPayload,
  ): Promise<void>;
}
