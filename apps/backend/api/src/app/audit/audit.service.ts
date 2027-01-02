import { Injectable, Logger } from '@nestjs/common';
import { EntityManager, Repository } from 'typeorm';
import { AuditLog, ActionType } from './entities/audit-log.entity';
import { InjectTenantRepository, storeFor } from '../shared/tenancy/tenant-unit-of-work';
import { currentApiKeyId } from '../shared/tenancy/tenant-context';
import { OrganizationClock } from '../contracts/organization-clock/organization-clock.contract';
import { endOfCompanyDateSql, startOfCompanyDateSql } from '../shared/database/company-calendar-sql';
import { fullNameOf, namesOfCompanyPeople } from '../shared/tenancy/company-people';

/**
 * A trail row as read: the log plus what a reader needs to recognise it — the actor's display name,
 * when there is a person, and the record's own name or number, when its snapshot carries one.
 */
export type AuditTrailRow = AuditLog & { actorName: string | null; recordLabel: string | null };

/**
 * The fields that name a record, in the order a person would recognise it by. A document is known
 * by its number, a master record by its code and name, a person by their e-mail.
 */
const NUMBER_FIELDS = ['number', 'documentNumber', 'entryNumber', 'invoiceNumber', 'reference', 'code', 'sequenceNumber', 'fiscalNumber', 'supplierFiscalNumber'];
const NAME_FIELDS = ['name', 'legalName', 'title', 'description', 'email'];

/**
 * The record's name as of the row: its number and name from the snapshot the row recorded.
 *
 * The trail showed the first eight characters of the record's UUID («8fcabd9c»), which identifies
 * nothing to a person. The snapshot is the right source rather than a lookup of the record today:
 * a deleted record has no row left to look up, and a renamed one should read as it was named then.
 */
export function recordLabelOf(log: Pick<AuditLog, 'newValue' | 'previousValue'>): string | null {
  const snapshot = { ...((log.previousValue as Record<string, unknown>) ?? {}), ...((log.newValue as Record<string, unknown>) ?? {}) };
  const pick = (fields: string[]): string | null => {
    for (const field of fields) {
      const value = snapshot[field];
      if ((typeof value === 'string' && value.trim()) || typeof value === 'number') return String(value).trim();
    }
    return null;
  };
  const number = pick(NUMBER_FIELDS);
  const name = pick(NAME_FIELDS);
  if (number && name && number !== name) return `${number} — ${name}`.slice(0, 160);
  return (number ?? name)?.slice(0, 160) ?? null;
}

/** An event as the trail writes it. */
export interface TrailEvent {
  userId: string | null;
  /** The API key the change was made with, when it was (R-16): the person is then its owner. */
  apiKeyId?: string | null;
  /** The company whose trail it belongs to; `null` for an event of no company (ADR-0043). */
  organizationId: string | null;
  entity: string;
  entityId: string;
  actionType: ActionType;
  newValue?: object;
  previousValue?: object;
  ipAddress?: string;
}

/**
 * The one way to write an event that belongs to no company (a sign-in, a platform change):
 * `audit_append_without_company`, a SECURITY DEFINER function that only inserts, always with no
 * company (`AuditLogsRowSecurity1790200200000`). The policies of `audit_logs` let a connection append
 * rows of its own company and nothing else.
 */
export const APPEND_WITHOUT_COMPANY_SQL = 'SELECT public.audit_append_without_company($1::jsonb) AS appended';

/** Events per call of the function, sent as one JSON parameter: a month of rates is a few calls. */
const EVENTS_PER_APPEND = 1000;

/** The company a unit of work on `manager`'s data source acts for, if any. */
export function companyOf(manager: EntityManager): string | null {
  return storeFor(manager.connection)?.organizationId ?? null;
}

/**
 * Writes events on `manager`, each where it belongs: a company's rows through the policy (which
 * admits only the company the connection acts for), the rest through `audit_append_without_company`.
 * In the caller's transaction when there is one. Throws when a row cannot be written.
 */
export async function appendTrailEvents(manager: EntityManager, events: readonly TrailEvent[]): Promise<void> {
  const ofCompany = events.filter((event) => event.organizationId);
  const ofNoCompany = events.filter((event) => !event.organizationId);
  for (let start = 0; start < ofCompany.length; start += 500) {
    await manager.insert(AuditLog, ofCompany.slice(start, start + 500).map(rowOf));
  }
  for (let start = 0; start < ofNoCompany.length; start += EVENTS_PER_APPEND) {
    await manager.query(APPEND_WITHOUT_COMPANY_SQL, [
      JSON.stringify(
        ofNoCompany.slice(start, start + EVENTS_PER_APPEND).map((event) => ({
          user_id: event.userId ?? null,
          api_key_id: event.apiKeyId ?? null,
          entity: event.entity,
          entity_id: event.entityId,
          action: event.actionType,
          ip_address: event.ipAddress ?? null,
          previous_value: event.previousValue ?? null,
          new_value: event.newValue ?? null,
        })),
      ),
    ]);
  }
}

function rowOf(event: TrailEvent): Partial<AuditLog> {
  return {
    userId: event.userId ?? null,
    apiKeyId: event.apiKeyId ?? null,
    entity: event.entity,
    entityId: event.entityId,
    actionType: event.actionType,
    newValue: event.newValue,
    previousValue: event.previousValue,
    ipAddress: event.ipAddress,
    organizationId: event.organizationId,
  };
}

@Injectable()
export class AuditTrailService {
  private readonly logger = new Logger(AuditTrailService.name);

  constructor(
    @InjectTenantRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
    // The company's zone, for the filter by day, through the platform's contract: the platform
    // does not read Identity's organizations itself.
    private readonly clock: OrganizationClock,
  ) {}

  /**
   * Record something that is not a financial mutation — a session event, an access, an
   * administrative change.
   *
   * **Not for financial mutations.** Those go through `ChangeAuditPort.recordChangesWithin`
   * (`contracts/audit`), so the row commits with the change or rolls back with it; a change to the books that is recorded outside their transaction
   * can survive a rollback or be lost while the change commits, and both leave the trail lying.
   * The financial document tables write their rows automatically through
   * `FinancialAuditSubscriber`, which does exactly that.
   *
   * This one awaits its save, and its failure is logged at error level with its context and does
   * not break the caller: refusing a login because its audit row failed is not an improvement.
   *
   * ## Whose trail
   *
   * `organizationId` names the company; left out, the event belongs to the company the unit of work
   * acts for. It used to default to none, so blocking an account for posting and merging two
   * accounts wrote rows that the company's trail never showed. `null` says the event belongs to no
   * company (a sign-in, a platform change): it is written through `audit_append_without_company`.
   * Whether a connection may write a company's row is the database's decision (the policy admits
   * only the company it acts for); a failure is logged with both companies.
   *
   * ## Inside a transaction
   *
   * When the connection is already in a transaction, the row is written in a savepoint of it. A
   * failed INSERT aborts the whole transaction in PostgreSQL, and the caller's COMMIT then answers
   * ROLLBACK without raising anything: logging the failure and carrying on, as this did, could
   * silently undo the caller's work after it had been reported as done. The savepoint keeps the
   * failure to this row, so «does not break the caller» is true; it is not what makes the trail
   * reliable, which is why a financial change is recorded within its transaction and fails with
   * its row.
   */
  async record(
    // Null for work no person started: a scheduled report, a system job.
    userId: string | null,
    entity: string,
    entityId: string,
    actionType: ActionType,
    newValue: object,
    previousValue?: object,
    ipAddress?: string,
    organizationId?: string | null,
  ): Promise<void> {
    const manager = this.auditLogRepository.manager;
    const actingFor = companyOf(manager);
    const event: TrailEvent = {
      userId,
      organizationId: organizationId === undefined ? actingFor : organizationId,
      apiKeyId: currentApiKeyId(),
      entity,
      entityId,
      actionType,
      newValue,
      previousValue,
      ipAddress,
    };
    try {
      if (manager.queryRunner?.isTransactionActive) {
        await manager.transaction((savepoint) => appendTrailEvents(savepoint, [event]));
      } else {
        await appendTrailEvents(manager, [event]);
      }
    } catch (error) {
      this.logger.error(
        `No se pudo registrar la auditoría de ${entity}/${entityId} (${actionType}) ` +
          `para el usuario ${userId}, de la empresa ${event.organizationId ?? 'ninguna'} ` +
          `desde una unidad de trabajo de ${actingFor ?? 'ninguna'}: ${(error as Error).message}`,
      );
    }
  }

  /** Who created or changed a record, by its id: the distinct people on its CREATE and UPDATE rows. */
  async actorsOf(organizationId: string, entityId: string): Promise<string[]> {
    const rows: Array<{ user_id: string }> = await this.auditLogRepository.query(
      `SELECT DISTINCT "user_id" FROM "audit_logs"
        WHERE "organization_id" = $1 AND "entity_id" = $2 AND "user_id" IS NOT NULL
          AND "actionType" IN ('CREATE', 'UPDATE')`,
      [organizationId, entityId],
    );
    return rows.map((row) => row.user_id);
  }

  /**
   * Rows that share the fate of the change they describe, written through the caller's
   * `EntityManager`: they commit with it or roll back with it, and a row that cannot be written
   * (another company's, under the policy) fails the caller's transaction. For an accounting event the
   * trade `record` makes is the wrong way round: if the row is dropped, the posting it accounts for
   * still happened and the book has a movement nobody is answerable for.
   *
   * Other modules reach this through `ChangeAuditPort.recordChangesWithin` (`contracts/audit`), never
   * by injecting this service: the transaction then crosses a declared contract rather than another
   * module's service (`verify:boundaries`, `cross-module-transaction`). One row per record changed,
   * not one for the batch, so "who set this figure" has an answer for each of them; inserted in
   * chunks to stay within the driver's parameter limit. An event of no company
   * (`organizationId: null`) is written in the same transaction through
   * `audit_append_without_company`.
   */
  async recordManyWithManager(manager: EntityManager, events: readonly TrailEvent[]): Promise<void> {
    await appendTrailEvents(
      manager,
      events.map((event) => ({
        ...event,
        userId: event.userId ?? null,
        apiKeyId: event.apiKeyId ?? currentApiKeyId(),
        organizationId: event.organizationId ?? null,
      })),
    );
  }

  /**
   * Everything one user did inside one tenant, newest first.
   *
   * Backs `GET /users/:id/activity`, which returned a hardcoded empty array while these rows were
   * being written all along. The organization is part of the WHERE clause, not a post-filter, so
   * a cross-tenant id returns nothing rather than someone else's history.
   */
  async findByActor(userId: string, organizationId: string, limit = 100): Promise<AuditLog[]> {
    return this.auditLogRepository.find({
      where: { userId, organizationId },
      order: { timestamp: 'DESC' },
      take: limit,
    });
  }

  /**
   * The tenant's audit trail, newest first.
   *
   * ## Two things this signature now makes impossible
   *
   * `organizationId` was the **last** parameter and optional, spread into the where clause as
   * `...(organizationId && { organizationId })`. A caller that omitted it — or passed a value that
   * happened to be falsy — got every organization's audit trail on the platform. Nothing in the
   * type system objected, because the parameter was optional by declaration.
   *
   * There was also no limit. An established tenant's trail is one row per business action for the
   * life of the account; the route loaded all of it into memory and serialised it.
   */
  async find(
    organizationId: string,
    filters: {
      entity?: string;
      entityId?: string;
      userId?: string;
      actionType?: ActionType;
      /** The first day, `YYYY-MM-DD` on the company's calendar. */
      from?: string;
      /** The last day, `YYYY-MM-DD` on the company's calendar, whole. */
      to?: string;
      peopleOnly?: boolean;
      page?: number;
      pageSize?: number;
    } = {},
  ): Promise<{ rows: AuditTrailRow[]; page: number; pageSize: number; total: number; hasMore: boolean }> {
    const page = Math.max(1, Math.floor(filters.page ?? 1));
    const pageSize = Math.min(200, Math.max(1, Math.floor(filters.pageSize ?? 50)));

    const query = this.auditLogRepository
      .createQueryBuilder('log')
      .where('log.organizationId = :organizationId', { organizationId })
      .orderBy('log.timestamp', 'DESC')
      .skip((page - 1) * pageSize)
      .take(pageSize);
    if (filters.entity) query.andWhere('log.entity = :entity', { entity: filters.entity });
    if (filters.entityId) query.andWhere('log.entityId = :entityId', { entityId: filters.entityId });
    if (filters.userId) query.andWhere('log.userId = :userId', { userId: filters.userId });
    if (filters.actionType) query.andWhere('log.actionType = :actionType', { actionType: filters.actionType });
    if (filters.peopleOnly) query.andWhere('log.userId IS NOT NULL');
    // Days of the company's calendar, the whole of each (F-45): the trail's «when» is read where the
    // company is, not in the database session's UTC.
    if (filters.from || filters.to) {
      query.setParameter('timeZone', await this.clock.timeZone(this.auditLogRepository.manager, organizationId));
    }
    if (filters.from) query.andWhere(`log.timestamp >= ${startOfCompanyDateSql(':from', ':timeZone')}`, { from: filters.from });
    if (filters.to) query.andWhere(`log.timestamp < ${endOfCompanyDateSql(':to', ':timeZone')}`, { to: filters.to });
    const [logs, total] = await query.getManyAndCount();

    // The trail stores the actor's id; a reader needs a name. Read here rather than asking the
    // client to resolve ids against the user list, which an auditor may not be allowed to read —
    // and which no longer lists whoever has left the company. Their name stays the company's to
    // show (`organization_people_names`, UserRowSecurity1790201900000).
    const names = await namesOfCompanyPeople(this.auditLogRepository.manager, logs.map((log) => log.userId));
    const rows = logs.map((log) => ({
      ...log,
      actorName: log.userId ? fullNameOf(names.get(log.userId)) : null,
      recordLabel: recordLabelOf(log),
    }));

    return { rows, page, pageSize, total, hasMore: page * pageSize < total };
  }

  /** The entity types that appear in this tenant's trail, for the filter. */
  async entities(organizationId: string): Promise<string[]> {
    const rows: { entity: string }[] = await this.auditLogRepository
      .createQueryBuilder('log')
      .select('DISTINCT log.entity', 'entity')
      .where('log.organizationId = :organizationId', { organizationId })
      .orderBy('entity', 'ASC')
      .getRawMany();
    return rows.map((row) => row.entity);
  }
}
