import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import type { AuditedRecord } from '@virtex/shared/types';
import { ActionType } from '@virtex/shared/types';
import { AuditLog } from './entities/audit-log.entity';
import { currentApiKeyId } from '../shared/tenancy/tenant-context';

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

@Injectable()
export class AuditTrailService {
  private readonly logger = new Logger(AuditTrailService.name);

  constructor(
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
  ) {}

  /**
   * Record something that is not a financial mutation — a session event, an access, an
   * administrative change.
   *
   * **Not for financial mutations.** Those use `recordWithManager`, so the row commits with the
   * change or rolls back with it; a change to the books that is recorded outside their transaction
   * can survive a rollback or be lost while the change commits, and both leave the trail lying.
   * The financial document tables write their rows automatically through
   * `FinancialAuditSubscriber`, which does exactly that.
   *
   * This one awaits its save. It used to return before the row was written and swallow the failure
   * into `console.error`, on the reasoning that logging should not hold up a request — which meant
   * a login, a permission change or a data export could be dropped from the trail with no signal
   * anywhere. Awaiting costs one insert; the failure is logged at error level with its context and
   * still does not break the caller, because refusing a login because its audit row failed is not
   * an improvement either.
   */
  async record(
    // Null for work no person started: a scheduled report, a system job.
    userId: string | null,
    entity: AuditedRecord,
    entityId: string,
    actionType: ActionType,
    newValue: object,
    previousValue?: object,
    ipAddress?: string,
    organizationId?: string | null,
  ): Promise<void> {
    const auditLog = this.auditLogRepository.create({
      userId,
      apiKeyId: currentApiKeyId(),
      entity,
      entityId,
      actionType,
      newValue,
      previousValue,
      ipAddress,
      organizationId: organizationId ?? null,
    });
    try {
      await this.auditLogRepository.save(auditLog);
    } catch (error) {
      this.logger.error(
        `No se pudo registrar la auditoría de ${entity}/${entityId} (${actionType}) ` +
          `para el usuario ${userId}: ${(error as Error).message}`,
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
   * An audit row that shares the fate of the thing it describes.
   *
   * `record` above deliberately does not await its own save, so an HTTP request is never held up
   * by logging and a logging failure never breaks the operation. For an accounting event that
   * trade is the wrong way round: if the row is dropped, the posting it accounts for still
   * happened and the book has a movement nobody is answerable for. Written through the caller's
   * `EntityManager`, this row commits with the entry or rolls back with it.
   */
  async recordWithManager(
    manager: EntityManager,
    event: {
      userId: string | null;
      organizationId: string | null;
      entity: AuditedRecord;
      entityId: string;
      actionType: ActionType;
      newValue: object;
      previousValue?: object;
      ipAddress?: string;
    },
  ): Promise<void> {
    await manager.save(
      manager.create(AuditLog, {
        userId: event.userId ?? null,
        apiKeyId: currentApiKeyId(),
        entity: event.entity,
        entityId: event.entityId,
        actionType: event.actionType,
        newValue: event.newValue,
        previousValue: event.previousValue,
        ipAddress: event.ipAddress,
        organizationId: event.organizationId ?? null,
      }),
    );
  }

  /**
   * Many rows at once, through the caller's transaction — what a bulk write (an import, an upsert of
   * a month of rates) records: one row per record it changed, not one for the batch, so "who set
   * this figure" has an answer for each of them. Inserted in chunks to stay within the driver's
   * parameter limit.
   */
  async recordManyWithManager(
    manager: EntityManager,
    events: Array<Parameters<AuditTrailService['recordWithManager']>[1]>,
  ): Promise<void> {
    const rows = events.map((event) => ({
      userId: event.userId ?? null,
      apiKeyId: currentApiKeyId(),
      entity: event.entity,
      entityId: event.entityId,
      actionType: event.actionType,
      newValue: event.newValue,
      previousValue: event.previousValue,
      ipAddress: event.ipAddress,
      organizationId: event.organizationId ?? null,
    }));
    for (let start = 0; start < rows.length; start += 500) {
      await manager.insert(AuditLog, rows.slice(start, start + 500));
    }
  }

  async getLastLogin(userId: string): Promise<AuditLog | null> {
    return this.auditLogRepository.findOne({
      where: {
        userId,
        actionType: ActionType.LOGIN, // Filtramos solo eventos de login
      },
      order: {
        timestamp: 'DESC', // Obtenemos el más reciente
      },
    });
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
      from?: string;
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
    if (filters.from) query.andWhere('log.timestamp >= :from', { from: filters.from });
    if (filters.to) {
      // A bare date is the whole of that day, not its first instant.
      const to = /^\d{4}-\d{2}-\d{2}$/.test(filters.to) ? `${filters.to}T23:59:59.999Z` : filters.to;
      query.andWhere('log.timestamp <= :to', { to });
    }
    const [logs, total] = await query.getManyAndCount();

    // The trail stores the actor's id; a reader needs a name. Read here rather than asking the
    // client to resolve ids against the user list, which an auditor may not be allowed to read.
    const ids = [...new Set(logs.map((log) => log.userId).filter((id): id is string => !!id))];
    const names = new Map<string, string>();
    if (ids.length > 0) {
      const people: { id: string; name: string }[] = await this.auditLogRepository.manager.query(
        `SELECT id, trim(concat_ws(' ', "firstName", "lastName")) AS name FROM users WHERE id = ANY($1::uuid[])`,
        [ids],
      );
      for (const person of people) names.set(person.id, person.name);
    }
    const rows = logs.map((log) => ({
      ...log,
      actorName: log.userId ? names.get(log.userId) ?? null : null,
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
