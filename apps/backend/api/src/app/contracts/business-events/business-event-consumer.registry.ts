import { Injectable } from '@nestjs/common';
import type { BusinessEventName, BusinessEventPayload } from './business-events.contract';

/** An event taken from the outbox. `id` is the same however many times it is delivered. */
export interface DeliveredBusinessEvent {
  id: string;
  name: BusinessEventName;
  occurredAt: Date;
  payload: BusinessEventPayload;
}

/**
 * Runs one reaction to the event at most once, however many times the event is delivered: the reaction
 * and the record that it happened are the same transaction. `key` tells apart several reactions of one
 * consumer (one per subscribed process), so one that fails is retried without repeating the others.
 */
export type OncePerEvent = (key: string, react: () => Promise<unknown>) => Promise<void>;

/**
 * Whoever reacts to the events published through `BusinessEvents`.
 *
 * Called inside the company's own context, never in the transaction that published the event. It does
 * its work through `once`; a reaction that throws leaves the event pending and is tried again later.
 */
export interface BusinessEventConsumer {
  /** Stable: it is stored with what it has already done. */
  readonly name: string;
  readonly events: readonly BusinessEventName[];
  handle(event: DeliveredBusinessEvent, once: OncePerEvent): Promise<void>;
}

/** Each consumer registers itself on start, so the publisher never knows who listens. */
@Injectable()
export class BusinessEventConsumerRegistry {
  private readonly consumers = new Map<string, BusinessEventConsumer>();

  register(consumer: BusinessEventConsumer): void {
    if (this.consumers.has(consumer.name)) {
      throw new Error(`A business event consumer named «${consumer.name}» is already registered.`);
    }
    this.consumers.set(consumer.name, consumer);
  }

  of(name: BusinessEventName): BusinessEventConsumer[] {
    return [...this.consumers.values()].filter((consumer) => consumer.events.includes(name));
  }
}
