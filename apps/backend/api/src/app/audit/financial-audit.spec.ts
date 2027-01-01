import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { BankAccount } from '../treasury/entities/bank-account.entity';
import { Budget } from '../budgets/entities/budget.entity';
import { AccountRole } from '../contracts/accounting/account-role.contract';
import { AuditLog, ActionType } from './entities/audit-log.entity';
import { FinancialAuditSubscriber } from './financial-audit.subscriber';
import { AuditTrailService } from './audit.service';
import { AuditQueryDto } from './dto/audit-query.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { organizationTimeZoneOf, organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { runInTenantContext } from '../shared/tenancy/tenant-context';
import { SecurityPolicyService } from '../auth/security-policy/security-policy.service';
import { setCompanySettings } from '../common/database/testing/company-settings';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * The ledger account a bank account and a default account point at, written by table: the trail is
 * the subject here, and the platform's spec imports none of accounting's code (`verify:boundaries`).
 */
const ACCOUNTS = 'accounts';

/**
 * Every change to a financial document leaves a row, in the transaction that made it.
 *
 * `grep -rl AuditTrailService` returned nothing in accounts-payable, customers, treasury,
 * reconciliation, invoices, fixed-assets or budgets. Voiding a supplier bill, changing a bank
 * account, amending a budget or moving the organisation's default receivables account left no
 * trace anywhere. The subscriber that was supposed to cover this was registered in no module,
 * listened to `Object`, and wrote through a TypeORM 0.2 API that no longer exists.
 *
 * These run against a real database because what is being asserted is that the row is written by
 * the database session that made the change — which is the whole point of it and the one thing a
 * unit test with a fake repository cannot show.
 */
describeWithDb('the financial audit trail', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let organizationId: string;

  beforeAll(async () => {
    // Registered the way the application registers it, on the connection. The previous
    // subscriber was a Nest provider nothing imported, which is why it never ran once.
    db = await openAppRoleHarness({ subscribers: [FinancialAuditSubscriber] });
  });

  afterAll(async () => {
    await db?.close();
  });

  beforeEach(async () => {
    organizationId = await createTestOrganization(db.admin, 'Auditoría');
  });

  afterEach(async () => {
    if (organizationId) {
      await deleteTestOrganizations(db?.admin, organizationId);
    }
  });

  const rowsFor = (entity: string, entityId: string) =>
    db.uow.getRepository(AuditLog).find({
      where: { entity, entityId },
      order: { timestamp: 'ASC' },
    });

  it('records the creation and the change of a bank account', () =>
    db.asTenant(organizationId, async () => {
      // A bank account points at the ledger account its movements land in; the column is NOT NULL,
      // because a bank account with no ledger account behind it cannot be posted to.
      const glAccount = await db.uow.getRepository(ACCOUNTS).save(
        db.uow.getRepository(ACCOUNTS).create({
          effectiveFrom: '2000-01-01',
          organizationId,
          code: '1102',
          name: { es: 'Banco' },
          type: 'ASSET',
          category: 'CURRENT_ASSET',
          nature: 'DEBIT',
          systemRole: AccountRole.BANK,
          isPostable: true,
          isActive: true,
        }),
      );

      const accounts = db.uow.getRepository(BankAccount);
      const account = await accounts.save(
        accounts.create({
          organizationId,
          name: 'Cuenta operativa',
          accountNumber: `AUD-${Date.now()}`,
          currencyCode: 'DOP',
          glAccountId: glAccount.id,
          isActive: true,
        }),
      );

      account.name = 'Cuenta operativa — renombrada';
      await accounts.save(account);

      const rows = await rowsFor('bank_accounts', account.id);
      expect(rows.map((row) => row.actionType)).toEqual([ActionType.CREATE, ActionType.UPDATE]);
      expect(rows[0].organizationId).toBe(organizationId);
      // The payload carries the columns, so a reader can see what the row said at the time.
      expect((rows[1].newValue as Record<string, unknown>)['name']).toBe(
        'Cuenta operativa — renombrada',
      );
    }));

  it('records a change to where money is posted, which is a financial change too', () =>
    db.asTenant(organizationId, async () => {
      // Moving the default receivables account moves every future posting. It is configuration
      // rather than a document, and it belongs in the trail for exactly that reason.
      const settings = db.uow.getRepository(OrganizationSettings);
      const row = await settings.save(
        settings.create({ organizationId, baseCurrency: 'DOP' }),
      );

      const rows = await rowsFor('organization_settings', row.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].actionType).toBe(ActionType.CREATE);
    }));

  it('rolls the audit row back with the change it describes', () =>
    db.asTenant(organizationId, async () => {
      // The reason the row is written through the caller's manager. An audit row that survives a
      // rolled-back change describes something that never happened; one that is lost while the
      // change commits leaves a movement nobody is answerable for.
      let budgetId = '';
      await expect(
        db.uow.transaction(async (manager) => {
          const budget = await manager.save(
            manager.create(Budget, {
              organizationId,
              name: 'Presupuesto 2026',
              period: '2026-01',
            }),
          );
          budgetId = budget.id;
          throw new Error('la operación falla después de escribir');
        }),
      ).rejects.toThrow('la operación falla después de escribir');

      expect(await rowsFor('budgets', budgetId)).toHaveLength(0);
    }));

  /**
   * AUDIT-009: ARQ-03 moved the company's configuration into tables of each domain, and none was
   * on the subscriber's list — turning MFA off left no trace. Every domain's settings entity is
   * now audited by construction, under the row's own key (the company), with its author.
   *
   * The company starts as provisioning leaves it: its default accounts have their row, which the
   * books step opens with its defaults (`provisionAccountDefaults`); its security policy has none —
   * only the owner decides it, the settings registry does not hold it, and its row is created by the
   * owner's first decision. So the trail records that decision as the policy's creation, and every
   * later change as a change. The row trail, which a trigger writes for every row (AUDIT-010),
   * records the same.
   */
  it('records who changed the security policy and the default accounts, in the domains\' own tables', () =>
    db.asTenant(organizationId, async () => {
      const actor = { userId: '9c000000-0000-4000-8000-0000000000a1', ipAddress: '10.1.2.3' };
      const store = { organizationId, manager: db.manager(), actor };
      // The settings row signup writes, before anyone changes the policy: the books' currency has no
      // default (migration 1790130300000), so a company that has its settings has stated it.
      await setCompanySettings(db.uow.manager, organizationId, { baseCurrency: 'DOP' });
      // The default accounts' row, as the books step opens it: every column at its default.
      await db.uow.manager.query(`INSERT INTO "account_defaults" ("organization_id") VALUES ($1)`, [organizationId]);
      const glAccount = await db.uow.getRepository(ACCOUNTS).save(
        db.uow.getRepository(ACCOUNTS).create({
          effectiveFrom: '2000-01-01',
          organizationId, code: '1103', name: { es: 'Cuentas por cobrar' }, type: 'ASSET',
          category: 'CURRENT_ASSET', nature: 'DEBIT', isPostable: true, isActive: true,
        }),
      );

      await runInTenantContext(store, async () => {
        await setCompanySettings(db.uow.manager, organizationId, { requireMfa: true });
        await setCompanySettings(db.uow.manager, organizationId, { requireMfa: false });
        await setCompanySettings(db.uow.manager, organizationId, { defaultAccountsReceivableId: glAccount.id });
      });

      const mfa = await rowsFor('security_policies', organizationId);
      expect(mfa.map((r) => r.actionType)).toEqual([ActionType.CREATE, ActionType.UPDATE]);
      for (const change of mfa) expect(change).toMatchObject({ userId: actor.userId, ipAddress: actor.ipAddress, organizationId });
      expect([mfa[0].newValue, mfa[1].newValue]).toMatchObject([{ requireMfa: true }, { requireMfa: false }]);
      expect(mfa[1].previousValue).toMatchObject({ requireMfa: true });
      // The row trail's author is the person the connection carries; this suite stamps only the
      // company (row-change-audit.integration.spec.ts proves the author with one).
      const rowTrail = await db.admin.query(
        `SELECT operation, new_values->>'require_mfa' AS "requireMfa"
           FROM audit.row_changes WHERE table_name = 'security_policies' AND organization_id = $1 ORDER BY id`,
        [organizationId],
      );
      expect(rowTrail).toEqual([
        { operation: 'INSERT', requireMfa: 'true' },
        { operation: 'UPDATE', requireMfa: 'false' },
      ]);

      // Through the product's own path: the security page's service, whose store wrote with an
      // upsert that the trail could only read as «created».
      await runInTenantContext(store, () => new SecurityPolicyService(db.uow).setRequireMfa(organizationId, true));
      const afterService = await rowsFor('security_policies', organizationId);
      expect(afterService).toHaveLength(3);
      expect(afterService[2]).toMatchObject({ actionType: ActionType.UPDATE, userId: actor.userId });
      expect(afterService[2].newValue).toMatchObject({ requireMfa: true });
      expect(afterService[2].previousValue).toMatchObject({ requireMfa: false });

      const defaults = await rowsFor('account_defaults', organizationId);
      expect(defaults).toHaveLength(1);
      expect(defaults[0]).toMatchObject({ userId: actor.userId, actionType: ActionType.UPDATE });
      expect(defaults[0].newValue).toMatchObject({ defaultAccountsReceivableId: glAccount.id });
    }));

  it('leaves tables that are not financial documents alone', () =>
    db.asTenant(organizationId, async () => {
      // The previous subscriber listened to `Object`, so it would have audited sessions, password
      // hashes and the audit log itself. The organisation row is not on the list.
      const rows = await db.uow
        .getRepository(AuditLog)
        .find({ where: { entity: 'organizations', entityId: organizationId } });

      expect(rows).toHaveLength(0);
    }));
  /**
   * The trail as the Security page reads it: filtered by who, what and when, with the actor named.
   * An auditor asks «who changed this, and when»; ids alone answer neither.
   */
  it('filters the trail by action, entity and date, and names the actor', () =>
    db.asTenant(organizationId, async () => {
      const service = new AuditTrailService(db.uow.getRepository(AuditLog));
      const repo = db.uow.getRepository(AuditLog);
      const entityId = '9c000000-0000-4000-8000-000000000001';
      await repo.save([
        repo.create({ organizationId, userId: null, entity: 'invoices', entityId, actionType: ActionType.CREATE, newValue: {} }),
        repo.create({ organizationId, userId: null, entity: 'invoices', entityId, actionType: ActionType.UPDATE, newValue: {} }),
        repo.create({ organizationId, userId: null, entity: 'customers', entityId, actionType: ActionType.UPDATE, newValue: {} }),
      ]);

      const updates = await service.find(organizationId, { actionType: ActionType.UPDATE, entity: 'invoices' });
      expect(updates.total).toBe(1);
      expect(updates.rows[0]).toMatchObject({ entity: 'invoices', actionType: ActionType.UPDATE, actorName: null });

      // Today on the company's calendar, as the screen asks it: the server's UTC day is a different
      // one every evening from 20:00 in Santo Domingo (F-45).
      const today = await organizationToday(db.uow.manager, organizationId);
      expect((await service.find(organizationId, { from: today, to: today })).total).toBe(3);
      expect((await service.find(organizationId, { to: '2000-01-01' })).total).toBe(0);

      expect(await service.entities(organizationId)).toEqual(['customers', 'invoices']);
    }));

  /**
   * A day of the trail is a day of the company's calendar (F-45). The filter compared the instant
   * with a bare date, read as midnight in UTC, and closed the day at `T23:59:59.999Z`: in Santo
   * Domingo a change at 21:30 on 10 June was listed on the 11th, and one at 23:30 on the 9th on the
   * 10th.
   */
  it('reads a day of the trail on the company’s calendar, not in UTC', () =>
    db.asTenant(organizationId, async () => {
      const service = new AuditTrailService(db.uow.getRepository(AuditLog));
      expect(await organizationTimeZoneOf(db.uow.manager, organizationId)).toBe('America/Santo_Domingo');
      const entityId = '9c000000-0000-4000-8000-0000000000f5';
      const at = async (instant: string, entity: string) =>
        db.admin.query(
          `INSERT INTO audit_logs (organization_id, entity, entity_id, "actionType", new_value, created_at) VALUES ($1, $2, $3, 'UPDATE', '{}', $4)`,
          [organizationId, entity, entityId, instant],
        );
      await at('2026-06-10T03:30:00Z', 'day-9-late'); // 23:30 on 9 June in Santo Domingo
      await at('2026-06-10T04:00:00Z', 'day-10-first'); // 00:00 on 10 June
      await at('2026-06-11T01:30:00Z', 'day-10-late'); // 21:30 on 10 June
      await at('2026-06-11T04:00:00Z', 'day-11-first'); // 00:00 on 11 June

      const onThe10th = await service.find(organizationId, { from: '2026-06-10', to: '2026-06-10', entityId });
      expect(onThe10th.rows.map((row) => row.entity).sort()).toEqual(['day-10-first', 'day-10-late']);
      const fromThe11th = await service.find(organizationId, { from: '2026-06-11', entityId });
      expect(fromThe11th.rows.map((row) => row.entity)).toEqual(['day-11-first']);
      const untilThe9th = await service.find(organizationId, { to: '2026-06-09', entityId });
      expect(untilThe9th.rows.map((row) => row.entity)).toEqual(['day-9-late']);
    }));

  it('asks days of the calendar, and refuses an instant whose zone it would have to guess', async () => {
    const errors = async (query: Record<string, unknown>) => validate(plainToInstance(AuditQueryDto, query));
    expect(await errors({ from: '2026-06-10', to: '2026-06-10' })).toEqual([]);
    for (const value of ['2026-06-10T21:30:00', '2026-06-10T21:30:00Z', '2026-02-30']) {
      expect((await errors({ from: value })).map(({ property }) => property)).toEqual(['from']);
    }
  });
});
