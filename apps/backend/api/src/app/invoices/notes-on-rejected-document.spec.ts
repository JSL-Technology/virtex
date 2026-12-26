import { FiscalSubmission, FiscalSubmissionStatus } from '../einvoicing/entities/fiscal-submission.entity';
import { Invoice, InvoiceStatus, InvoiceType } from './entities/invoice.entity';
import { InvoiceLineItem, TaxTreatment } from './entities/invoice-line-item.entity';
import { invoicesServiceWith } from './testing/invoices-service';
import { unitOfWorkOver } from '../shared/tenancy/testing';

/**
 * QA-03 (QA 2026-12-19): the product let a credit note be issued against the rejected
 * E310000000004, and the IT-1 then subtracted it. A rejected document is not valid and is in no
 * return; it is corrected and reissued, or annulled, and only then takes notes again.
 *
 * The service is built by its constructor with only what the two note paths read before they
 * refuse; whatever they read past the guard says the guard let the note through.
 */
describe('a note on a document the authority rejected (QA-03)', () => {
  // The company's settings, read by entity name: no private import of another module's entity.
  const isSettings = (entity: unknown) => (entity as { name?: string })?.name === 'OrganizationSettings';

  const original = () =>
    Object.assign(new Invoice(), {
      id: 'inv-4',
      organizationId: 'org-1',
      type: InvoiceType.INVOICE,
      status: InvoiceStatus.PENDING,
      invoiceNumber: 'FAC-4',
      fiscalNumber: 'E310000000004',
      issueDate: '2026-12-18',
      currencyCode: 'DOP',
      exchangeRate: 1,
      consideration: 'ONEROUS',
      lineItems: [
        Object.assign(new InvoiceLineItem(), {
          id: 'line-1',
          description: 'Servicio',
          quantity: 1,
          creditedQuantity: 0,
          price: 2500,
          discountRate: 0,
          taxTreatment: TaxTreatment.TAXED,
          taxRate: 0.18,
          taxableBase: 2500,
          lineSubtotal: 2500,
          exciseAmount: 0,
          isService: true,
          unitCost: 0,
        }),
      ],
      subtotal: 2500,
      discountTotal: 0,
      serviceCharge: 0,
      tax: 450,
      taxWithheld: 0,
      incomeTaxWithheld: 0,
      total: 2950,
      creditedTotal: 0,
      balance: 2950,
      customerId: 'c-1',
    });

  const serviceWith = (status: FiscalSubmissionStatus | null, over: Record<string, unknown> = {}, ledger: { cause: string | null } = { cause: null }) => {
    const invoice = original();
    const submission: Record<string, unknown> | null = status ? { id: 'sub-4', organizationId: 'org-1', status, countryCode: 'DO', ...over } : null;
    const manager = {
      // Only the delivery ledger is asked of the database; the row answers the rest.
      query: jest.fn(async (_sql: string, _params?: unknown[]) => [ledger]),
      getRepository: () => ({
        createQueryBuilder: () => {
          const query = { where: () => query, andWhere: () => query, setLock: () => query, getOne: async () => invoice };
          return query;
        },
        findOne: async () => invoice,
      }),
      // As the database answers: a replacement is not found where only the document's own is asked for.
      // The company's settings are what a credit note reads first once the original may be
      // modified: reaching them is reaching past the guard.
      findOne: jest.fn(async (entity: unknown, options?: { where?: { replacesFiscalNumber?: unknown } }) => {
        if (isSettings(entity)) return reached();
        return entity === FiscalSubmission && !(submission?.replacesFiscalNumber && options?.where?.replacesFiscalNumber) ? submission : null;
      }),
    };
    const reached = jest.fn(() => {
      throw new Error('reached past the guard');
    });
    const service = invoicesServiceWith({
      db: unitOfWorkOver(manager),
      // What a debit note reads first once the original may be modified.
      fiscalAdapterFactory: { getAdapter: reached },
    });
    return { service, manager, reached };
  };

  it('refuses a credit note, naming the document and the authority', async () => {
    const { service } = serviceWith(FiscalSubmissionStatus.REJECTED);
    await expect(service.createCreditNote({ invoiceId: 'inv-4' }, 'org-1')).rejects.toMatchObject({
      messageKey: 'invoices.note_on_rejected_document',
      params: { document: 'E310000000004', authority: 'DGII' },
    });
  });

  it('refuses a debit note too', async () => {
    const { service } = serviceWith(FiscalSubmissionStatus.REJECTED);
    await expect(
      service.createDebitNote('inv-4', { reason: 'PRICE_INCREASE', lines: [] } as never, 'org-1'),
    ).rejects.toMatchObject({ messageKey: 'invoices.note_on_rejected_document' });
  });

  // QA-05: an E44 with ITBIS, say, that the regime's own rules refused before it left. The DGII
  // holds nothing under its number, so a note would cite a document that does not exist there.
  const refused = {
    reviewRequiredAt: new Date('2026-12-18T10:00:00Z'),
    refusal: { issues: [{ field: 'ITBIS1', messageKey: 'einvoicing.ecf.example' }], at: '2026-12-18T10:00:00.000Z' },
    trackingId: null,
    sentAt: null,
  };

  it('refuses a note on a document the authority never received (QA-05)', async () => {
    const { service, manager } = serviceWith(FiscalSubmissionStatus.ERROR, refused, { cause: 'NEVER_DELIVERED' });
    await expect(service.createCreditNote({ invoiceId: 'inv-4' }, 'org-1')).rejects.toMatchObject({
      messageKey: 'invoices.note_on_unreceived_document',
      params: { document: 'E310000000004', authority: 'DGII' },
    });
    expect(manager.query.mock.calls[0][0]).toContain('fiscal_submission_attempts');
  });

  it('lets a note through when the ledger shows a transmission after the refusal (QA-05)', async () => {
    const { service, reached } = serviceWith(FiscalSubmissionStatus.ERROR, refused, { cause: null });
    await expect(service.createCreditNote({ invoiceId: 'inv-4' }, 'org-1')).rejects.toThrow('reached past the guard');
    expect(reached).toHaveBeenCalled();
  });

  it('a failure the rules did not cause is not taken for a document never received (QA-05)', async () => {
    const { service, manager, reached } = serviceWith(FiscalSubmissionStatus.ERROR, { ...refused, refusal: null });
    await expect(service.createCreditNote({ invoiceId: 'inv-4' }, 'org-1')).rejects.toThrow('reached past the guard');
    expect(reached).toHaveBeenCalled();
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('lets a note through on a document issued on paper whose replacing e-CF was rejected (R-03)', async () => {
    const { service, reached } = serviceWith(FiscalSubmissionStatus.REJECTED, { fiscalNumber: 'E310000000009', replacesFiscalNumber: 'B0100000004' });
    await expect(service.createCreditNote({ invoiceId: 'inv-4' }, 'org-1')).rejects.toThrow('reached past the guard');
    expect(reached).toHaveBeenCalled();
  });

  it.each([
    ['accepted', FiscalSubmissionStatus.ACCEPTED],
    ['still owed to the authority', FiscalSubmissionStatus.PENDING],
    ['in contingency', FiscalSubmissionStatus.CONTINGENCY],
    ['never transmitted (a paper comprobante)', null],
  ])('lets a note through on a document %s', async (_label, status) => {
    const { service, reached } = serviceWith(status);
    await expect(service.createCreditNote({ invoiceId: 'inv-4' }, 'org-1')).rejects.toThrow('reached past the guard');
    expect(reached).toHaveBeenCalled();
  });
});
