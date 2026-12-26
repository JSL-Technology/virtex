import { InvoiceRejectionService } from './invoice-rejection.service';
import { CancellationMode, Invoice, InvoiceStatus, InvoiceType } from '../entities/invoice.entity';
import { FiscalSubmission, FiscalSubmissionStatus } from '../../einvoicing/entities/fiscal-submission.entity';
import { UnreceivedCause } from '../../einvoicing/services/fiscal-rejection.service';
import { unitOfWorkOver } from '../../shared/tenancy/testing';

/**
 * QA-05 (QA 2026-12-19): the E440000000001 charged ITBIS, its regime's rules refused to build it
 * after it was numbered, and it sat in error with nothing the taxpayer could do. A document the
 * authority never received now has the two ways out of a rejected one: corrected and sent again —
 * here as the E31 the sale should have been — or withdrawn, never sent.
 *
 * The service is built with only what the two paths read; the decisions are the real ones.
 */
describe('InvoiceRejectionService — a document the authority never received (QA-05)', () => {
  const refusal = {
    issues: [{ field: 'IndicadorFacturacion', messageKey: 'einvoicing.do.document_type_cannot_carry_itbis', params: { line: 1, type: '44' } }],
    at: '2026-12-18T10:00:00.000Z',
  };
  const invoice = () =>
    Object.assign(new Invoice(), {
      id: 'inv-44',
      organizationId: 'org-1',
      type: InvoiceType.INVOICE,
      status: InvoiceStatus.PENDING,
      invoiceNumber: 'FAC-44',
      fiscalNumber: 'E440000000001',
      fiscalDocumentType: 'E44',
      fiscalSequence: 1,
      fiscalSeries: '',
      fiscalNumberExpiresAt: '2027-12-31',
      customerTaxId: '131000001',
      customerName: 'Zona Franca QA SRL',
      creditedTotal: 0,
      lineItems: [],
      notes: null,
    });
  const submission = () =>
    Object.assign(new FiscalSubmission(), {
      id: 'sub-44',
      organizationId: 'org-1',
      countryCode: 'DO',
      status: FiscalSubmissionStatus.ERROR,
      fiscalNumber: 'E440000000001',
      documentType: 'E44',
      refusal,
      reviewRequiredAt: new Date('2026-12-18T10:00:00Z'),
      trackingId: null,
      sentAt: null,
      sequenceConsumed: null,
      replacesFiscalNumber: null,
    });

  const harness = () => {
    const document = invoice();
    const locked = { submission: submission(), cause: UnreceivedCause.NEVER_DELIVERED };
    const manager: any = {
      query: jest.fn(async (sql: string) => (sql.includes('customer_payment_lines') ? [{ collections: 0, notes: 0 }] : [])),
      findOne: jest.fn(async (entity: unknown) => {
        if (entity === Invoice) return document;
        // The company's fiscal day (`organizationToday`), read by entity name: no private import of another module.
        if ((entity as { name?: string })?.name === 'Organization') return { id: 'org-1', country: 'DO', timezone: 'America/Santo_Domingo' };
        return null;
      }),
      save: jest.fn(async (value: unknown) => value),
    };
    // The application's unit of work over this manager: `transaction` and `run` are its own.
    const db = unitOfWorkOver(manager);
    const rejections: any = {
      lockUnreceived: jest.fn(async () => locked),
      archive: jest.fn(async () => ({ id: 'rej-1', organizationId: 'org-1' })),
      mayReuseNumber: jest.fn(() => true),
      assertBuyerQualifies: jest.fn(),
      reissue: jest.fn(async () => undefined),
      release: jest.fn(async () => true),
      annul: jest.fn(async () => ({ released: true })),
    };
    const invoices: any = {
      assignFiscalNumber: jest.fn(async () => ({
        assignment: { fiscalNumber: 'E310000000009', documentType: 'E31', expiresAt: '2027-12-31', sequence: 9, series: '' },
      })),
      holdGoods: jest.fn(async () => undefined),
      returnGoods: jest.fn(async () => undefined),
    };
    const submissions: any = { assertIssuable: jest.fn(async () => undefined), process: jest.fn(async () => null) };
    const posting: any = { postCancellation: jest.fn(async () => ({ revenueEntryId: 'je-1', costEntryId: null })) };
    const events: any = { emit: jest.fn() };
    const customers: any = { resolveIdentityDocument: jest.fn() };
    const service = new InvoiceRejectionService(db, invoices, rejections, submissions, posting, events, customers);
    return { service, document, locked, manager, rejections, invoices, submissions, posting };
  };

  it('is sent again as the type the sale should have been, its unspent number back to its range', async () => {
    const { service, rejections, invoices, submissions } = harness();
    const saved = await service.reissue('inv-44', { reason: 'Lleva ITBIS: es un crédito fiscal', documentType: 'E31' } as never, 'org-1', 'u-1');

    expect(rejections.archive).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'sub-44' }), UnreceivedCause.NEVER_DELIVERED);
    expect(invoices.assignFiscalNumber).toHaveBeenCalledWith(expect.anything(), 'E31', 'org-1', expect.anything());
    expect(rejections.release).toHaveBeenCalledWith(expect.anything(), 'org-1', 'sub-44', expect.objectContaining({ fiscalNumber: 'E440000000001', sequence: 1 }));
    expect(saved).toMatchObject({ fiscalNumber: 'E310000000009', fiscalDocumentType: 'E31' });
    expect(saved.notes).toBe('Reenviado corregido, sin haberse recibido: Lleva ITBIS: es un crédito fiscal');
    // Checked as the outbox will build it, after the submission is reset to carry it.
    expect(submissions.assertIssuable).toHaveBeenCalledWith(expect.objectContaining({ fiscalNumber: 'E310000000009' }), expect.anything());
    expect(rejections.reissue.mock.invocationCallOrder[0]).toBeLessThan(submissions.assertIssuable.mock.invocationCallOrder[0]);
  });

  it('a correction its rules still refuse is refused with its reasons, and nothing is sent', async () => {
    const { service, submissions } = harness();
    submissions.assertIssuable.mockRejectedValueOnce(
      Object.assign(new Error('refused'), { messageKey: 'einvoicing.document_refused_before_numbering' }),
    );
    await expect(service.reissue('inv-44', { reason: 'Corregido' } as never, 'org-1', 'u-1')).rejects.toMatchObject({
      messageKey: 'einvoicing.document_refused_before_numbering',
    });
    // Refused inside the transaction: it rolls back, and the outbox is never asked to send.
    await new Promise((resolve) => setImmediate(resolve));
    expect(submissions.process).not.toHaveBeenCalled();
  });

  it('withdrawn: undone in the books and the stock, marked as never filed, its number given back', async () => {
    const { service, rejections, invoices, posting, locked } = harness();
    const saved = await service.annul('inv-44', { reason: 'ITBIS en un E44' } as never, 'org-1', 'u-1');

    expect(posting.postCancellation).toHaveBeenCalled();
    expect(invoices.returnGoods).toHaveBeenCalled();
    // Its goods first, then its entries: the order every document takes them in (R-15).
    expect(invoices.holdGoods.mock.invocationCallOrder[0]).toBeLessThan(posting.postCancellation.mock.invocationCallOrder[0]);
    expect(saved).toMatchObject({ status: InvoiceStatus.VOID, cancellationMode: CancellationMode.WITHDRAWN, balance: 0 });
    expect(rejections.annul).toHaveBeenCalledWith(
      expect.anything(),
      locked,
      expect.objectContaining({ id: 'rej-1' }),
      expect.objectContaining({ release: expect.objectContaining({ fiscalNumber: 'E440000000001', documentType: 'E44', sequence: 1 }) }),
    );
  });

  it('a rejected one is annulled as rejected, not withdrawn', async () => {
    const { service, locked } = harness();
    locked.cause = UnreceivedCause.REJECTED;
    const saved = await service.annul('inv-44', { reason: 'Rechazado' } as never, 'org-1', 'u-1');
    expect(saved.cancellationMode).toBe(CancellationMode.REJECTED);
  });
});
