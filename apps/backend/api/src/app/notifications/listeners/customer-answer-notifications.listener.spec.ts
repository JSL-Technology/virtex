import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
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
  let ranFor: string[];
  let listener: CustomerAnswerNotificationsListener;

  beforeEach(() => {
    create.mockReset().mockResolvedValue({});
    ranFor = [];
    // The company's unit of work (ADR-0041): the members are read only inside it, for that company.
    let inside: string | null = null;
    const db = {
      run: async (organizationId: string, work: () => Promise<unknown>) => {
        ranFor.push(organizationId);
        inside = organizationId;
        try {
          return await work();
        } finally {
          inside = null;
        }
      },
      query: async (_sql: string, [organizationId]: [string]) => {
        if (inside !== organizationId) throw new Error(`members of ${organizationId} read outside its unit of work`);
        return [
          { id: 'biller-1', language: 'en', permissions: 'invoices:view,invoices:create' },
          { id: 'reader-1', language: 'es', permissions: 'invoices:view' },
        ];
      },
    };
    listener = new CustomerAnswerNotificationsListener(
      { createLocalizedNotification: create } as unknown as NotificationsService,
      db as unknown as TenantUnitOfWork,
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
          link: '/invoices/inv-1',
          organizationId: 'org-1',
        },
      ],
    ]);
    expect(ranFor).toEqual(['org-1']);
  });

  it('names by its number a customer whose document states no name, issued at a till', async () => {
    await listener.onRefused({ ...event, customerName: null, reason: null, invoiceId: null });
    expect(create.mock.calls[0][2]).toMatchObject({
      bodyKey: 'notifications.customer_refused_document.body',
      params: { customer: '131190316' },
      link: '/invoices',
    });
  });

  it('a failure to notify is logged, never thrown: the refusal is kept', async () => {
    create.mockRejectedValue(new Error('bell is down'));
    await expect(listener.onRefused(event)).resolves.toBeUndefined();
  });
});
