import {
  EntityMetadata,
  EntitySubscriberInterface,
  EventSubscriber,
  InsertEvent,
  RemoveEvent,
  UpdateEvent,
} from 'typeorm';
import { Logger } from '@nestjs/common';
import { currentActor } from '../shared/tenancy/tenant-context';
import { ActionType } from './entities/audit-log.entity';
import { isAudited } from './audited.decorator';
import { appendTrailEvents, companyOf } from './audit.service';

/**
 * A change to a financial document made through its entity (`save`, `insert`, `remove`) leaves a row
 * in `audit_logs`, in the transaction that made it.
 *
 * ## What was there
 *
 * An `AuditSubscriber` that was registered nowhere, listened to `Object` (so it would have audited
 * the audit log, sessions and password hashes alike), wrote through TypeORM 0.2's `getManager()`
 * outside any transaction, and stored the whole entity as its payload. It could not run, and if it
 * had, it would have been worse than nothing.
 *
 * Meanwhile `grep -rl AuditTrailService` returned nothing in accounts-payable, customers,
 * treasury, reconciliation, invoices, fixed-assets or budgets. Voiding a supplier bill, excluding
 * a bank transaction from a reconciliation, reopening a statement that had been reconciled,
 * changing a bank account, amending a budget: none of them left any trace at all.
 *
 * ## Why a subscriber rather than a call in each service
 *
 * Because the call in each service is what was missing. Seven modules mutate financial documents
 * and none of them remembered; the eighth module somebody writes next year will not remember
 * either. A subscriber cannot be forgotten, and it writes through `event.manager` — the caller's
 * own transaction — so the audit row commits with the change or rolls back with it. An audit row
 * that survives a rolled-back posting describes something that never happened; one that is lost
 * while the posting commits leaves a movement nobody is answerable for.
 *
 * ## What it does not do
 *
 * It audits documents, not their lines: an invoice with fifty items is one business event, and
 * fifty-one rows per issuance makes the trail unreadable, which is its own kind of failure. It
 * does not audit tables that already write purposeful rows of their own — journal entries record
 * what they posted and why, which is more than a diff of columns can say. And it records nothing
 * for a change made with no request behind it beyond the fact that the system made it, because
 * inventing an author is worse than admitting there is none.
 *
 * ## Beside the database's own capture (AUDIT-010, ADR-0044)
 *
 * Entity events are all it sees. An update or a delete by criteria, the query builder and SQL
 * written by hand changed documents and left no row here. Every `@Audited()` table now also has a
 * trigger that records each row changed, whatever wrote it, in `audit.row_changes`
 * (`RowChangeAudit1790200300000`). This subscriber stays until that capture has been compared with
 * it through a CI cycle (`row-change-audit.integration.spec.ts`); then it goes, and the trail the
 * product shows is read from there.
 */
@EventSubscriber()
export class FinancialAuditSubscriber implements EntitySubscriberInterface {
  private readonly logger = new Logger(FinancialAuditSubscriber.name);

  listenTo(): typeof Object {
    // Every entity reaches here and its own declaration decides (`@Audited()`): a list of tables
    // kept here was forgotten by whoever moved a table elsewhere (AUDIT-009).
    return Object;
  }

  async afterInsert(event: InsertEvent<unknown>): Promise<void> {
    await this.record(ActionType.CREATE, event.metadata, event.entity, null, event);
  }

  async afterUpdate(event: UpdateEvent<unknown>): Promise<void> {
    await this.record(
      ActionType.UPDATE,
      event.metadata,
      event.entity,
      event.databaseEntity,
      event,
    );
  }

  async afterRemove(event: RemoveEvent<unknown>): Promise<void> {
    await this.record(
      ActionType.DELETE,
      event.metadata,
      event.databaseEntity ?? event.entity,
      null,
      event,
    );
  }

  private async record(
    actionType: ActionType,
    metadata: EntityMetadata,
    entity: unknown,
    previous: unknown,
    event: { manager: InsertEvent<unknown>['manager']; queryRunner: InsertEvent<unknown>['queryRunner'] },
  ): Promise<void> {
    // The entity declares it (`@Audited()`, inherited by every `DomainSettingsEntity`), AUDIT-009.
    if (!isAudited(metadata.target)) return;
    const tableName = metadata.tableName;

    const record = entity as Record<string, unknown> | null | undefined;
    // The row's own key: `id` for a document, `organization_id` for a domain's settings row, whose
    // key is the company (ARQ-03). Reading only `id` left every settings change unaudited.
    const primary = metadata.primaryColumns.length === 1 ? metadata.primaryColumns[0] : undefined;
    const entityId = record?.['id'] ?? (record && primary ? primary.getEntityValue(record) : undefined);
    // A bulk update through the query builder carries no entity. There is nothing to identify, and
    // a row saying "some rows in this table changed" is not an audit trail. Those paths write
    // their own rows through `ChangeAuditPort.recordChangesWithin`, and the table's trigger records
    // every row they change (ADR-0044).
    if (typeof entityId !== 'string') return;

    // The request's actor, from the context the tenant interceptor opens around every request.
    // `RequestContext` (nestjs-request-context) was read here but its module was never
    // registered, so it was always empty and every automatic audit row had no author and no IP.
    const actor = currentActor();

    // The row's own company; for a row that carries none (a statement's lines, a movement between
    // two companies), the company the unit of work acts as — which, inside `actAsTenantWithin`, is
    // the one the connection was switched to. A row of no company in a unit of work of none (a
    // platform table) is written through `audit_append_without_company` (AUDIT-008).
    const actingFor = companyOf(event.manager);
    const organizationId =
      (typeof record?.['organizationId'] === 'string' ? (record['organizationId'] as string) : undefined) ??
      actingFor;
    const trail = {
      userId: actor?.userId ?? null,
      apiKeyId: actor?.apiKeyId ?? null,
      organizationId,
      entity: tableName,
      entityId,
      actionType,
      ipAddress: actor?.ipAddress ?? undefined,
      newValue: this.payload(record ?? {}),
      previousValue: previous ? this.payload(previous as Record<string, unknown>) : undefined,
    };

    try {
      await appendTrailEvents(event.manager, [trail]);
    } catch (error) {
      // Whether this connection may write that company's row is the policy's decision, not this
      // code's: a script run as the migration role writes any company's, the application only its own.
      this.logger.error(
        `No se pudo registrar la auditoría de ${tableName}/${entityId} (${actionType}), ` +
          `de la empresa ${organizationId ?? 'ninguna'} desde una unidad de trabajo de ${actingFor ?? 'ninguna'}: ` +
          `${(error as Error).message}`,
      );
      // Inside a transaction the change and its row commit together or neither does. Swallowing
      // the failure here, as this did, did not keep the change: a failed INSERT has already
      // aborted the transaction in PostgreSQL, and the caller's COMMIT then answers ROLLBACK
      // without raising anything, so a change reported as saved could be gone, trail and all.
      // Outside one (an `insert()` in autocommit) the change is already committed and throwing
      // would only tell the caller it failed when it did not, so the failure is logged with the
      // table and the record it concerns.
      if (event.queryRunner?.isTransactionActive) throw error;
    }
  }

  /**
   * What goes in the payload.
   *
   * Relations are dropped — a loaded `invoice.lineItems` would put the whole document in every
   * row, and a lazily-loaded one would be a promise — and so is anything that is not a scalar.
   * What remains is the columns, which is what a diff is about.
   */
  /**
   * The row as the trail records it: scalar columns, and JSON columns (a role's permissions, a
   * period's module statuses) — a change to WHICH permissions a role grants used to leave a row
   * that did not say. Related entities are skipped (they are audited as themselves), and any
   * field whose name says it holds a secret is redacted, never copied into the trail.
   */
  private payload(entity: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(entity)) {
      if (value === null || value === undefined) continue;
      if (SECRET_FIELD.test(key)) {
        out[key] = '[redactado]';
        continue;
      }
      const type = typeof value;
      if (type === 'string' || type === 'number' || type === 'boolean') out[key] = value;
      else if (value instanceof Date) out[key] = value.toISOString();
      else if (isPlainJson(value)) out[key] = value;
    }
    return out;
  }
}

/**
 * The document tables whose every change is recorded.
 *
 * Documents, not their lines: an invoice with fifty items is one business event. And not
 * `journal_entries`, which writes its own rows naming what it posted and on whose authority —
 * a column diff would say less, twice.
 */
/** Field names that hold credentials or secrets: recorded as changed, never copied. */
const SECRET_FIELD = /(password|secret|token|hash|totp|private_?key|api_?key|certificate|pin)/i;

/** An array or a plain object (a jsonb column), as opposed to a related entity instance. */
function isPlainJson(value: unknown): boolean {
  if (Array.isArray(value)) return value.every((item) => item === null || ['string', 'number', 'boolean'].includes(typeof item) || isPlainJson(item));
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

