import { DataSource } from 'typeorm';
import { answerMembers } from '../../roles/contracts/testing/company-members.double';
import { CustomerAnswerNotificationsListener } from './customer-answer-notifications.listener';
import { NotificationsService } from '../notifications.service';
import { CustomerRefusedDocumentEvent } from '../../contracts/business-events/customer-answer.events';

/**
 * A customer refused a document (QA-16): it stands until somebody annuls it with a credit note, so
 * whoever can issue one is told, in their language, with the customer's reason.
 */
describe('CustomerAnswerNotificationsListener', () => {
  const event: CustomerRefusedDocumentEvent = {
    organizationId: 'org-1',
    documentNumber: 'E310000000077',
    customerTaxId: '131190316',
    customerName: 'Colmado Pérez & Hijos',
    reason: 'Mercancía no recibida',
    invoiceId: 'inv-1',
  };
  const create = jest.fn();
  let runner: { connect: jest.Mock; query: jest.Mock; release: jest.Mock };
  let listener: CustomerAnswerNotificationsListener;

  beforeEach(() => {
    create.mockReset().mockResolvedValue({});
    runner = { connect: jest.fn(), query: jest.fn(async () => undefined), release: jest.fn(async () => undefined) };
    listener = new CustomerAnswerNotificationsListener(
      { createLocalizedNotification: create } as unknown as NotificationsService,
      {
        query: answerMembers([
          { id: 'biller-1', language: 'en', permissions: 'invoices:view,invoices:create' },
          { id: 'reader-1', language: 'es', permissions: 'invoices:view' },
        ]),
        createQueryRunner: () => runner,
        createEntityManager: () => ({}),
      } as unknown as DataSource,
    );
  });

  it('tells whoever can annul it, with the reason and the way to the invoice', async () => {
    await listener.onRefused(event);
    expect(create.mock.calls).toEqual([
      [
        'biller-1',
        'en',
        {
          titleKey: 'notifications.customer_refused_document.title',
          bodyKey: 'notifications.customer_refused_document.body_with_reason',
          params: { customer: 'Colmado Pérez & Hijos', document: 'E310000000077', reason: 'Mercancía no recibida' },
          destination: { type: 'invoice', id: 'inv-1' },
          organizationId: 'org-1',
        },
      ],
    ]);
    expect(runner.query).toHaveBeenCalledWith(expect.stringContaining('app.current_organization'), ['org-1']);
  });

  it('names by its number a customer whose document states no name, issued at a till', async () => {
    await listener.onRefused({ ...event, customerName: null, reason: null, invoiceId: null });
    expect(create.mock.calls[0][2]).toMatchObject({
      bodyKey: 'notifications.customer_refused_document.body',
      params: { customer: '131190316' },
      destination: { type: 'invoices' },
    });
  });

  it('a failure to notify is logged, never thrown: the refusal is kept', async () => {
    create.mockRejectedValue(new Error('bell is down'));
    await expect(listener.onRefused(event)).resolves.toBeUndefined();
  });
});
