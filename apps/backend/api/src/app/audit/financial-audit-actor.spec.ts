import { FinancialAuditSubscriber } from './financial-audit.subscriber';
import { runInTenantContext } from '../shared/tenancy/tenant-context';
import { Audited } from './audited.decorator';
import { AuditLog } from './entities/audit-log.entity';
import { APPEND_WITHOUT_COMPANY_SQL } from './audit.service';

/**
 * AUD-01 (audit 2026-10-31): every automatic audit row had no author and no IP — the subscriber
 * read a request context whose module was never registered. It now reads the actor the tenant
 * interceptor puts in the request's context.
 */
describe('FinancialAuditSubscriber — author and content of the trail', () => {
  // The entity's own class decides whether it is audited (AUDIT-009). What this suite checks is the
  // row the subscriber writes for an audited class — its author and its content — so the classes
  // are its own, declared as an entity declares itself; which real entities are audited is
  // `audit-declarations.spec.ts`'s question, and the platform's spec imports no domain's entity
  // (`verify:boundaries`).
  @Audited()
  class AuditedDocument {}
  @Audited()
  class AuditedRole {}
  const targets: Record<string, unknown> = { invoices: AuditedDocument, roles: AuditedRole, ai_messages: class NotDeclared {} };
  // One data source: the unit of work's manager and the event's belong to it, as in the application.
  const connection = {};
  function event(tableName: string, entity: Record<string, unknown>, options: { inTransaction?: boolean } = {}) {
    const insert = jest.fn().mockResolvedValue(undefined);
    const query = jest.fn().mockResolvedValue([{ appended: 1 }]);
    const metadata = { tableName, target: targets[tableName], primaryColumns: [] };
    const queryRunner = { isTransactionActive: options.inTransaction ?? false };
    return { insert, query, event: { metadata, entity, queryRunner, manager: { insert, query, connection } } };
  }
  const unitOfWork = (organizationId: string | null) => ({
    organizationId,
    manager: { connection } as never,
    actor: { userId: 'user-7', ipAddress: '10.0.0.9' },
  });

  it('records who acted and from where when the change happens inside a request', async () => {
    const subscriber = new FinancialAuditSubscriber();
    const { insert, event: inserted } = event('invoices', { id: 'inv-1', organizationId: 'org-1', total: 118 });

    await runInTenantContext(unitOfWork('org-1'), () => subscriber.afterInsert(inserted as never));

    expect(insert).toHaveBeenCalledWith(AuditLog, [
      expect.objectContaining({ userId: 'user-7', ipAddress: '10.0.0.9', organizationId: 'org-1', entity: 'invoices', entityId: 'inv-1' }),
    ]);
  });

  it("records a role's permissions, and never copies a secret into the trail", async () => {
    const subscriber = new FinancialAuditSubscriber();
    const { insert, event: inserted } = event('roles', {
      id: 'role-1',
      organizationId: 'org-1',
      permissions: ['invoices:view', 'invoices:create'],
      apiKey: 'sk_live_should_never_appear',
    });

    await runInTenantContext(unitOfWork('org-1'), () => subscriber.afterInsert(inserted as never));

    const [row] = insert.mock.calls[0][1] as Array<{ newValue: Record<string, unknown> }>;
    expect(row.newValue['permissions']).toEqual(['invoices:view', 'invoices:create']);
    expect(row.newValue['apiKey']).toBe('[redactado]');
  });

  it('writes a row of no company through the function that appends only rows of no company', async () => {
    // A system role (no `organizationId`) changed where no company is in play: the policy of
    // `audit_logs` admits no direct INSERT of such a row (AUDIT-008).
    const subscriber = new FinancialAuditSubscriber();
    const { insert, query, event: inserted } = event('roles', { id: 'role-3', permissions: ['invoices:view'] });

    await runInTenantContext(unitOfWork(null), () => subscriber.afterInsert(inserted as never));

    expect(insert).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, [payload]] = query.mock.calls[0] as [string, [string]];
    expect(sql).toBe(APPEND_WITHOUT_COMPANY_SQL);
    expect(JSON.parse(payload)).toEqual([
      expect.objectContaining({ user_id: 'user-7', entity: 'roles', entity_id: 'role-3', action: 'CREATE', ip_address: '10.0.0.9' }),
    ]);
  });

  it('fails the change with its row inside a transaction, so the COMMIT can never drop both in silence', async () => {
    // After a failed INSERT, PostgreSQL has aborted the transaction and COMMIT answers ROLLBACK
    // without an error: swallowing the failure would report a change as saved that is gone.
    const subscriber = new FinancialAuditSubscriber();
    const refused = Object.assign(new Error('new row violates row-level security policy for table "audit_logs"'), { code: '42501' });
    const { insert, event: inserted } = event('invoices', { id: 'inv-3', organizationId: 'org-1' }, { inTransaction: true });
    insert.mockRejectedValueOnce(refused);

    await expect(runInTenantContext(unitOfWork('org-1'), () => subscriber.afterInsert(inserted as never))).rejects.toBe(refused);
  });

  it("hands the database the row's own company, whichever company the unit of work acts for", async () => {
    // The policy of `audit_logs` decides whether this connection may write it (it refuses the
    // application another company's row: `audit-log-row-security.integration.spec.ts`); a script
    // run as the migration role may. The subscriber never rewrites the company to make it fit.
    const subscriber = new FinancialAuditSubscriber();
    const { insert, event: inserted } = event('roles', { id: 'role-2', organizationId: 'org-2' }, { inTransaction: true });

    await runInTenantContext(unitOfWork('org-1'), () => subscriber.afterInsert(inserted as never));

    expect(insert).toHaveBeenCalledWith(AuditLog, [expect.objectContaining({ organizationId: 'org-2', entityId: 'role-2' })]);
  });

  it('logs, and does not undo, a change already committed outside a transaction', async () => {
    // An `insert()` in autocommit: the row is already in the table, and throwing would only tell the
    // caller it failed when it did not.
    const subscriber = new FinancialAuditSubscriber();
    const { insert, event: inserted } = event('invoices', { id: 'inv-4', organizationId: 'org-1' });
    insert.mockRejectedValueOnce(new Error('connection lost'));

    await expect(runInTenantContext(unitOfWork('org-1'), () => subscriber.afterInsert(inserted as never))).resolves.toBeUndefined();
  });

  it('ignores tables that are not audited', async () => {
    const subscriber = new FinancialAuditSubscriber();
    const { insert, query, event: inserted } = event('ai_messages', { id: 'm-1' });
    await subscriber.afterInsert(inserted as never);
    expect(insert).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });
});
