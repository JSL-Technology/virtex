import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { RESET_UNIT_OF_WORK_SQL, STAMP_TENANT_SQL, stampParameters } from '../../shared/tenancy/tenant-connection';
import { AiNotificationsListener } from './ai-notifications.listener';
import { fakeTenantDataSource } from '../../shared/tenancy/testing';
import { testDouble } from '../../common/testing/test-double';
import type { NotificationsService } from '../notifications.service';

/**
 * The bell, told what the AI found: stockouts to those who can read forecasts, anomalies to those
 * who can read anomalies — and nobody else.
 */
describe('AiNotificationsListener', () => {
  const members = [
    { id: 'u-buyer', language: 'es', permissions: 'ai_forecasts:view' },
    { id: 'u-auditor', language: 'en', permissions: 'ai_anomalies:view' },
    { id: 'u-sales', language: 'es', permissions: 'invoices:view' },
    { id: 'u-manager', language: 'en', permissions: 'ai_reports:view,reports:view_financial' },
    // Holds the report permission but not the statements it was written from.
    { id: 'u-reports-only', language: 'es', permissions: 'ai_reports:view' },
    // Holds everything, but is limited to one branch: not a reader of a company-wide report.
    { id: 'u-branch', language: 'es', permissions: '*' },
  ];
  const branchRows = [{ user_id: 'u-branch', branch_id: 'br-1' }];

  const build = () => {
    const dataSource = fakeTenantDataSource({
      query: jest.fn(async (sql: string) => (sql.includes('user_branch_access') ? branchRows : members)),
    });
    const notifications = { createLocalizedNotification: jest.fn(async () => ({})) };
    const listener = new AiNotificationsListener(
      testDouble<NotificationsService>('notifications', notifications),
      new TenantUnitOfWork(dataSource),
    );
    return { listener, notifications, dataSource };
  };

  it('tells the people who read forecasts which products are about to run out', async () => {
    const { listener, notifications, dataSource } = build();
    await listener.onFindings({
      organizationId: 'org-1',
      runId: 'r1',
      kind: 'FORECAST',
      stockouts: { count: 4, earliestDate: '2026-11-05', products: ['Arroz', 'Aceite'] },
    });
    expect(notifications.createLocalizedNotification).toHaveBeenCalledTimes(1);
    expect(notifications.createLocalizedNotification).toHaveBeenCalledWith('u-buyer', 'es', {
      titleKey: 'notifications.ai.stockouts.title',
      bodyKey: 'notifications.ai.stockouts.body',
      params: { count: 4, products: 'Arroz, Aceite', date: expect.stringContaining('noviembre') },
      link: '/inventory/predictions',
      organizationId: 'org-1',
    });
    // It acted as the tenant — a job: the company, no person, and `job` as its origin.
    expect(dataSource.tenantCalls).toContainEqual([STAMP_TENANT_SQL, stampParameters({ organizationId: 'org-1', origin: 'job' })]);
    // And gave its connection back clean: the cleanup verified it, nothing was discarded.
    expect(dataSource.discarded).toEqual([]);
    expect(dataSource.tenantQueries).toContain(RESET_UNIT_OF_WORK_SQL);
  });

  it('tells the people who read anomalies, flagging the critical ones in the title', async () => {
    const { listener, notifications } = build();
    await listener.onFindings({ organizationId: 'org-1', runId: 'r2', kind: 'ANOMALY', anomalies: { count: 3, critical: 1 } });
    expect(notifications.createLocalizedNotification).toHaveBeenCalledTimes(1);
    expect(notifications.createLocalizedNotification).toHaveBeenCalledWith(
      'u-auditor',
      'en',
      expect.objectContaining({
        titleKey: 'notifications.ai.anomalies.title_critical',
        bodyKey: 'notifications.ai.anomalies.body',
        link: '/reports/anomalies',
      }),
    );
  });

  it('a failure to notify is swallowed: the run already happened', async () => {
    const { listener, notifications } = build();
    notifications.createLocalizedNotification.mockRejectedValueOnce(new Error('push down'));
    await expect(
      listener.onFindings({ organizationId: 'org-1', runId: 'r3', kind: 'ANOMALY', anomalies: { count: 1, critical: 0 } }),
    ).resolves.toBeUndefined();
  });

  it('tells only those who may read the company-wide report: every source permission, no branch limit', async () => {
    const { listener, notifications } = build();
    await listener.onReportReady({
      organizationId: 'org-1',
      reportId: 'rep-1',
      kind: 'MANAGER_MONTHLY',
      period: '2026-09',
      audience: 'ORGANIZATION',
      requiredPermissions: ['ai_reports:view', 'reports:view_financial'],
      requestedByUserId: null,
    });
    expect(notifications.createLocalizedNotification).toHaveBeenCalledTimes(1);
    expect(notifications.createLocalizedNotification).toHaveBeenCalledWith('u-manager', 'en', {
      titleKey: 'notifications.ai.manager_report.title',
      bodyKey: 'notifications.ai.manager_report.body',
      params: { month: 'September 2026' },
      link: '/reports/manager-report?id=rep-1',
      organizationId: 'org-1',
    });
  });

  it('tells a personal report to its requester alone', async () => {
    const { listener, notifications } = build();
    await listener.onReportReady({
      organizationId: 'org-1',
      reportId: 'rep-2',
      kind: 'MANAGER_MONTHLY',
      period: '2026-09',
      audience: 'REQUESTER',
      requiredPermissions: ['ai_reports:view'],
      requestedByUserId: 'u-reports-only',
    });
    expect(notifications.createLocalizedNotification).toHaveBeenCalledTimes(1);
    expect(notifications.createLocalizedNotification).toHaveBeenCalledWith('u-reports-only', 'es', expect.anything());
  });
});
