import { Injectable, OnModuleInit } from '@nestjs/common';
import {
  BusinessEventConsumer,
  BusinessEventConsumerRegistry,
  DeliveredBusinessEvent,
  OncePerEvent,
} from '../../contracts/business-events/business-event-consumer.registry';
import { BUSINESS_EVENTS, type BusinessEventName } from '../../contracts/business-events/business-events.contract';
import { WorkflowTriggerService } from '../workflow-trigger.service';

/** The events published through the outbox (`BusinessEvents`), which the in-process bus does not carry. */
export const OUTBOX_EVENTS: ReadonlySet<string> = new Set<BusinessEventName>([BUSINESS_EVENTS.JOURNAL_ENTRY_POSTED]);

/**
 * Starts the processes subscribed to an event of the outbox: each one once per event, however many
 * times it is delivered, and again only the ones that could not start (C-41).
 */
@Injectable()
export class WorkflowOutboxConsumer implements BusinessEventConsumer, OnModuleInit {
  readonly name = 'workflow-engine';
  readonly events = [...OUTBOX_EVENTS] as BusinessEventName[];

  constructor(
    private readonly registry: BusinessEventConsumerRegistry,
    private readonly triggers: WorkflowTriggerService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(event: DeliveredBusinessEvent, once: OncePerEvent): Promise<void> {
    const processes = await this.triggers.subscribedToDomainEvent(event.payload.organizationId, event.name, event.payload);
    for (const { definition, start } of processes) await once(definition.key, start);
  }
}
