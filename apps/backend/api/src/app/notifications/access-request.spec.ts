import { NotificationsService } from './notifications.service';
import { answerMembers } from '../roles/contracts/testing/company-members.double';

/**
 * «Solicitar permiso» reaches the tenant's administrators (QA M-09). It used to be a `mailto:`
 * with no recipient.
 */
describe('access requests', () => {
  const saved: Array<{ userId: string; titleKey: string; bodyKey: string; params: Record<string, unknown> }> = [];
  const repo = {
    create: (row: never) => row,
    save: jest.fn(async (row: { userId: string; titleKey: string; bodyKey: string; params: Record<string, unknown> }) => {
      saved.push(row);
      return { ...row, id: 'n-1', createdAt: new Date('2026-10-10') };
    }),
  };
  const query = jest.fn();
  const service = new NotificationsService(
    repo as never,
    { find: jest.fn().mockResolvedValue([]) } as never,
    {} as never,
    { sendToUser: jest.fn() } as never,
    { translate: (key: string) => key } as never,
    { query } as never,
  );
  const requester = { id: 'me', organizationId: 'org', firstName: 'Ana', lastName: 'Pérez', email: 'ana@x.test' };

  beforeEach(() => {
    saved.length = 0;
    query.mockReset();
  });

  it('notifies every administrator — users:edit and roles:edit here — and nobody else', async () => {
    query.mockImplementation(answerMembers([
      { id: 'admin', language: 'en', permissions: '*' },
      { id: 'split', language: null, permissions: 'users:edit,roles:edit' },
      { id: 'half', language: null, permissions: 'users:edit' },
      { id: 'seller', language: 'es', permissions: 'invoices:view,invoices:create' },
      // Whoever asks is never asked, administrator or not.
      { id: 'me', language: 'es', permissions: '*' },
    ]));
    const result = await service.requestAccess(requester, { path: '/accounting/journal-entries', reason: '  Cierre de mes ' });

    expect(result).toEqual({ notified: 2 });
    expect(saved.map((n) => n.userId).sort()).toEqual(['admin', 'split']);
    expect(saved[0]).toMatchObject({
      titleKey: 'notifications.access_request.title',
      bodyKey: 'notifications.access_request.body_with_reason',
      params: { name: 'Ana Pérez', email: 'ana@x.test', path: '/accounting/journal-entries', reason: 'Cierre de mes' },
    });
    expect(query.mock.calls[0][1][0]).toBe('org');
  });

  it('names the screen when the request does, and falls back to its address', async () => {
    query.mockImplementation(answerMembers([{ id: 'admin', language: 'es', permissions: '*' }]));
    await service.requestAccess(requester, { path: '/payroll/runs', screen: ' Nóminas ' });
    expect(saved[0].params).toMatchObject({ path: '«Nóminas»' });
  });

  it('refuses rather than losing the request when there is no administrator to receive it', async () => {
    query.mockImplementation(answerMembers([{ id: 'seller', language: 'es', permissions: 'invoices:view' }]));
    await expect(service.requestAccess(requester, { path: '/x' })).rejects.toMatchObject({
      messageKey: 'notifications.access_request_no_administrator',
    });
    expect(saved).toHaveLength(0);
  });
});
