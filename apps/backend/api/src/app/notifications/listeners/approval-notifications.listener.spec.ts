import { ApprovalNotificationsListener } from './approval-notifications.listener';
import { answerMembers } from '../../roles/contracts/testing/company-members.double';
import { ApprovalDecidedEvent, ApprovalRequestedEvent } from '../../contracts/business-events/approval.events';

/** QA B-02: approvals reach the people who must act on them, and the decision reaches the requester. */
describe('ApprovalNotificationsListener', () => {
  const notifications = { createLocalizedNotification: jest.fn() };
  const query = jest.fn();
  // A connection of its own, as the listener opens one (the request's is gone by then).
  const runner = { connect: jest.fn(), query: jest.fn(async () => undefined), release: jest.fn(async () => undefined) };
  const listener = new ApprovalNotificationsListener(
    notifications as never,
    { query, createQueryRunner: () => runner, createEntityManager: () => ({}), manager: { findOne: jest.fn(async () => ({ country: 'DO', baseCurrency: 'DOP' })) } } as never,
  );

  beforeEach(() => jest.clearAllMocks());

  const requested: ApprovalRequestedEvent = {
    organizationId: 'org-1',
    requestId: 'req-1',
    documentType: 'VENDOR_BILL',
    documentId: 'bill-1',
    amount: 15000,
    roleId: 'role-cfo',
    stepOrder: 2,
    requestedByUserId: 'clerk',
    actorUserId: 'clerk',
  };

  it('tells the approvers of the open step, and not the requester', async () => {
    query.mockImplementation(answerMembers([
      { id: 'cfo-1', language: 'en', roleIds: ['role-cfo'] },
      { id: 'cfo-2', language: null, roleIds: ['role-other', 'role-cfo'] },
      { id: 'seller', language: 'es', roleIds: ['role-other'] },
      { id: 'clerk', language: 'es', roleIds: ['role-cfo'] },
    ]));
    await listener.onRequested(requested);

    expect(query.mock.calls[0][1][0]).toBe('org-1');
    expect(notifications.createLocalizedNotification).toHaveBeenCalledTimes(2);
    expect(notifications.createLocalizedNotification).toHaveBeenCalledWith('cfo-1', 'en', {
      titleKey: 'notifications.approval.requested.title',
      bodyKey: 'notifications.approval.requested.body_step',
      params: { documentKey: 'notifications.document_type.vendor_bill', // The books' currency when the request names none, written as the company writes it.
        amount: new Intl.NumberFormat('en-DO', { style: 'currency', currency: 'DOP' }).format(15000), step: 2 },
      destination: { type: 'approval_request', id: 'req-1' },
      organizationId: 'org-1',
    });
    expect(notifications.createLocalizedNotification.mock.calls[1][1]).toBe('es');
  });

  const decided: ApprovalDecidedEvent = {
    organizationId: 'org-1',
    requestId: 'req-1',
    documentType: 'JOURNAL_ENTRY',
    documentId: 'je-1',
    decision: 'REJECTED',
    requestedByUserId: 'clerk',
    actorUserId: 'cfo-1',
    reason: 'Falta soporte',
  };

  it('tells the requester how it ended, and opens the document', async () => {
    query.mockImplementation(answerMembers([{ id: 'clerk', language: 'es' }, { id: 'cfo-1', language: 'en' }]));
    await listener.onDecided(decided);
    expect(notifications.createLocalizedNotification).toHaveBeenCalledWith('clerk', 'es', {
      titleKey: 'notifications.approval.rejected.title',
      bodyKey: 'notifications.approval.rejected.body',
      params: { documentKey: 'notifications.document_type.journal_entry', reason: 'Falta soporte' },
      destination: { type: 'journal_entry', id: 'je-1' },
      organizationId: 'org-1',
    });
  });

  it('says nothing to somebody who decided their own request, or when nobody raised it', async () => {
    await listener.onDecided({ ...decided, actorUserId: 'clerk' });
    await listener.onDecided({ ...decided, requestedByUserId: null });
    expect(notifications.createLocalizedNotification).not.toHaveBeenCalled();
  });

  it('does not fail the approval when a notice cannot be written', async () => {
    query.mockRejectedValueOnce(new Error('db down'));
    await expect(listener.onRequested(requested)).resolves.toBeUndefined();
  });
});
