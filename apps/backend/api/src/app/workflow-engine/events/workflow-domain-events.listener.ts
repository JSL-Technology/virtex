import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { BusinessEvent } from '../../contracts/business-events/business-events.contract';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { WorkflowTriggerService } from '../workflow-trigger.service';
import { WORKFLOW_EVENT_CATALOGUE, type WorkflowEventDefinition } from './workflow-event.catalogue';

/**
 * Bridges the business events the domain modules announce to the processes subscribed to them.
 *
 * It subscribes to every catalogued event, by name and not with `@OnDomainEvent`: the list is data.
 * The engine never imports the module that announced it. The work is deferred off the emitter's call stack and run in its own tenant job: the
 * request that emitted the event has usually finished (and released its connection) by the time a
 * process starts, and a process failing to start must never fail the invoice that triggered it.
 */
@Injectable()
export class WorkflowDomainEventsListener implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WorkflowDomainEventsListener.name);
  private readonly handlers = new Map<string, (payload: BusinessEvent) => void>();

  constructor(
    private readonly events: EventEmitter2,
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly triggers: WorkflowTriggerService,
  ) {}

  onModuleInit(): void {
    for (const definition of WORKFLOW_EVENT_CATALOGUE) {
      const handler = (payload: BusinessEvent) => {
        setImmediate(() => void this.handle(definition, payload));
      };
      this.handlers.set(definition.key, handler);
      this.events.on(definition.key, handler);
    }
  }

  onModuleDestroy(): void {
    for (const [key, handler] of this.handlers) this.events.off(key, handler);
    this.handlers.clear();
  }

  async handle(definition: WorkflowEventDefinition, payload: BusinessEvent): Promise<void> {
    const { organizationId } = payload;
    try {
      const started = await runAsTenantJob(this.dataSource, organizationId, () => this.triggers.fromDomainEvent(definition, payload));
      if (started > 0) this.logger.log(`${definition.key}: ${started} flujo(s) iniciado(s) (empresa ${organizationId}).`);
    } catch (error) {
      this.logger.error(`${definition.key}: no se pudieron iniciar los flujos suscritos: ${(error as Error)?.message ?? error}`);
    }
  }
}
