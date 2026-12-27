import type { DataSource, Repository } from 'typeorm';
import { randomUUID } from 'node:crypto';
import type { Destination } from '@virtex/shared/types';
import { createTestMember, createTestOrganization, deleteTestPeople, describeWithDb, dropTestOrganization, openTestDataSource } from '../common/database/testing/integration-db';
import { nameNoticeDestinations } from '../database/migrations/support/notice-destinations-1790240000000';
import { Notification } from './entities/notification.entity';
import { NotificationsService } from './notifications.service';

/** A notice says what it is about; the client decides where that opens (auditoría V-34). */
describeWithDb('what a notice is about', () => {
  let dataSource: DataSource;
  let notices: Repository<Notification>;
  let service: NotificationsService;
  let userId: string;
  let organizationId: string;
  const sent = jest.fn();

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    notices = dataSource.getRepository(Notification);
    organizationId = await createTestOrganization(dataSource, 'QA Destinos de avisos');
    userId = await createTestMember(dataSource, organizationId);
    service = new NotificationsService(
      notices,
      { find: async () => [] } as never,
      { sendPushNotification: jest.fn() } as never,
      { sendToUser: sent } as never,
      { translate: (key: string) => key } as never,
      dataSource,
    );
  });

  const written: string[] = [];
  afterEach(async () => {
    if (written.length) await notices.delete(written.splice(0));
  });
  afterAll(async () => {
    await deleteTestPeople(dataSource, userId);
    await dropTestOrganization(dataSource, organizationId);
  });

  const notify = async (destination?: Destination) => {
    const notice = await service.createLocalizedNotification(userId, 'es', { titleKey: 'qa.title', bodyKey: 'qa.body', destination, organizationId });
    written.push(notice.id);
    return notice;
  };

  it('the bell receives the name, live and in the list, and nothing of how the notice is kept', async () => {
    const id = randomUUID();
    const notice = await notify({ type: 'workflow_task', id });
    const view = { id: notice.id, title: 'qa.title', body: 'qa.body', read: false, organizationId, destination: { type: 'workflow_task', id }, createdAt: expect.any(String) };
    expect(sent).toHaveBeenCalledWith(userId, 'new_notification', view);
    const listed = (await service.getNotifications(userId, 'es', organizationId)).find((one) => one.id === notice.id);
    expect(listed).toEqual(view);
  });

  it('the previous version can still open it: the address is written beside the name', async () => {
    const notice = await notify({ type: 'budget_variance', id: '2026-09' });
    expect((await notices.findOneByOrFail({ id: notice.id })).link).toBe('/accounting/variance-analysis?from=2026-09&to=2026-09');
  });

  it('answering a task reads every notice about it, and only about it', async () => {
    const [answered, other] = [randomUUID(), randomUUID()];
    const [one, two, three] = [await notify({ type: 'workflow_task', id: answered }), await notify({ type: 'workflow_task', id: answered }), await notify({ type: 'workflow_task', id: other })];
    expect(await service.resolveAbout(organizationId, { type: 'workflow_task', id: answered }, { titleKey: 'qa.closed', bodyKey: 'qa.closed_body' })).toBe(2);
    const read = async (id: string) => (await notices.findOneByOrFail({ id })).read;
    expect([await read(one.id), await read(two.id), await read(three.id)]).toEqual([true, true, false]);
  });

  it('a notice sent before says what it was about too, and the two broken addresses are mended', async () => {
    const id = randomUUID();
    const known: Array<[string, { type: string; id: string | null }]> = [
      [`/invoices/${id}`, { type: 'invoice', id }],
      [`/accounts-payable/${id}`, { type: 'vendor_bill', id }],
      ['/accounts-payable/payments', { type: 'payment_batches', id: null }],
      [`/accounting/journal-entries/${id}`, { type: 'journal_entry', id }],
      [`/accounting/journal-entries/${id}/edit`, { type: 'journal_entry', id }],
      [`/journal-entries/${id}/edit`, { type: 'journal_entry', id }],
      ['/accounting/variance-analysis?from=2026-09&to=2026-09', { type: 'budget_variance', id: '2026-09' }],
      [`/workflow-tasks?task=${id}`, { type: 'workflow_task', id }],
      ['/approvals', { type: 'approval_request', id: null }],
      ['#settings/users', { type: 'settings_users', id: null }],
      ['/settings/ai', { type: 'settings_ai', id: null }],
    ];
    const rows = await notices.save(known.map(([link]) => notices.create({ userId, organizationId, title: 'qa', body: 'qa', link })));
    const strange = await notices.save(notices.create({ userId, organizationId, title: 'qa', body: 'qa', link: '/somewhere/else' }));
    written.push(...rows.map((row) => row.id), strange.id);

    const runner = dataSource.createQueryRunner();
    try {
      await nameNoticeDestinations(runner);
      await nameNoticeDestinations(runner);
    } finally {
      await runner.release();
    }
    for (const [index, [link, about]] of known.entries()) {
      const row = await notices.findOneByOrFail({ id: rows[index].id });
      expect({ link, type: row.destinationType, id: row.destinationId }).toEqual({ link, ...about });
    }
    // An address nobody recognises opens nothing: better than a page that says «not found».
    expect((await notices.findOneByOrFail({ id: strange.id })).destinationType).toBeNull();
  });
});
