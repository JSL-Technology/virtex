import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BadRequestError } from '../i18n/localized.exception';
import { WorkflowDefinition, WorkflowDefinitionStatus } from './entities/workflow-definition.entity';
import { WorkflowSubject } from './contracts/workflow-graph';
import { evaluatePredicate } from './contracts/workflow-predicate';
import { sanitizeContext } from './contracts/workflow-context';
import { eventDefinition, isKnownWorkflowEvent } from './events/workflow-event.catalogue';
import { WorkflowEngineService } from './workflow-engine.service';

export interface WorkflowEventPayload {
  context?: Record<string, unknown>;
  subject?: WorkflowSubject | null;
  actorUserId?: string | null;
}

interface SubscribedProcess {
  definition: WorkflowDefinition;
  start: () => Promise<unknown>;
}

/**
 * Starts the processes subscribed to a business event.
 *
 * Two doors lead here: the domain listener (a quote was accepted, an invoice issued — mapped through
 * the event catalogue so only business fields reach the process), and the API, for integrations
 * firing `custom.*` events. A definition's optional trigger filter is evaluated against the event's
 * context first, so «only invoices over 10 000» needs no condition node at the top of the graph.
 * One subscribed process failing to start never prevents the others.
 */
@Injectable()
export class WorkflowTriggerService {
  private readonly logger = new Logger(WorkflowTriggerService.name);

  constructor(
    @InjectRepository(WorkflowDefinition)
    private readonly definitions: Repository<WorkflowDefinition>,
    private readonly engine: WorkflowEngineService,
  ) {}

  /** From a domain event's raw payload. */
  async fromDomainEvent(organizationId: string, eventName: string, raw: Record<string, unknown>): Promise<number> {
    const definition = eventDefinition(eventName);
    if (!definition) return 0;
    const mapped = definition.map(raw);
    return this.fire(organizationId, eventName, mapped);
  }

  /** Start every published definition whose event trigger matches. Returns how many started. */
  async fire(organizationId: string, eventName: string, payload: WorkflowEventPayload = {}): Promise<number> {
    let started = 0;
    for (const { definition, start } of await this.subscribed(organizationId, eventName, payload)) {
      try {
        await start();
        started += 1;
      } catch (error) {
        this.logger.error(
          `No se pudo iniciar «${definition.key}» v${definition.version} por ${eventName}: ${(error as Error)?.message ?? error}`,
        );
      }
    }
    return started;
  }

  /**
   * The published processes a domain event starts, each with what starts it. For the outbox, which
   * starts each one once and tries again the ones that failed (`WorkflowOutboxConsumer`).
   */
  async subscribedToDomainEvent(organizationId: string, eventName: string, raw: Record<string, unknown>): Promise<SubscribedProcess[]> {
    const definition = eventDefinition(eventName);
    return definition ? this.subscribed(organizationId, eventName, definition.map(raw)) : [];
  }

  private async subscribed(organizationId: string, eventName: string, payload: WorkflowEventPayload): Promise<SubscribedProcess[]> {
    if (!isKnownWorkflowEvent(eventName)) throw new BadRequestError('workflow_engine.unknown_event', { event: eventName });
    const published = await this.definitions
      .createQueryBuilder('d')
      .where('d.organization_id = :organizationId AND d.status = :status', { organizationId, status: WorkflowDefinitionStatus.PUBLISHED })
      .andWhere(`d.trigger->>'mode' = 'event' AND d.trigger->>'event' = :eventName`, { eventName })
      .getMany();

    const context = { event: eventName, ...sanitizeContext(payload.context ?? {}) };
    return published
      .filter((definition) => !definition.trigger.filter || evaluatePredicate(definition.trigger.filter, context))
      .map((definition) => ({
        definition,
        start: () =>
          this.engine.start(
            definition,
            { context, subject: payload.subject ?? null, startedByUserId: payload.actorUserId ?? null },
            organizationId,
          ),
      }));
  }
}
