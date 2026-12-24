import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { BusinessEventName, BusinessEventPayload } from '../../contracts/business-events/business-events.contract';
import { BusinessEventAggregate, BusinessEvents } from '../../contracts/business-events/business-events.publisher';
import { AfterCommit } from '../../contracts/transactions/after-commit.contract';
import { BusinessEventRelayService } from './business-event-relay.service';
import { BusinessEventMessage } from './entities/business-event-message.entity';

/** Writes the event beside the fact it announces, and asks for it to be delivered once both are committed. */
@Injectable()
export class OutboxBusinessEvents implements BusinessEvents {
  constructor(
    private readonly afterCommit: AfterCommit,
    private readonly relay: BusinessEventRelayService,
  ) {}

  async publish(
    manager: EntityManager,
    name: BusinessEventName,
    aggregate: BusinessEventAggregate,
    payload: BusinessEventPayload,
  ): Promise<void> {
    await manager.insert(BusinessEventMessage, {
      organizationId: payload.organizationId,
      name,
      aggregateType: aggregate.type,
      aggregateId: aggregate.id,
      payload: payload as never,
    });
    // Only so it does not wait for the next minute: if the process stops here, the sweep delivers it.
    await this.afterCommit.runAfterCommit(manager, `deliver ${name}`, async () => this.relay.wake(payload.organizationId));
  }
}
